"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import {
  getSalesReport,
  getTopProducts,
  getCashierPerformance,
  getStaffActivityCounts,
  type DateRange,
} from "@/lib/services/reports";
import { beginLatestRequest, isLatestRequest } from "@/lib/latest-request";
import { customRange, presetRange, type ReportPreset } from "@/lib/report-range";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { downloadCsv } from "@/lib/utils/csv";
import { formatCurrency } from "@/lib/utils";
import { useT } from "@/lib/i18n";

type Report = Awaited<ReturnType<typeof getSalesReport>>;
type TopProducts = Awaited<ReturnType<typeof getTopProducts>>;
type StaffPerf = Awaited<ReturnType<typeof getCashierPerformance>>;
type ActivityCounts = Awaited<ReturnType<typeof getStaffActivityCounts>>;

export function ReportsView({
  initialReport,
  initialTopProducts,
  initialCashierPerf,
  initialWaiterActivity,
  initialKitchenActivity,
  currency,
}: {
  initialReport: Report;
  initialTopProducts: TopProducts;
  initialCashierPerf: StaffPerf;
  initialWaiterActivity: ActivityCounts;
  initialKitchenActivity: ActivityCounts;
  currency: string;
}) {
  const t = useT();
  const [preset, setPreset] = useState("today");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(initialReport);
  const [topProducts, setTopProducts] = useState(initialTopProducts);
  const [cashierPerf, setCashierPerf] = useState(initialCashierPerf);
  const [waiterActivity, setWaiterActivity] = useState(initialWaiterActivity);
  const [kitchenActivity, setKitchenActivity] = useState(initialKitchenActivity);
  // Switching periods quickly must not let a slower, older response win.
  const requestSequence = useRef(0);

  async function loadRange(range: DateRange) {
    const token = beginLatestRequest(requestSequence);
    setLoading(true);
    try {
      const supabase = createClient();
      const [r, tp, cp, wa, ka] = await Promise.all([
        getSalesReport(supabase, range),
        getTopProducts(supabase, range, 10),
        getCashierPerformance(supabase, range),
        getStaffActivityCounts(supabase, range, "SERVED"),
        getStaffActivityCounts(supabase, range, "READY"),
      ]);
      if (!isLatestRequest(requestSequence, token)) return;
      setReport(r);
      setTopProducts(tp);
      setCashierPerf(cp);
      setWaiterActivity(wa);
      setKitchenActivity(ka);
    } catch (err) {
      if (!isLatestRequest(requestSequence, token)) return;
      toast.error(err instanceof Error && err.message ? err.message : t("errors.generic"));
    } finally {
      if (isLatestRequest(requestSequence, token)) setLoading(false);
    }
  }

  function handlePreset(value: string) {
    setPreset(value);
    if (value !== "custom") loadRange(presetRange(value as ReportPreset));
  }

  // Both picked days are covered in full, in the viewer's own timezone; a
  // missing or reversed pair gives null and keeps Apply disabled.
  const selectedCustomRange = customRange(customFrom, customTo);

  function applyCustom() {
    if (selectedCustomRange) loadRange(selectedCustomRange);
  }

  function exportSalesCsv() {
    downloadCsv(
      `sales-report-${new Date().toISOString().slice(0, 10)}.csv`,
      report.byDay.map((d) => ({ date: d.date, total: d.total }))
    );
  }

  return (
    <div className="flex-1 space-y-6 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t("reports.title")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Select className="w-auto" value={preset} onChange={(e) => handlePreset(e.target.value)}>
            <option value="today">{t("common.today")}</option>
            <option value="week">{t("reports.thisWeek")}</option>
            <option value="month">{t("reports.thisMonth")}</option>
            <option value="custom">{t("reports.customRange")}</option>
          </Select>
          {preset === "custom" && (
            <>
              <Input
                type="date"
                className="w-auto"
                aria-label={t("reports.from")}
                value={customFrom}
                max={customTo || undefined}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
              <Input
                type="date"
                className="w-auto"
                aria-label={t("reports.to")}
                value={customTo}
                min={customFrom || undefined}
                onChange={(e) => setCustomTo(e.target.value)}
              />
              <Button
                size="sm"
                onClick={applyCustom}
                loading={loading}
                disabled={!selectedCustomRange}
              >
                {t("common.apply")}
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={exportSalesCsv}>
            <Download className="h-4 w-4" /> {t("common.export")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label={t("dashboard.sales")} value={formatCurrency(report.totalSales, currency)} />
        <SummaryCard label={t("expenses.title")} value={formatCurrency(report.totalExpenses, currency)} />
        <SummaryCard label={t("reports.netProfit")} value={formatCurrency(report.netProfit, currency)} />
        <SummaryCard label={t("nav.orders")} value={String(report.totalOrders)} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("reports.bestSelling")}</CardTitle>
          </CardHeader>
          <CardContent>
            {topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("reports.noSalesInPeriod")}</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {topProducts.map((p) => (
                    <tr key={p.name} className="border-t border-border first:border-0">
                      <td className="py-1.5">{p.name}</td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {t("reports.soldCount", { count: p.quantity })}
                      </td>
                      <td className="py-1.5 text-right font-medium">
                        {formatCurrency(p.revenue, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("reports.cashierPerformance")}</CardTitle>
          </CardHeader>
          <CardContent>
            {cashierPerf.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("reports.noPaymentsInPeriod")}</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {cashierPerf.map((c) => (
                    <tr key={c.name} className="border-t border-border first:border-0">
                      <td className="py-1.5">{c.name}</td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {t("reports.ordersCountLabel", { count: c.count })}
                      </td>
                      <td className="py-1.5 text-right font-medium">
                        {formatCurrency(c.total, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("reports.waiterActivity")}</CardTitle>
          </CardHeader>
          <CardContent>
            {waiterActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("reports.noActivityInPeriod")}</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {waiterActivity.map((w) => (
                    <tr key={w.name} className="border-t border-border first:border-0">
                      <td className="py-1.5">{w.name}</td>
                      <td className="py-1.5 text-right font-medium">{w.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("reports.kitchenActivity")}</CardTitle>
          </CardHeader>
          <CardContent>
            {kitchenActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("reports.noActivityInPeriod")}</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {kitchenActivity.map((k) => (
                    <tr key={k.name} className="border-t border-border first:border-0">
                      <td className="py-1.5">{k.name}</td>
                      <td className="py-1.5 text-right font-medium">{k.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-bold">{value}</div>
    </Card>
  );
}
