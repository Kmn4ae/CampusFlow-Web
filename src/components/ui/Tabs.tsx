import type { ReactNode } from "react";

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
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`flex gap-1 overflow-x-auto ${underline ? "border-b border-slate-200" : "w-fit max-w-full rounded-lg bg-surface-muted p-1"}`}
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
                ? `border-b-2 py-2 ${on ? "border-brand text-brand" : "border-transparent text-ink-muted hover:text-ink"}`
                : `rounded-md py-1.5 ${on ? "bg-card text-ink shadow-xs" : "text-ink-muted hover:text-ink"}`
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
