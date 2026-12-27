import type { ReactNode } from "react";
import BrandMark from "./BrandMark";
import Card from "./Card";

/** A screen outside the app's shell (login, an invite, no organization yet): one card, with the mark and the title over a line
 * like the head of a form. `foot`: a note on what to do when this is not the right place. */
export default function EntryCard({ title, subtitle, foot, children }: { title: string; subtitle?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <Card padded={false} className="w-full max-w-sm break-words break-keep">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4 sm:px-6">
          <BrandMark className="h-10 w-10 text-xl" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-ink">{title}</h1>
            {subtitle && <p className="text-sm text-ink-muted">{subtitle}</p>}
          </div>
        </div>
        <div className="space-y-4 p-5 sm:px-6">{children}</div>
        {foot && <p className="rounded-b-lg border-t border-surface-muted bg-surface px-5 py-3 text-xs text-ink-muted sm:px-6">{foot}</p>}
      </Card>
    </main>
  );
}
