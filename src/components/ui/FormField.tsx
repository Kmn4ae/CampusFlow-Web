import { createContext, useContext, useId, type ReactNode } from "react";

const Field = createContext<{ id: string; describedBy?: string; invalid: boolean; required: boolean } | null>(null);

interface ControlProps {
  id?: string;
  name?: string;
  required?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
}

/** What Input, Select and Textarea take from the FormField around them. Without one they still get an id and a name. */
export function useControl(props: ControlProps) {
  const field = useContext(Field);
  const auto = useId();
  const id = field?.id ?? props.id ?? auto; // the label points at the field's id, so inside a field it wins
  return {
    id,
    name: props.name ?? id,
    required: props.required ?? field?.required,
    "aria-describedby": [props["aria-describedby"], field?.describedBy].filter(Boolean).join(" ") || undefined,
    "aria-invalid": props["aria-invalid"] ?? (field?.invalid || undefined),
  };
}

/** The look shared by the three controls. 16px text on a phone, or iOS zooms into the field. */
export const CONTROL =
  "focus-ring block w-full rounded-md border border-line-strong bg-white px-3 text-base text-ink placeholder:text-ink-subtle disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-muted disabled:text-ink-muted aria-invalid:border-danger sm:text-sm";

const LAYOUT = {
  top: "space-y-1.5",
  side: "max-sm:space-y-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1",
  hidden: "space-y-1.5",
};

/** A label, exactly one control, and its help and error, tied together by id. The `*` and the texts stay outside the label
 * so the control's name is the label alone. Give the id here, not to the control. In a toolbar the label may stand beside
 * the control (from sm; give that a width), or stay out of sight when the control says it itself (종류 전체). */
export default function FormField({
  label,
  id: givenId,
  labelAt = "top",
  required = false,
  help,
  error,
  className = "",
  children,
}: {
  label: ReactNode;
  labelAt?: keyof typeof LAYOUT;
  id?: string;
  required?: boolean;
  help?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const auto = useId();
  const id = givenId ?? auto;
  const describedBy = [error && `${id}-error`, help && `${id}-help`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`${LAYOUT[labelAt]} ${className}`}>
      <div className={labelAt === "hidden" ? "sr-only" : "flex shrink-0 gap-0.5 text-sm font-medium text-ink-muted"}>
        <label htmlFor={id}>{label}</label>
        {required && <span aria-hidden className="text-danger">*</span>}
      </div>
      <Field value={{ id, describedBy, invalid: !!error, required }}>{children}</Field>
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-danger">{error}</p>}
      {help && <p id={`${id}-help`} className="text-xs text-ink-muted">{help}</p>}
    </div>
  );
}
