import { formatWon } from "../lib/ledgerFormat";
import type { LedgerTotals } from "../types/ledger";

/** Four cards: carryover, income, expense, current balance (from ledgerTotals of ledger_entries). */
export default function BalanceSummary({ totals }: { totals: LedgerTotals }) {
  const cards: [string, number, string][] = [
    ["이월금", totals.carryover, "text-slate-900"],
    ["수입", totals.income, "text-emerald-700"],
    ["지출", totals.expense, "text-rose-700"],
    ["현재 잔액", totals.balance, "text-slate-900"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="잔액 요약">
      {cards.map(([label, value, color]) => (
        <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className={`mt-1 text-lg font-semibold ${color}`}>{formatWon(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
