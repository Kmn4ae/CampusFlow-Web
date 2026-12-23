import type { ReactNode } from "react";
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from "lucide-react";

export type AlertTone = "info" | "warning" | "danger" | "success";

const TONE = {
  info: { box: "border-brand/20 bg-brand-soft text-brand-strong", Icon: Info },
  warning: { box: "border-warning/20 bg-warning-soft text-warning", Icon: TriangleAlert },
  danger: { box: "border-danger/20 bg-danger-soft text-danger", Icon: CircleAlert },
  success: { box: "border-success/20 bg-success-soft text-success", Icon: CheckCircle2 },
};

/** A banner. `role`: "alert" for an error that just happened, "status" for a state that may change, none for a standing note. */
export default function Alert({
  tone = "info",
  role,
  action,
  className = "",
  children,
}: {
  tone?: AlertTone;
  role?: "alert" | "status";
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const { box, Icon } = TONE[tone];
  return (
    <div role={role} className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${box} ${className}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {/* The action stands beside words that leave it room, and under them on a phone */}
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-auto break-words break-keep">{children}</div>
        {action}
      </div>
    </div>
  );
}
