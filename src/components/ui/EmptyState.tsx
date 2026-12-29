import type { ReactNode } from "react";
import { Inbox, type LucideIcon } from "lucide-react";

/** An empty list says so, and what to do next when there is something to do. */
export default function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
      <Icon className="mb-0.5 h-6 w-6 text-ink-subtle" strokeWidth={1.5} aria-hidden />
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="max-w-sm text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
