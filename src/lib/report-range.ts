/**
 * Date-range rules for the admin reports.
 *
 * Staff pick days on the calendar of the cafeteria, not in UTC. Everything
 * here works in the runtime's local timezone: the viewer's browser for the
 * interactive reports, the server's zone for the first server render.
 */

export interface DateRange {
  /** Inclusive ISO timestamp. */
  from: string;
  /** Inclusive ISO timestamp. */
  to: string;
}

export type ReportPreset = "today" | "week" | "month";

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a `YYYY-MM-DD` date-picker value as midnight of that local day. */
export function parseLocalDay(value: string): Date | null {
  const match = DAY_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  // Reject values the Date constructor silently rolls over (2026-02-31).
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
    return null;
  }
  return date;
}

/** The local calendar day (`YYYY-MM-DD`) a timestamp falls on. */
export function localDayKey(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function presetRange(preset: ReportPreset, now: Date = new Date()): DateRange {
  const start = new Date(now);
  if (preset === "today") start.setHours(0, 0, 0, 0);
  else if (preset === "week") start.setDate(start.getDate() - 7);
  else start.setDate(start.getDate() - 30);
  return { from: start.toISOString(), to: now.toISOString() };
}

/**
 * A custom range from two date-picker values, covering both whole local days.
 * Returns null when either value is missing/invalid or the range is reversed.
 */
export function customRange(fromDay: string, toDay: string): DateRange | null {
  const start = parseLocalDay(fromDay);
  const endDay = parseLocalDay(toDay);
  if (!start || !endDay || start.getTime() > endDay.getTime()) return null;
  const nextDay = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() + 1);
  const end = new Date(nextDay.getTime() - 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

/** `expenses.expense_date` is a plain date: compare it with local days. */
export function expenseDayBounds(range: DateRange) {
  return { from: localDayKey(range.from), to: localDayKey(range.to) };
}
