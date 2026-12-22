import type { ComponentProps } from "react";
import { CONTROL, useControl } from "./FormField";

export default function Select({ className = "", ...rest }: ComponentProps<"select">) {
  return <select {...rest} {...useControl(rest)} className={`${CONTROL} h-10 ${className}`} />;
}
