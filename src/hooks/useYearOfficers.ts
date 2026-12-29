import { useEffect, useState } from "react";
import { listYearOfficers } from "../lib/db/org";
import type { Officer, OrgContextValue } from "../types/org";

/** The officers of the selected year, read only while `needed`: undefined = not needed or not read yet, null = it could not be read. */
export function useYearOfficers(ctx: OrgContextValue, needed: boolean): Officer[] | null | undefined {
  const yearId = needed ? ctx.year?.id : undefined;
  const { roles } = ctx;
  const [read, setRead] = useState<{ yearId: number; officers: Officer[] | null } | null>(null);
  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    listYearOfficers(yearId, roles).then(
      (officers) => !stale && setRead({ yearId, officers }),
      () => !stale && setRead({ yearId, officers: null }),
    );
    return () => {
      stale = true;
    };
  }, [yearId, roles]);
  return read && read.yearId === yearId ? read.officers : undefined;
}
