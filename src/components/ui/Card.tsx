import type { ComponentPropsWithoutRef } from "react";

/** The look alone, for a box that cannot be a Card (a table's frame, a popover). The shadow lifts it; the line is only a hint. */
export const CARD = "rounded-2xl border border-black/[0.04] bg-card shadow-xs";

/** A white panel. `padded={false}` when what is inside (a table) brings its own spacing. */
export default function Card({
  as: Tag = "div",
  padded = true,
  className = "",
  ...rest
}: ComponentPropsWithoutRef<"section"> & { as?: "div" | "section" | "article"; padded?: boolean }) {
  return <Tag {...rest} className={`${CARD} ${padded ? "p-4 sm:p-5" : ""} ${className}`} />;
}
