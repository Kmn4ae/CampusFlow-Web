import type { ReactNode } from "react";
import { CheckCircle2, CircleAlert, Info, TriangleAlert } from "lucide-react";

export type AlertTone = "info" | "warning" | "danger" | "success";

const TONE = {
  info: { box: "border-indigo-200 bg-brand-soft text-brand-strong", Icon: Info },
  warning: { box: "border-amber-300 bg-warning-soft text-warning", Icon: TriangleAlert },
  danger: { box: "border-red-200 bg-danger-soft text-danger", Icon: CircleAlert },
  success: { box: "border-emerald-200 bg-success-soft text-success", Icon: CheckCircle2 },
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
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
