import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { usePresence } from "../../lib/motion";

/**
 * Unfolds in place when `open` and folds away when not; what is inside is gone once folded, and each opening is a fresh one.
 * While it folds it keeps showing what it held (the caller may already have nothing to give) and cannot be used.
 * `gap` is the space the parent puts between its children: it folds with the content.
 */
export default function Collapse({
  open,
  gap = "1.5rem",
  appear = true,
  onGone,
  children,
}: {
  open: boolean;
  gap?: string;
  /** false: already open when it first shows, no unfolding */
  appear?: boolean;
  onGone?: () => void;
  children: ReactNode;
}) {
  const present = usePresence(open, onGone);
  const [opening, setOpening] = useState({ open, n: 0, unfold: appear });
  if (opening.open !== open) setOpening({ open, n: opening.n + (open ? 1 : 0), unfold: true });
  const held = useRef(children);
  useEffect(() => {
    if (open) held.current = children;
  });
  if (!present) return null;
  return (
    <div
      inert={!open}
      aria-hidden={!open || undefined}
      className={`fold ${opening.unfold ? "fold-in" : ""}`}
      style={{ "--fold-gap": gap } as CSSProperties}
      // Once under way it is done with: a panel in a hidden tab would unfold again each time the tab is shown
      onTransitionStart={() => setOpening((o) => (o.unfold ? { ...o, unfold: false } : o))}
    >
      <div>
        <Fragment key={opening.n}>{open ? children : held.current}</Fragment>
      </div>
    </div>
  );
}
