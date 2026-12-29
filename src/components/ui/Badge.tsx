import type { ComponentProps } from "react";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "income" | "expense";

const TONE: Record<BadgeTone, string> = {
  neutral: "border-line bg-card text-ink-muted",
  brand: "border-brand/30 bg-brand-soft text-brand-strong",
  success: "border-success/25 bg-success-soft text-success",
  warning: "border-warning/30 bg-warning-soft text-warning",
  danger: "border-danger/30 bg-danger-soft text-danger",
  income: "border-income/25 bg-income-soft text-income",
  expense: "border-expense/25 bg-expense-soft text-expense",
};

/** A small outlined tag, like a stamp on a voucher. The color only supports the text: the text must say it too. The public
 * settlement prints it: paper keeps the pill it was laid out with. */
export default function Badge({ tone = "neutral", className = "", ...rest }: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return <span {...rest} className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums not-print:rounded not-print:border not-print:px-1.5 not-print:py-px ${TONE[tone]} ${className}`} />;
}
