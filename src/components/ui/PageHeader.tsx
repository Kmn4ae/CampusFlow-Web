import type { ReactNode } from "react";
import { Link } from "react-router";

/** The top of a screen. The h1 is the logo, so a screen's title is an h2. */
export default function PageHeader({
  title,
  back,
  badge,
  subtitle,
  actions,
}: {
  title: ReactNode;
  back?: { to: string; label: string };
  badge?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      {back && (
        <Link to={back.to} className="focus-ring inline-block rounded text-sm text-ink-muted hover:text-brand-strong">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-ink">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
