import { ChevronRight } from "lucide-react";
import { followLight } from "../lib/motion";
import type { LedgerTotals } from "../types/ledger";
import type { Metric } from "./LedgerDetail";
import CountUp from "./ui/CountUp";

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
    ["carryover", "이월금", totals.carryover, "text-ink"],
    ["income", "수입", totals.income, "text-income"],
    ["expense", "지출", totals.expense, "text-expense"],
    ["balance", "현재 잔액", totals.balance, "text-ink"],
  ];
  const card = "rounded-xl border bg-card p-3 shadow-xs sm:p-4";
  const name = "text-xs text-ink-muted";
  const amount = "mt-1 text-lg font-semibold tabular-nums";
  if (!onSelect) {
    return (
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="잔액 요약">
        {cards.map(([key, label, value, color]) => (
          <div key={key} className={`${card} border-slate-200/80`}>
            <dt className={name}>{label}</dt>
            <dd className={`${amount} ${color}`}><CountUp value={value} /></dd>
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
          onPointerMove={followLight}
          className={`focus-ring ${card} spotlight text-left hover:border-brand motion-reduce:hover:bg-brand-soft ${
            selected === key ? "border-brand ring-1 ring-brand" : "border-slate-200/80"
          }`}
        >
          <span className={`flex items-center justify-between gap-1 ${name}`}>
            {label}
            <ChevronRight className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-glide ${selected === key ? "rotate-90" : ""}`} aria-hidden />
          </span>
          <span className={`block ${amount} ${color}`}><CountUp value={value} /></span>
        </button>
      ))}
    </div>
  );
}
