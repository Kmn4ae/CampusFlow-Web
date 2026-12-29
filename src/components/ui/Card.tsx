import type { ComponentPropsWithoutRef } from "react";

/** The look alone, for a box that cannot be a Card (a table's frame, a list). A hairline, no shadow: that is for what floats. */
export const CARD = "rounded-lg border border-line bg-card";

/** A white panel. `padded={false}` when what is inside (a table, rows from edge to edge) brings its own spacing. */
export default function Card({
  as: Tag = "div",
  padded = true,
  className = "",
  ...rest
}: ComponentPropsWithoutRef<"section"> & { as?: "div" | "section" | "article"; padded?: boolean }) {
  return <Tag {...rest} className={`${CARD} ${padded ? "p-4 sm:p-5" : ""} ${className}`} />;
}
