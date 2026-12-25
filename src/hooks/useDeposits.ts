import { useEffect, useState } from "react";
import { matchDeposits, type DepositMatch } from "../lib/bankMatch";
import { listBankRows } from "../lib/db/bank";
import { listTransactions, loadFeeData } from "../lib/db/ledger";
import type { FeeData } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

/** The matches and the roster, payments and refunds they were worked out from: both are replaced together. */
export interface Deposits {
  matches: DepositMatch[];
  data: FeeData;
}

/** The year's unpaired deposits sorted into 확실 and 확인 필요 (see lib/bankMatch). null = unknown: no roster access,
 * a year that can no longer be written, still loading, or a load failed. `refresh` reloads when it changes.
 * shortcut: loads rows, transactions and roster on its own for every screen that shows a count (and waits 250ms so a
 * burst of writes reloads once), share one load through the context if this gets slow. */
export function useDeposits(ctx: OrgContextValue, refresh: unknown = 0): Deposits | null {
  const orgId = ctx.organization?.id;
  const year = ctx.year;
  const roster = ctx.canReadRoster;
  const writable = !ctx.readOnlyReason;
  const [deposits, setDeposits] = useState<Deposits | null>(null);
  useEffect(() => setDeposits(null), [orgId, year?.id, roster, writable]); // another scope: never show the old list
  useEffect(() => {
    if (orgId == null || !year || !roster || !writable) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const [rows, txs, data] = await Promise.all([listBankRows(orgId, year.starts_on, year.ends_on), listTransactions(year.id), loadFeeData(orgId)]);
        if (!stale) setDeposits({ matches: matchDeposits(rows, txs, data, year), data });
      } catch {
        if (!stale) setDeposits(null);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [orgId, year?.id, year?.starts_on, year?.ends_on, roster, writable, refresh]);
  return deposits;
}

/** 입금 확인 필요: deposits the screen cannot settle by itself. null = unknown. */
export function useDepositReview(ctx: OrgContextValue, refresh: unknown = 0): number | null {
  const deposits = useDeposits(ctx, refresh);
  return deposits ? deposits.matches.filter((m) => m.kind === "review").length : null;
}
