import type { ComponentProps } from "react";
import { CONTROL, useControl } from "./FormField";

/** A text-like input (text, email, password, number, date). Checkboxes and radios stay native. */
export default function Input({ className = "", ...rest }: ComponentProps<"input">) {
  return <input {...rest} {...useControl(rest)} className={`${CONTROL} h-9 max-md:h-10 ${className}`} />;
}
