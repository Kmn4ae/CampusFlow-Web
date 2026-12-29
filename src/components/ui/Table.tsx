import type { ComponentProps } from "react";
import { CARD } from "./Card";

/** Money, dates and counts: right-aligned, equal-width digits, never broken over two lines. A first column of dates takes
 * `w-px` on its head, so that the dates start at the edge like any other first column. */
export const NUM = "whitespace-nowrap text-right tabular-nums";

/** A row that adds up the ones above it (a `<tr>` of the body or the foot). Its sums take `total-rule`. */
export const TOTAL = "border-t border-line bg-surface font-semibold";

/** A table that scrolls sideways inside its own box on a narrow screen: a gray head over a line, hairlines between the rows,
 * and the row under the mouse lit up. Give `wrapperClassName="print:overflow-visible"` to one that is printed. */
export function Table({ wrapperClassName = "", className = "", ...rest }: ComponentProps<"table"> & { wrapperClassName?: string }) {
  return (
    <div className={`overflow-x-auto ${CARD} ${wrapperClassName}`}>
      <table
        {...rest}
        className={`w-full border-collapse text-left text-sm text-ink [&_thead]:border-b [&_thead]:border-line [&_tbody_tr+tr]:border-t [&_tbody_tr]:border-surface-muted [&_tbody_tr:hover]:bg-surface ${className}`}
      />
    </div>
  );
}

export function Th({ numeric = false, className = "", scope = "col", ...rest }: ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th {...rest} scope={scope} className={`whitespace-nowrap bg-surface px-3 py-2 text-xs font-medium text-ink-muted ${numeric ? NUM : ""} ${className}`} />
  );
}

export function Td({ numeric = false, className = "", ...rest }: ComponentProps<"td"> & { numeric?: boolean }) {
  return <td {...rest} className={`px-3 py-2 align-baseline ${numeric ? NUM : ""} ${className}`} />;
}
