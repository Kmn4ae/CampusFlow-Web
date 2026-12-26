import { useEffect, useState } from "react";
import { listMyRejected } from "../lib/db/ledger";
import type { OrgContextValue } from "../types/org";

/** 반려된 내 거래: my rows of the selected year that were sent back and wait for me, and the address that shows them (the row
 * itself, or the ledger with just these). 0 also when unknown, and in a year I cannot write: nothing can be corrected there.
 * `refresh` re-counts when it changes. */
export function useMyRejected(ctx: OrgContextValue, refresh: unknown = 0): { count: number; to: string } {
  const yearId = ctx.readOnlyReason ? undefined : ctx.year?.id;
  const { userId } = ctx;
  // Kept with the year it was read for, so another year never shows it
  const [read, setRead] = useState<{ yearId: number; ids: number[] } | null>(null);
  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    listMyRejected(yearId, userId).then(
      (ids) => !stale && setRead({ yearId, ids }),
      () => !stale && setRead(null),
    );
    return () => {
      stale = true;
    };
  }, [yearId, userId, refresh]);
  const ids = read && read.yearId === yearId ? read.ids : [];
  return { count: ids.length, to: ids.length === 1 ? `/ledger/${ids[0]}` : "/ledger?status=rejected&mine=1" };
}
