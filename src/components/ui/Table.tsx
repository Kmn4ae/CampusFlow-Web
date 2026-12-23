import type { ComponentProps } from "react";
import { CARD } from "./Card";

/** Money, dates and counts: right-aligned, equal-width digits, never broken over two lines. */
export const NUM = "whitespace-nowrap text-right tabular-nums";

/** A table that scrolls sideways inside its own box on a narrow screen. Rows light up on hover.
 * Give `wrapperClassName="print:overflow-visible"` to one that is printed. */
export function Table({ wrapperClassName = "", className = "", ...rest }: ComponentProps<"table"> & { wrapperClassName?: string }) {
  return (
    <div className={`overflow-x-auto ${CARD} ${wrapperClassName}`}>
      <table
        {...rest}
        className={`w-full border-collapse text-left text-sm text-ink [&_tbody_tr]:border-t [&_tbody_tr]:border-surface-muted [&_tbody_tr:hover]:bg-surface ${className}`}
      />
    </div>
  );
}

export function Th({ numeric = false, className = "", scope = "col", ...rest }: ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th {...rest} scope={scope} className={`whitespace-nowrap bg-surface/50 px-3 py-2.5 text-xs font-medium text-ink-muted ${numeric ? NUM : ""} ${className}`} />
  );
}

export function Td({ numeric = false, className = "", ...rest }: ComponentProps<"td"> & { numeric?: boolean }) {
  return <td {...rest} className={`px-3 py-2.5 align-baseline ${numeric ? NUM : ""} ${className}`} />;
}
