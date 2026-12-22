import type { ComponentPropsWithoutRef } from "react";

/** A white panel. `padded={false}` when what is inside (a table) brings its own spacing. */
export default function Card({
  as: Tag = "div",
  padded = true,
  className = "",
  ...rest
}: ComponentPropsWithoutRef<"section"> & { as?: "div" | "section" | "article"; padded?: boolean }) {
  return <Tag {...rest} className={`rounded-xl border border-slate-200/80 bg-card shadow-xs ${padded ? "p-4 sm:p-5" : ""} ${className}`} />;
}
