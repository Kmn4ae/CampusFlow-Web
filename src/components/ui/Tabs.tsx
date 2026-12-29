import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** A tab list: one tab in the Tab order; ←/→ (wrapping), Home and End move and select. The panel is the caller's:
 * `<div role="tabpanel" id={panelId} aria-labelledby={`${idPrefix}${value}`}>`. */
export default function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  idPrefix = "tab-",
  panelId,
  variant = "underline",
}: {
  label: string;
  tabs: readonly { id: T; label: ReactNode }[];
  value: NoInfer<T>;
  onChange(id: NoInfer<T>): void;
  idPrefix?: string;
  panelId?: string;
  variant?: "underline" | "segment";
}) {
  const underline = variant === "underline";
  // The marker of the open tab slides from one to the next. It lies inside the scrolling list, so it scrolls along;
  // until it is measured the tab draws its own.
  const list = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null);
  const ids = tabs.map((t) => t.id).join();
  useLayoutEffect(() => {
    const place = () => {
      const tab = list.current?.querySelector<HTMLElement>("[aria-selected=true]");
      const left = tab?.offsetLeft ?? 0;
      const width = tab?.offsetWidth ?? 0;
      setMark((m) => (width === 0 ? null : m?.left === left && m.width === width ? m : { left, width }));
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(place); // the font arriving, a longer label, the window
    for (const tab of list.current?.querySelectorAll("[role=tab]") ?? []) sizes.observe(tab);
    return () => sizes.disconnect();
  }, [value, ids]);
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className={`relative flex gap-1 overflow-x-auto ${underline ? "border-b border-line" : "w-fit max-w-full rounded-md bg-surface-muted p-0.5"}`}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // the browser's own shortcuts (Alt+← is back)
        const i = tabs.findIndex((t) => t.id === value);
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next == null) return;
        e.preventDefault();
        const at = (next + tabs.length) % tabs.length;
        onChange(tabs[at].id);
        (e.currentTarget.children[at] as HTMLElement).focus();
      }}
    >
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`${idPrefix}${t.id}`}
            aria-selected={on}
            aria-controls={panelId}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.id)}
            // The ring is drawn inside: the scrolling list would cut it off
            className={`focus-ring -outline-offset-2! shrink-0 whitespace-nowrap px-3 text-sm font-medium transition-colors ${
              underline
                ? `border-b-2 py-2 ${on && !mark ? "border-brand-strong" : "border-transparent"} ${on ? "text-ink" : "text-ink-muted hover:text-ink"}`
                : `relative z-10 rounded py-1.5 ${on ? `text-ink ${mark ? "" : "bg-card shadow-xs"}` : "text-ink-muted hover:text-ink"}`
            }`}
          >
            {t.label}
          </button>
        );
      })}
      {mark && (
        <span
          aria-hidden
          className={`pointer-events-none absolute left-0 transition-[transform,width] duration-200 ease-glide ${
            underline ? "bottom-0 border-b-2 border-brand-strong" : "inset-y-0.5 rounded bg-card shadow-xs"
          }`}
          style={{ width: mark.width, transform: `translateX(${mark.left}px)` }}
        />
      )}
    </div>
  );
}
