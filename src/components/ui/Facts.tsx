import type { ReactNode } from "react";

/** `wide`: over the whole line, where there are two of them to a line. */
export type Fact = [name: string, value: ReactNode, wide?: boolean];

/** Two facts to a line from sm, one on a phone. */
export const PAIRS = "grid-cols-[6rem_1fr] sm:grid-cols-[6rem_1fr_6rem_1fr]";

/** A ruled form, like the fields of a paper voucher: each name in a gray cell with its value beside it. `className` sets the
 * columns, and the frame where there is no card around it. */
export default function Facts({ rows, className = "grid-cols-[6rem_1fr]" }: { rows: Fact[]; className?: string }) {
  return (
    // As in Stats, the lines are the gaps between the cells
    <dl className={`grid gap-px bg-surface-muted text-sm ${className}`}>
      {rows.map(([name, value, wide]) => (
        <div key={name} className="contents">
          <dt className="bg-surface px-3 py-2 text-ink-muted">{name}</dt>
          <dd className={`min-w-0 break-words bg-card px-3 py-2 tabular-nums text-ink ${wide ? "sm:col-span-3" : ""}`}>
            {value || <span className="text-ink-subtle">—</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
