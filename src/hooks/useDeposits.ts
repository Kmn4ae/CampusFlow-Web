import { useEffect, useState } from "react";
import { matchDeposits, type DepositMatch } from "../lib/bankMatch";
import { listBankRows } from "../lib/db/bank";
import { listTransactions, loadFeeData } from "../lib/db/ledger";
import type { OrgContextValue } from "../types/org";

/** The year's unpaired deposits sorted into 확실 and 확인 필요 (see lib/bankMatch). null = unknown: no roster access,
 * a year that can no longer be written, still loading, or a load failed. `refresh` reloads when it changes.
 * shortcut: loads rows, transactions and roster on its own for every screen that shows a count (and waits 250ms so a
 * burst of writes reloads once), share one load through the context if this gets slow. */
export function useDeposits(ctx: OrgContextValue, refresh: unknown = 0): DepositMatch[] | null {
  const orgId = ctx.organization?.id;
  const year = ctx.year;
  const roster = ctx.canReadRoster;
  const writable = !ctx.readOnlyReason;
  const [matches, setMatches] = useState<DepositMatch[] | null>(null);
  useEffect(() => setMatches(null), [orgId, year?.id, roster, writable]); // another scope: never show the old list
  useEffect(() => {
    if (orgId == null || !year || !roster || !writable) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const [rows, txs, data] = await Promise.all([listBankRows(orgId, year.starts_on, year.ends_on), listTransactions(year.id), loadFeeData(orgId)]);
        if (!stale) setMatches(matchDeposits(rows, txs, data, year));
      } catch {
        if (!stale) setMatches(null);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [orgId, year?.id, year?.starts_on, year?.ends_on, roster, writable, refresh]);
  return matches;
}

/** 입금 확인 필요: deposits the screen cannot settle by itself. null = unknown. */
export function useDepositReview(ctx: OrgContextValue, refresh: unknown = 0): number | null {
  const matches = useDeposits(ctx, refresh);
  return matches ? matches.filter((m) => m.kind === "review").length : null;
}
