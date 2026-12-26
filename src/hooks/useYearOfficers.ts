import { useEffect, useState } from "react";
import { listYearOfficers } from "../lib/db/org";
import type { Officer, OrgContextValue } from "../types/org";

/** The officers of the selected year, read only while `needed`; null = not needed, not read yet, or unreadable. */
export function useYearOfficers(ctx: OrgContextValue, needed: boolean): Officer[] | null {
  const yearId = needed ? ctx.year?.id : undefined;
  const { roles } = ctx;
  const [read, setRead] = useState<{ yearId: number; officers: Officer[] } | null>(null);
  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    listYearOfficers(yearId, roles).then(
      (officers) => !stale && setRead({ yearId, officers }),
      () => !stale && setRead(null),
    );
    return () => {
      stale = true;
    };
  }, [yearId, roles]);
  return read && read.yearId === yearId ? read.officers : null;
}
