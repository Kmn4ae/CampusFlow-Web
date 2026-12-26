import { useEffect, useState } from "react";
import { seatHolders } from "../lib/closing";
import { listBudgetLines, listBudgets } from "../lib/db/budget";
import { listYearOfficers } from "../lib/db/org";
import type { OrgContextValue } from "../types/org";

/** Whether the year's budget draft waits for my approval: I hold the approving seat (학회장, 부학회장 when it is empty) and the
 * draft has lines, as the database asks. A budget has no "submitted" state, so a draft still being written counts too. false
 * also when unknown. Not said here: a close request in flight freezes the approval as well (useFrozenYear). */
export function useBudgetToApprove(ctx: OrgContextValue, refresh: unknown = 0): boolean {
  const { userId, roles } = ctx;
  const yearId = !ctx.readOnlyReason && ctx.myRoles.some((r) => r.can_approve || r.can_proxy_approve) ? ctx.year?.id : undefined;
  const [waits, setWaits] = useState<number | null>(null); // the year it waits in, so another year never shows it
  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    (async () => {
      const draft = (await listBudgets(yearId)).budgets.find((b) => b.status === "draft");
      if (!draft || (await listBudgetLines(draft.id)).length === 0) return false;
      return seatHolders(await listYearOfficers(yearId, roles)).approve?.membership.user_id === userId;
    })().then(
      (yes) => !stale && setWaits(yes ? yearId : null),
      () => !stale && setWaits(null),
    );
    return () => {
      stale = true;
    };
  }, [yearId, userId, roles, refresh]);
  return waits != null && waits === yearId;
}
