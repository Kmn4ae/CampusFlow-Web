import { formatWon } from "../lib/ledgerFormat";
import type { LedgerTotals } from "../types/ledger";
import type { Metric } from "./LedgerDetail";

/**
 * Four cards: carryover, income, expense, current balance (from ledgerTotals of ledger_entries).
 * With onSelect the cards are toggle buttons (the dashboard opens a chart under them); without, static.
 */
export default function BalanceSummary({
  totals,
  selected = null,
  onSelect,
}: {
  totals: LedgerTotals;
  selected?: Metric | null;
  onSelect?: (m: Metric) => void;
}) {
  const cards: [Metric, string, number, string][] = [
    ["carryover", "이월금", totals.carryover, "text-slate-900"],
    ["income", "수입", totals.income, "text-emerald-700"],
    ["expense", "지출", totals.expense, "text-rose-700"],
    ["balance", "현재 잔액", totals.balance, "text-slate-900"],
  ];
  if (!onSelect) {
    return (
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="잔액 요약">
        {cards.map(([key, label, value, color]) => (
          <div key={key} className="rounded-lg border border-slate-200 bg-white p-3">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={`mt-1 text-lg font-semibold ${color}`}>{formatWon(value)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" aria-label="잔액 요약">
      {cards.map(([key, label, value, color]) => (
        <button
          key={key}
          type="button"
          aria-pressed={selected === key}
          onClick={() => onSelect(key)}
          className={`rounded-lg border bg-white p-3 text-left transition hover:border-slate-500 hover:shadow-sm ${
            selected === key ? "border-slate-900 ring-1 ring-slate-900" : "border-slate-200"
          }`}
        >
          <span className="block text-xs text-slate-500">{label}</span>
          <span className={`mt-1 block text-lg font-semibold ${color}`}>{formatWon(value)}</span>
        </button>
      ))}
    </div>
  );
}
