import { useEffect, useState } from "react";
import { listClosings } from "../lib/db/closing";
import type { FiscalYearClosing } from "../types/closing";
import type { OrgContextValue } from "../types/org";

/** The close request in flight for the selected open year (its writes are frozen), else null. null also when unknown
 * (loading, no access, a failed read): the DB refuses the writes either way, this only explains why. `refresh` re-reads. */
export function useFrozenYear(ctx: OrgContextValue, refresh: unknown = 0): FiscalYearClosing | null {
  const yearId = ctx.year?.id;
  const open = ctx.year?.status === "open";
  // Kept with the year it was read for, so another year never shows it, not even for the render before an effect runs
  const [frozen, setFrozen] = useState<{ yearId: number; closing: FiscalYearClosing } | null>(null);
  useEffect(() => {
    if (yearId == null || !open) return setFrozen(null);
    let stale = false;
    Promise.resolve(listClosings(yearId)).then(
      (r) => {
        const closing = r?.closings.find((c) => c.status === "requested");
        if (!stale) setFrozen(closing ? { yearId, closing } : null);
      },
      () => !stale && setFrozen(null),
    );
    return () => {
      stale = true;
    };
  }, [yearId, open, refresh]);
  return open && frozen && frozen.yearId === yearId ? frozen.closing : null;
}
