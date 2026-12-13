import type { Transaction } from "../types/ledger";
import type { FiscalYear } from "../types/org";

/** One row of a bar chart: label, won amount, share of the chart's total (0..1). */
export interface BarRow {
  label: string;
  value: number;
  share: number;
}

/** A month of the fiscal year: key YYYY-MM and its income, expense and end-of-month balance. */
export interface MonthRow {
  key: string;
  label: string; // "3월"
  income: number;
  expense: number;
  balance: number;
}

type Entry = Pick<Transaction, "kind" | "amount" | "occurred_on" | "category_id">;

const withShares = (rows: { label: string; value: number }[]): BarRow[] => {
  const total = rows.reduce((s, r) => s + r.value, 0);
  return rows.map((r) => ({ ...r, share: total > 0 ? r.value / total : 0 }));
};

/** Income or expense per category, largest first; an unknown id shows as "#id". */
export function byCategory(entries: Entry[], kind: "income" | "expense", names: Map<number, string>): BarRow[] {
  const sums = new Map<number, number>();
  for (const e of entries) {
    if (e.kind === kind && e.category_id != null) sums.set(e.category_id, (sums.get(e.category_id) ?? 0) + e.amount);
  }
  return withShares(
    [...sums].map(([id, value]) => ({ label: names.get(id) ?? `#${id}`, value })).sort((a, b) => b.value - a.value),
  );
}

/**
 * The fiscal year month by month (starts_on..ends_on). A 전년도 정정 row is dated in the previous year: it counts
 * in the first month, like the balance it changes.
 */
export function monthly(entries: Entry[], year: Pick<FiscalYear, "starts_on" | "ends_on">): MonthRow[] {
  const rows: MonthRow[] = [];
  let [y, m] = year.starts_on.split("-").map(Number);
  const last = year.ends_on.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > last) break;
    rows.push({ key, label: `${m}월`, income: 0, expense: 0, balance: 0 });
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  let opening = 0;
  for (const e of entries) {
    if (e.kind === "carryover") {
      opening += e.amount;
      continue;
    }
    const key = e.occurred_on < year.starts_on ? rows[0]?.key : e.occurred_on.slice(0, 7);
    const row = rows.find((r) => r.key === key);
    if (row) row[e.kind] += e.amount;
  }
  let balance = opening;
  for (const r of rows) {
    balance += r.income - r.expense;
    r.balance = balance;
  }
  return rows;
}

/** Bars for one side of the monthly table, with shares of that side's year total. */
export function monthBars(rows: MonthRow[], side: "income" | "expense"): BarRow[] {
  return withShares(rows.map((r) => ({ label: r.label, value: r[side] })));
}

/** Gridline values, top to bottom, at a round step (1·2·5 × 10^k won, at least 1) covering lo..hi in about 4 bands. */
export function axisTicks(lo: number, hi: number): number[] {
  const raw = Math.max((hi - lo) / 4, 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const bottom = Math.floor(lo / step) * step;
  const top = Math.max(Math.ceil(hi / step) * step, bottom + step); // at least one band, even for an all-zero year
  const ticks: number[] = [];
  for (let t = top; t >= bottom; t -= step) ticks.push(t);
  return ticks;
}
