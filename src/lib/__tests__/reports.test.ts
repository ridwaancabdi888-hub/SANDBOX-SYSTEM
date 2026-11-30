// The cafeteria runs on East Africa Time (UTC+3, no DST). Node re-reads TZ when
// it is assigned, and every test file runs in its own process.
process.env.TZ = "Africa/Mogadishu";

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  customRange,
  expenseDayBounds,
  localDayKey,
  parseLocalDay,
  presetRange,
} from "../report-range";
import {
  REPORT_PAGE_SIZE,
  fetchAllRows,
  getCashierPerformance,
  getSalesReport,
  getStaffActivityCounts,
  getTopProducts,
} from "../services/reports";

type Row = Record<string, unknown>;

/**
 * Minimal stand-in for the Supabase query builder: applies the filters the
 * report queries use, honours `.range()` and caps every response like
 * PostgREST's max-rows does.
 */
function fakeSupabase(tables: Record<string, Row[]>, maxRows = REPORT_PAGE_SIZE) {
  const calls: { table: string; range?: [number, number]; filters: string[] }[] = [];
  const failOn = new Set<string>();

  const valueAt = (row: Row, path: string): unknown =>
    path.split(".").reduce<unknown>((v, key) => (v as Row | undefined)?.[key], row);

  function from(table: string) {
    const call: (typeof calls)[number] = { table, filters: [] };
    calls.push(call);
    const preds: ((row: Row) => boolean)[] = [];
    let orderBy: string | null = null;
    const builder = {
      select: () => builder,
      gte(col: string, v: string) {
        call.filters.push(`${col}>=${v}`);
        preds.push((r) => String(valueAt(r, col)) >= v);
        return builder;
      },
      lte(col: string, v: string) {
        call.filters.push(`${col}<=${v}`);
        preds.push((r) => String(valueAt(r, col)) <= v);
        return builder;
      },
      eq(col: string, v: unknown) {
        preds.push((r) => valueAt(r, col) === v);
        return builder;
      },
      neq(col: string, v: unknown) {
        preds.push((r) => valueAt(r, col) !== v);
        return builder;
      },
      order(col: string) {
        orderBy = col;
        return builder;
      },
      range(start: number, end: number) {
        call.range = [start, end];
        return builder;
      },
      then(resolve: (v: { data: Row[] | null; error: Error | null }) => unknown) {
        if (failOn.has(`${table}@${call.range?.[0] ?? 0}`)) {
          return Promise.resolve({ data: null, error: new Error(`${table} failed`) }).then(resolve);
        }
        let rows = (tables[table] ?? []).filter((r) => preds.every((p) => p(r)));
        if (orderBy) {
          const key = orderBy;
          rows = [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
        }
        const [start, end] = call.range ?? [0, rows.length - 1];
        const page = rows.slice(start, Math.min(end + 1, start + maxRows));
        return Promise.resolve({ data: page, error: null }).then(resolve);
      },
    };
    return builder;
  }

  return { client: { from } as never, calls, failOn };
}

const id = (n: number) => `id-${String(n).padStart(6, "0")}`;

describe("report date ranges (Africa/Mogadishu)", () => {
  test("a custom range covers both picked days in full, local time", () => {
    const range = customRange("2026-11-30", "2026-11-30");
    assert.deepEqual(range, {
      from: "2026-11-29T21:00:00.000Z", // 00:00 EAT
      to: "2026-11-30T20:59:59.999Z", // 23:59:59.999 EAT
    });
    // The old code used new Date(day).toISOString() for both ends: UTC
    // midnight, so a one-day range had from === to (always empty), the last
    // picked day was always dropped and the first lost its first 3 hours.
    const noonLocal = "2026-11-30T09:00:00.000Z";
    const oldTo = new Date("2026-11-30").toISOString();
    assert.ok(noonLocal > oldTo && noonLocal <= range!.to);
  });

  test("reversed, missing or impossible days give no range", () => {
    assert.equal(customRange("2026-11-30", "2026-11-29"), null);
    assert.equal(customRange("", "2026-11-29"), null);
    assert.equal(customRange("2026-02-31", "2026-03-01"), null);
    assert.equal(parseLocalDay("30/11/2026"), null);
    assert.equal(parseLocalDay("2026-11-30")?.getHours(), 0);
  });

  test("today starts at local midnight, not UTC midnight", () => {
    const now = new Date("2026-11-29T22:30:00.000Z"); // 01:30 on the 30th, EAT
    assert.deepEqual(presetRange("today", now), {
      from: "2026-11-29T21:00:00.000Z",
      to: "2026-11-29T22:30:00.000Z",
    });
    assert.equal(presetRange("week", now).from, "2026-11-22T22:30:00.000Z");
    assert.equal(presetRange("month", now).from, "2026-10-30T22:30:00.000Z");
  });

  test("expense days are the local days of the range", () => {
    const today = presetRange("today", new Date("2026-11-30T09:00:00.000Z"));
    // range.from.slice(0, 10) would have been "2026-11-29": yesterday's
    // expenses counted against today's profit.
    assert.deepEqual(expenseDayBounds(today), { from: "2026-11-30", to: "2026-11-30" });
    assert.equal(localDayKey("2026-11-29T21:30:00.000Z"), "2026-11-30");
  });
});

describe("sales report", () => {
  test("totals and the daily breakdown use the local calendar day", async () => {
    const { client, calls } = fakeSupabase({
      payments: [
        { id: id(1), amount: "5.00", method: "CASH", created_at: "2026-11-29T21:15:00.000Z" },
        { id: id(2), amount: "7.50", method: "EVC", created_at: "2026-11-30T10:00:00.000Z" },
      ],
      orders: [{ id: id(1), status: "COMPLETED", source: "QR", created_at: "2026-11-29T21:10:00.000Z" }],
      expenses: [
        { id: id(1), amount: "100.00", expense_date: "2026-11-29" },
        { id: id(2), amount: "3.00", expense_date: "2026-11-30" },
      ],
    });
    const report = await getSalesReport(client, customRange("2026-11-30", "2026-11-30")!);

    assert.equal(report.totalSales, 12.5);
    assert.deepEqual(report.byDay, [{ date: "2026-11-30", total: 12.5 }]);
    assert.equal(report.totalExpenses, 3, "yesterday's expense must not count");
    assert.equal(report.netProfit, 9.5);
    assert.equal(report.totalOrders, 1);
    const expenseCall = calls.find((c) => c.table === "expenses")!;
    assert.deepEqual(expenseCall.filters, ["expense_date>=2026-11-30", "expense_date<=2026-11-30"]);
  });

  test("reads past the 1000-row response cap instead of under-reporting", async () => {
    const payments = Array.from({ length: 2500 }, (_, i) => ({
      id: id(i),
      amount: "2.00",
      method: i % 2 ? "CASH" : "EVC",
      created_at: "2026-11-15T09:00:00.000Z",
    }));
    const orders = payments.map((p) => ({ id: p.id, status: "COMPLETED", source: "CASHIER", created_at: p.created_at }));
    const { client, calls } = fakeSupabase({ payments, orders, expenses: [] });

    const report = await getSalesReport(client, customRange("2026-11-01", "2026-11-30")!);

    assert.equal(report.totalPayments, 2500);
    assert.equal(report.totalSales, 5000);
    assert.equal(report.totalOrders, 2500);
    assert.deepEqual(
      report.byPaymentMethod.map((m) => m.count).reduce((a, b) => a + b, 0),
      2500
    );
    assert.deepEqual(
      calls.filter((c) => c.table === "payments").map((c) => c.range),
      [
        [0, 999],
        [1000, 1999],
        [2000, 2999],
      ]
    );
  });

  test("an error on a later page is thrown, not reported as a smaller total", async () => {
    const payments = Array.from({ length: 1200 }, (_, i) => ({
      id: id(i),
      amount: "1.00",
      method: "CASH",
      created_at: "2026-11-15T09:00:00.000Z",
    }));
    const { client, failOn } = fakeSupabase({ payments, orders: [], expenses: [] });
    failOn.add("payments@1000");
    await assert.rejects(
      getSalesReport(client, customRange("2026-11-01", "2026-11-30")!),
      /payments failed/
    );
  });
});

describe("other report queries page through every row", () => {
  const range = customRange("2026-11-01", "2026-11-30")!;
  const inRange = "2026-11-15T09:00:00.000Z";

  test("best-selling products", async () => {
    const order_items = Array.from({ length: 1500 }, (_, i) => ({
      id: id(i),
      product_name: i < 1100 ? "Shaah" : "Bur",
      quantity: 1,
      subtotal: "1.00",
      order: { created_at: inRange, status: i === 0 ? "CANCELLED" : "COMPLETED" },
    }));
    const { client } = fakeSupabase({ order_items });
    const top = await getTopProducts(client, range, 10);
    assert.deepEqual(top, [
      { name: "Shaah", quantity: 1099, revenue: 1099 },
      { name: "Bur", quantity: 400, revenue: 400 },
    ]);
  });

  test("cashier performance and staff activity", async () => {
    const cashier = { id: "c1", full_name: "Amina" };
    const payments = Array.from({ length: 1001 }, (_, i) => ({ id: id(i), amount: "1.00", created_at: inRange, cashier }));
    const order_status_history = Array.from({ length: 2000 }, (_, i) => ({
      id: id(i),
      status: i % 2 ? "SERVED" : "READY",
      changed_at: inRange,
      user: { id: "w1", full_name: "Hodan" },
    }));
    const { client } = fakeSupabase({ payments, order_status_history });

    assert.deepEqual(await getCashierPerformance(client, range), [
      { name: "Amina", total: 1001, count: 1001 },
    ]);
    assert.deepEqual(await getStaffActivityCounts(client, range, "SERVED"), [
      { name: "Hodan", count: 1000 },
    ]);
  });

  test("fetchAllRows stops after a short page", async () => {
    const seen: [number, number][] = [];
    const rows = await fetchAllRows(async (from, to) => {
      seen.push([from, to]);
      return { data: from === 0 ? new Array(REPORT_PAGE_SIZE).fill(1) : [1, 2], error: null };
    });
    assert.equal(rows.length, REPORT_PAGE_SIZE + 2);
    assert.deepEqual(seen, [
      [0, 999],
      [1000, 1999],
    ]);
  });
});
