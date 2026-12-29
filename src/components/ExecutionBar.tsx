import type { BudgetExecution } from "../types/budget";

/** Confirmed spending, then what is still being approved, as one bar of the plan. The numbers next to it say the same. */
export default function ExecutionBar({
  of: { planned_krw: planned, confirmed_krw: confirmed, pending_krw: pending },
  className = "h-2",
}: {
  of: Pick<BudgetExecution["summary"], "planned_krw" | "confirmed_krw" | "pending_krw">;
  className?: string;
}) {
  if (planned <= 0) return null;
  // Spending can pass the plan, and a pending correction can be negative: the bar stays inside its track
  const end = (won: number) => Math.min(100, Math.max(0, (won * 100) / planned));
  return (
    <div aria-hidden className={`relative overflow-hidden rounded-xs bg-surface-muted ${className}`}>
      <div className="absolute inset-y-0 left-0 bg-brand/35" style={{ width: `${end(confirmed + pending)}%` }} />
      <div className={`absolute inset-y-0 left-0 ${confirmed > planned ? "bg-danger" : "bg-brand"}`} style={{ width: `${end(confirmed)}%` }} />
    </div>
  );
}
