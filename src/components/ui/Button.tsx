import type { ComponentProps } from "react";
import { Loader2 } from "lucide-react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white shadow-xs enabled:hover:bg-brand-strong [a&]:hover:bg-brand-strong",
  secondary: "border border-slate-300 bg-card text-ink shadow-xs enabled:hover:bg-surface [a&]:hover:bg-surface",
  ghost: "text-ink-muted enabled:hover:bg-surface-muted enabled:hover:text-ink [a&]:hover:bg-surface-muted [a&]:hover:text-ink",
  danger: "bg-danger text-white shadow-xs enabled:hover:bg-danger-strong [a&]:hover:bg-danger-strong",
};
const SIZE: Record<ButtonSize, string> = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm" };

/** The look alone, for a link that should read as a button: `<Link className={buttonClass("primary")}>`. */
export const buttonClass = (variant: ButtonVariant = "secondary", size: ButtonSize = "md") =>
  `focus-ring inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]}`;

/** `loading` disables the button and adds a spinner; its name stays the same. `className` is for margin and width only. */
export default function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  type = "button",
  className = "",
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${buttonClass(variant, size)} ${className}`}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
