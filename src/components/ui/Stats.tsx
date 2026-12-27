import type { ReactNode } from "react";

export interface Stat {
  label: string;
  value: ReactNode;
  color?: string;
  /** What the others add up to: it gets the double rule of a ledger. */
  total?: boolean;
}

/** The figures on top of a screen, side by side in one box with hairlines between them. `className` sets the columns. */
export default function Stats({
  label,
  items,
  className = "grid-cols-2 lg:grid-cols-4",
  cellClassName = "",
}: {
  label?: string;
  items: Stat[];
  className?: string;
  cellClassName?: string;
}) {
  return (
    // The lines are the gaps between white cells: they are right however the cells wrap
    <dl aria-label={label} className={`grid gap-px overflow-hidden rounded-lg border border-line bg-surface-muted ${className}`}>
      {items.map(({ label: name, value, color = "text-ink", total }) => (
        <div key={name} className={`bg-card px-3 py-3 sm:px-4 ${cellClassName}`}>
          <dt className="text-xs text-ink-muted">{name}</dt>
          <dd className={`mt-1 text-lg font-semibold tabular-nums ${color}`}>
            <span className={total ? "total-rule" : undefined}>{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
