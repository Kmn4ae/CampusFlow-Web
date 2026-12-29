import type { ComponentProps } from "react";
import { CONTROL, useControl } from "./FormField";

export default function Select({ className = "", ...rest }: ComponentProps<"select">) {
  return <select {...rest} {...useControl(rest)} className={`${CONTROL} chevron h-9 pr-8 max-md:h-10 ${className}`} />;
}
