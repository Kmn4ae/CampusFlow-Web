import { useEffect, useState } from "react";
import { countEvidenceNeeded } from "../lib/db/bank";
import type { OrgContextValue } from "../types/org";

/** 증빙 필요: the selected year's withdrawals no ledger transaction is paired with yet. null = unknown (no roster
 * access, still loading, or the count failed: callers show nothing rather than a wrong number). `refresh` re-counts
 * when it changes (a bank import or pairing happened). */
export function useEvidenceNeeded(ctx: OrgContextValue, refresh: unknown = 0): number | null {
  const orgId = ctx.organization?.id;
  const startsOn = ctx.year?.starts_on;
  const endsOn = ctx.year?.ends_on;
  const roster = ctx.canReadRoster;
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => setCount(null), [orgId, startsOn, endsOn, roster]); // another scope: never show the old number
  useEffect(() => {
    if (orgId == null || !startsOn || !endsOn || !roster) return;
    let stale = false;
    countEvidenceNeeded(orgId, startsOn, endsOn).then(
      (n) => !stale && setCount(n),
      () => !stale && setCount(null),
    );
    return () => {
      stale = true;
    };
  }, [orgId, startsOn, endsOn, roster, refresh]);
  return count;
}
