import type { ComponentProps } from "react";
import { CONTROL, useControl } from "./FormField";

export default function Textarea({ className = "", rows = 3, ...rest }: ComponentProps<"textarea">) {
  return <textarea {...rest} {...useControl(rest)} rows={rows} className={`${CONTROL} py-2 ${className}`} />;
}
