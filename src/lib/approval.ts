import type { Officer, OrgRole } from "../types/org";
import type { Transaction } from "../types/ledger";

const DAY = 24 * 60 * 60 * 1000;

export interface Wait {
  elapsed: string; // "2일 경과", counted in whole 24 hours like the database does
  deadline: string | null; // when the approval is overdue (ISO); null = this step has no deadline
  late: boolean;
}

/** How long a submitted row has been in its present step; null = it waits for nobody. Only the approval has a deadline
 * (private.caller_step): however long 확인 대기 lasts, nothing changes. `now` is this computer's clock, the database has its own. */
export function waitOf(tx: Pick<Transaction, "status" | "stage_entered_at">, overdueDays: number, now = Date.now()): Wait | null {
  if ((tx.status !== "confirming" && tx.status !== "approving") || !tx.stage_entered_at) return null;
  const since = Date.parse(tx.stage_entered_at);
  const days = Math.floor((now - since) / DAY);
  const approving = tx.status === "approving";
  return {
    elapsed: `${days < 1 ? "1일 미만" : `${days}일`} 경과`,
    deadline: approving ? new Date(since + overdueDays * DAY).toISOString() : null,
    late: approving && days >= overdueDays,
  };
}

/** Whether an overdue row may be audited, as the database decides it: 총무, 학회장 and 부학회장 are three people and the 학회장 did not write it. */
export function auditable(tx: Pick<Transaction, "author_id">, officers: Officer[]): boolean {
  const holder = (seat: keyof Pick<OrgRole, "can_confirm" | "can_approve" | "can_proxy_approve">) =>
    officers.find((o) => o.membership.status === "active" && o.role[seat])?.membership.user_id;
  const approver = holder("can_approve");
  const seats = [holder("can_confirm"), approver, holder("can_proxy_approve")];
  return seats.every((id) => id != null) && new Set(seats).size === 3 && approver !== tx.author_id;
}
