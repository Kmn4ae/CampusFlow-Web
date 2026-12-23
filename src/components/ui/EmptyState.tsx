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
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Icon className="h-8 w-8 text-ink-subtle" aria-hidden />
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="max-w-sm text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
