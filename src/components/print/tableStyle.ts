// Class strings for the tables of the printed sheets (the report and the bank reconciliation).
// The tables use border-separate with borders on the right and bottom of each cell and on the top and left of the table:
// collapsed borders are shared between rows, so Chrome loses the shared line at a page break and clips the table's right edge.
// Width is set where the table is used (w-full, or w-auto for the signature table).
export const TABLE = "border-separate border-spacing-0 border-l border-t border-slate-400 text-xs";
// Alignment is added where the header is used (text-left, text-center, text-right).
export const TH = "whitespace-nowrap border-b border-r border-slate-400 bg-slate-100 px-2 py-1 font-semibold print:bg-slate-100 print:py-0.5";
export const TD = "border-b border-r border-slate-400 px-2 py-1 print:py-0.5";
// Short columns (date, category, event) and money never break inside a cell; only the free-text column wraps.
export const SHORT = `${TD} whitespace-nowrap`;
export const NUM = `${SHORT} text-right tabular-nums`;
