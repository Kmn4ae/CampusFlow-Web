import type { ComponentProps } from "react";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "income" | "expense";

const TONE: Record<BadgeTone, string> = {
  neutral: "bg-surface-muted text-ink-muted",
  brand: "bg-brand-soft text-brand",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  income: "bg-income-soft text-income",
  expense: "bg-expense-soft text-expense",
};

/** A pill. The color only supports the text: the text must say it too. */
export default function Badge({ tone = "neutral", className = "", ...rest }: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return <span {...rest} className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${TONE[tone]} ${className}`} />;
}
