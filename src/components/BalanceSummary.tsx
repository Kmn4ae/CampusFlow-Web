import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatWon } from "../lib/ledgerFormat";
import type { LedgerTotals } from "../types/ledger";
import type { Metric } from "./LedgerDetail";
import Card from "./ui/Card";
import CountUp from "./ui/CountUp";

/**
 * Carryover, income, expense and the current balance (from ledgerTotals of ledger_entries).
 * Without onSelect: four static cards. With it (the dashboard): the balance large on top, `actions` beside it, the other
 * three under it, and each one a toggle button (a chart opens below).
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
    const cards: [string, number, string][] = [
      ["이월금", totals.carryover, "text-ink"],
      ["수입", totals.income, "text-income"],
      ["지출", totals.expense, "text-expense"],
      ["현재 잔액", totals.balance, "text-ink"],
    ];
    return (
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="잔액 요약">
        {cards.map(([label, value, color]) => (
          <Card key={label} padded={false} className="p-3 sm:p-4">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className={`mt-1 text-lg font-semibold tabular-nums tracking-tight ${color}`}>{formatWon(value)}</dd>
          </Card>
        ))}
      </dl>
    );
  }
  const parts: [Metric, string, number, string][] = [
    ["carryover", "이월금", totals.carryover, "text-ink"],
    ["income", "총 수입", totals.income, "text-income"],
    ["expense", "총 지출", totals.expense, "text-expense"],
  ];
  const box = (key: Metric) =>
    `rounded-2xl border bg-card shadow-xs transition-colors ${selected === key ? "border-brand ring-2 ring-brand/30" : "border-black/[0.04] hover:border-brand/40"}`;
  const chevron = (key: Metric, className = "") => (
    <ChevronDown
      className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 ease-glide ${selected === key ? "rotate-180" : ""} ${className}`}
      aria-hidden
    />
  );
  return (
    <div className="space-y-3" role="group" aria-label="잔액 요약">
      <div className={`relative p-5 sm:p-6 ${box("balance")}`}>
        {/* Lies over the whole card; the actions stand on top of it, not inside it */}
        <button
          type="button"
          aria-pressed={selected === "balance"}
          aria-labelledby={balanceId}
          onClick={() => onSelect("balance")}
          className="focus-ring absolute inset-0 rounded-2xl"
        />
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div id={balanceId} className="min-w-0">
            <p className="flex items-center gap-1 text-sm font-medium text-ink-muted">현재 잔액 {chevron("balance")}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums tracking-tight text-ink sm:text-4xl"><CountUp value={totals.balance} /></p>
          </div>
          {actions && <div className="relative flex flex-wrap gap-2">{actions}</div>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {parts.map(([key, label, value, color]) => (
          <button
            key={key}
            type="button"
            aria-pressed={selected === key}
            onClick={() => onSelect(key)}
            // A phone: one line each. From sm: the name over the amount
            className={`focus-ring grid grid-cols-[1fr_auto_auto] items-center gap-x-2 px-4 py-3 text-left sm:grid-cols-[1fr_auto] sm:gap-y-1 sm:p-4 ${box(key)}`}
          >
            <span className="text-sm text-ink-muted sm:text-xs">{label}</span>{" "}
            <span className={`font-semibold tabular-nums tracking-tight sm:order-last sm:col-span-2 sm:text-xl ${color}`}><CountUp value={value} /></span>
            {chevron(key)}
          </button>
        ))}
      </div>
    </div>
  );
}
