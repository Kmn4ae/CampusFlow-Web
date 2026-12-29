import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatWon } from "../lib/ledgerFormat";
import type { LedgerTotals } from "../types/ledger";
import type { Metric } from "./LedgerDetail";
import CountUp from "./ui/CountUp";
import Stats from "./ui/Stats";

/**
 * Carryover, income, expense and the current balance (from ledgerTotals of ledger_entries).
 * Without onSelect: one static strip. With it (the dashboard): the balance large on top, `actions` beside it, the other
 * three under it, and each one a toggle button: the panel below shows its charts, and the overview again once it is let go.
 */
export default function BalanceSummary({
  totals,
  selected = null,
  onSelect,
  actions,
}: {
  totals: LedgerTotals;
  selected?: Metric | null;
  onSelect?: (m: Metric) => void;
  actions?: ReactNode;
}) {
  const balanceId = useId();
  if (!onSelect) {
    return (
      <Stats
        label="잔액 요약"
        items={[
          { label: "이월금", value: formatWon(totals.carryover) },
          { label: "수입", value: formatWon(totals.income), color: "text-income" },
          { label: "지출", value: formatWon(totals.expense), color: "text-expense" },
          { label: "현재 잔액", value: formatWon(totals.balance), total: true },
        ]}
      />
    );
  }
  const parts: [Metric, string, number, string][] = [
    ["carryover", "이월금", totals.carryover, "text-ink"],
    ["income", "총 수입", totals.income, "text-income"],
    ["expense", "총 지출", totals.expense, "text-expense"],
  ];
  const open = (key: Metric) =>
    `transition-colors ${selected === key ? "bg-brand-soft after:absolute after:inset-x-0 after:bottom-0 after:h-0.75 after:bg-brand-strong" : "hover:bg-surface"}`;
  const chevron = (key: Metric, className = "") => (
    <ChevronDown
      className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 ease-glide ${selected === key ? "rotate-180" : ""} ${className}`}
      aria-hidden
    />
  );
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-card" role="group" aria-label="잔액 요약">
      <div className={`relative p-4 sm:p-5 ${open("balance")}`}>
        {/* Lies over the whole box; the actions stand on top of it, not inside it */}
        <button
          type="button"
          aria-pressed={selected === "balance"}
          aria-labelledby={balanceId}
          onClick={() => onSelect("balance")}
          className="focus-ring absolute inset-0 -outline-offset-2!"
        />
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div id={balanceId} className="min-w-0">
            <p className="flex items-center gap-1 text-sm font-medium text-ink-muted">현재 잔액 {chevron("balance")}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-ink sm:text-4xl">
              <span className="total-rule pb-1"><CountUp value={totals.balance} /></span>
            </p>
          </div>
          {actions && <div className="relative flex flex-wrap gap-2">{actions}</div>}
        </div>
      </div>
      <div className="grid divide-surface-muted border-t border-line max-sm:divide-y sm:grid-cols-3 sm:divide-x">
        {parts.map(([key, label, value, color]) => (
          <button
            key={key}
            type="button"
            aria-pressed={selected === key}
            onClick={() => onSelect(key)}
            // A phone: one line each. From sm: the name over the amount
            className={`focus-ring -outline-offset-2! relative grid grid-cols-[1fr_auto_auto] items-center gap-x-2 px-4 py-3 text-left sm:grid-cols-[1fr_auto] sm:px-5 ${open(key)}`}
          >
            <span className="text-sm text-ink-muted sm:text-xs">{label}</span>{" "}
            <span className={`font-semibold tabular-nums tracking-tight sm:order-last sm:col-span-2 sm:text-lg ${color}`}><CountUp value={value} /></span>
            {chevron(key)}
          </button>
        ))}
      </div>
    </div>
  );
}
