import type { Officer, OrgRole } from "../types/org";
import type { AuditLogEntry, Signoff, Transaction } from "../types/ledger";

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

/** One of the two boxes after 작성 in the 결재란 of a voucher, with the signatures that stand in it. */
export interface SignBox {
  state: "signed" | "audited" | "waiting" | "rejected" | "skipped" | "none" | "unrecorded";
  by: Signoff[]; // in a signed or rejected 승인 box: that signature, then the 감사 확인 given before it
  final?: boolean; // a confirmation was the last signature: nobody was left to approve
}

/** What the 확인 and 승인 boxes say, from the signatures of the latest submission (those of an earlier, rejected one stay on record).
 * As private.first_status and private.flow_step go: a step whose only holder is the author is skipped, a confirmation can be the
 * last signature, also at the 승인 step, and two auditors can stand in for the approver. Every signature stands in the box of the
 * step it was given at; the history tells which one that was. */
export function signBoxes(
  tx: Pick<Transaction, "status" | "submitted_at">,
  signoffs: Signoff[],
  history: Pick<AuditLogEntry, "old_row" | "new_row">[],
): Record<"confirm" | "approve", SignBox> {
  const since = tx.submitted_at ? Date.parse(tx.submitted_at) : 0;
  const round = signoffs.filter((s) => Date.parse(s.created_at) >= since);
  const given = (step: Signoff["step"]) => round.filter((s) => s.step === step);
  const box = (state: SignBox["state"], ...by: Signoff[]): SignBox => ({ state, by });
  // An edit is logged with the same status before and after: it did not move the row
  const moves = history.map((h) => ({ from: h.old_row?.status, to: h.new_row?.status })).filter((m) => m.from !== m.to);
  const sent = moves.filter((m) => m.from !== "confirming" && (m.to === "confirming" || m.to === "approving")).at(-1);
  const straight = sent?.to === "approving"; // past 확인, to the approver
  const [first, late] = straight ? [undefined, ...given("confirm")] : given("confirm");
  const confirmed = first ? box("signed", first) : box("skipped");
  const audits = given("audit");

  const refusal = given("reject").at(-1);
  if (refusal) {
    return moves.filter((m) => m.to === "rejected").at(-1)?.from === "confirming"
      ? { confirm: box("rejected", refusal), approve: box("none") }
      : { confirm: confirmed, approve: box("rejected", refusal, ...audits) };
  }
  switch (tx.status) {
    case "confirming":
      return { confirm: box("waiting"), approve: box("none") };
    case "approving":
      return { confirm: confirmed, approve: box("waiting", ...audits) };
    case "approved":
    case "replaced":
    case "voided": {
      const last = round.at(-1);
      if (!last) return { confirm: box("unrecorded"), approve: box("unrecorded") };
      if (last.step === "approve") return { confirm: confirmed, approve: box("signed", last, ...audits) };
      if (last.step === "audit") return { confirm: confirmed, approve: box("audited", ...audits) };
      return { confirm: confirmed, approve: { ...(late ? box("signed", late, ...audits) : box("skipped")), final: true } };
    }
    default: // a draft, or cancelled: only what was given by then
      return { confirm: first || straight ? confirmed : box("none"), approve: audits.length > 0 ? box("audited", ...audits) : box("none") };
  }
}

/** The title someone signed a box under, by the seats held at that moment: "부학회장 대행" when they stood in for the box's own seat,
 * which was empty. Someone who only signed as another officer (its holder is the author) stood in for nobody. */
export function signedAs(officers: Officer[], s: Signoff, seat: "can_confirm" | "can_approve"): string | null {
  // 자동 이월: whoever opens a year signs as the officer of the year before, whose seat is not among these. Its reason says enough
  if (s.step === "approve" && s.reason) return null;
  const at = Date.parse(s.created_at);
  const seated = officers.filter(({ membership: m }) => Date.parse(m.created_at) <= at && !(m.revoked_at && Date.parse(m.revoked_at) <= at));
  const held = seated.filter((o) => o.membership.user_id === s.user_id);
  const role = (held.find((o) => o.role[seat]) ?? held.find((o) => o.role.can_proxy_approve) ?? held[0])?.role;
  if (!role) return "직책 확인 불가";
  return role.can_proxy_approve && !seated.some((o) => o.role[seat]) ? `${role.name} 대행` : role.name;
}
