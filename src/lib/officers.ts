import type { MembershipRemoval, OfficerInvite } from "../types/officers";
import type { FiscalYear, FiscalYearStatus, Officer, OrgRole } from "../types/org";
import { nextYearOf, seatHolders } from "./closing";

/** The address an invitee gets. */
export const inviteUrl = (origin: string, token: string): string => `${origin}/invite/${token}`;

/** Where a Google sign-in comes back to: the invite address it was started from, else "" (the start page). */
export const inviteReturnPath = (pathname: string): string => (/^\/invite\/[0-9a-f]{64}$/.test(pathname) ? pathname : "");

/** Who makes and cancels a year's invites, as private.invite_manager decides it: the 학회장 seat (부학회장 when empty) of
 * an open year; of the year before when the year is pending, or open with both seats empty. The year before stands in
 * without whoever was removed from this year (`removed`, user ids), or they could invite themselves back. */
export function inviteManager(status: FiscalYearStatus, own: Officer[], prior: Officer[], removed: ReadonlySet<string>): string | null {
  if (status === "closed") return null;
  const holder = status === "open" ? seatHolders(own).approve?.membership.user_id : undefined;
  if (holder) return holder;
  // One holder per seat, then the filter: a second 학회장-type role does not step in for a removed one in the DB either
  const active = prior.filter((o) => o.membership.status === "active");
  const seats = [active.find((o) => o.role.can_approve), active.find((o) => o.role.can_proxy_approve)];
  return seats.find((o) => o && !removed.has(o.membership.user_id))?.membership.user_id ?? null;
}

/** User ids removed from the year. Someone who resigned is not one of them. */
export const removedUsers = (removals: MembershipRemoval[]): Set<string> =>
  new Set(removals.filter((r) => r.status === "approved").map((r) => r.target_user_id));

/** What a link is worth now. "void": whoever made it no longer manages the year, so accepting is refused until it is
 * cancelled and made again. The browser clock only labels the list; the database decides when the link is used. */
export type InviteState = "waiting" | "void" | "expired" | "accepted" | "cancelled";
export function inviteState(
  i: Pick<OfficerInvite, "status" | "expires_at" | "created_by">,
  managerId: string | null,
  now: number = Date.now(),
): InviteState {
  if (i.status !== "pending") return i.status;
  if (Date.parse(i.expires_at) <= now) return "expired";
  return i.created_by === managerId ? "waiting" : "void";
}

/** Roles that can be invited: nobody holds them and no unexpired link is out (the database keeps one per role). */
export function invitableRoles(roles: OrgRole[], heldRoleIds: Set<number>, invites: OfficerInvite[], now: number = Date.now()): OrgRole[] {
  const out = new Set(invites.filter((i) => i.status === "pending" && Date.parse(i.expires_at) > now).map((i) => i.role_id));
  return roles.filter((r) => !heldRoleIds.has(r.id) && !out.has(r.id));
}

/** The id of the year after the selected one (the caller's latest), or null when nothing on the screen knows it. The current
 * officers cannot read that year, only its invites: the one unreadable year among the organization's invites is that year. */
export function nextInviteYearId(invites: OfficerInvite[], years: FiscalYear[], year: FiscalYear): number | null {
  const unreadable = invites.find((i) => !years.some((y) => y.id === i.fiscal_year_id));
  return nextYearOf(years, year)?.id ?? unreadable?.fiscal_year_id ?? null;
}

// ---- Resigning and removing (20261229). The database decides; these only choose what the screen offers.
// They compare people (user_id), never seats: someone holding two seats is still one person.

const isActive = (o: Officer) => o.membership.status === "active";
const isOfficer = (officers: Officer[], userId: string) => officers.some((o) => isActive(o) && o.membership.user_id === userId);

/** Resigning, asking for a removal and approving one. Withdrawing a request is not bound by this. */
export const canChangeOfficers = (status: FiscalYearStatus, frozen: boolean): boolean => status !== "closed" && !frozen;

export const canResign = (seat: Officer, userId: string): boolean => isActive(seat) && seat.membership.user_id === userId;

export const MIN_OFFICERS_FOR_REMOVAL = 3; // who asks, who approves, who is removed
export const officerCount = (officers: Officer[]): number => new Set(officers.filter(isActive).map((o) => o.membership.user_id)).size;

export const openRemoval = (removals: MembershipRemoval[], membershipId: number): MembershipRemoval | undefined =>
  removals.find((r) => r.status === "requested" && r.target_membership_id === membershipId);

export function canRequestRemoval(seat: Officer, userId: string, officers: Officer[], removals: MembershipRemoval[]): boolean {
  return (
    isActive(seat) &&
    seat.membership.user_id !== userId &&
    isOfficer(officers, userId) &&
    officerCount(officers) >= MIN_OFFICERS_FOR_REMOVAL &&
    !openRemoval(removals, seat.membership.id)
  );
}

/** Why nobody can approve an open request, or null when somebody can. */
export function approvalBlock(r: MembershipRemoval, officers: Officer[]): string | null {
  if (!isOfficer(officers, r.requested_by)) return "요청한 사람이 물러나 승인할 수 없습니다. 이 요청을 철회하고 다시 요청해 주세요.";
  if (!officers.some((o) => isActive(o) && o.membership.id === r.target_membership_id))
    return "대상자가 이미 그 자리에서 물러나 승인할 수 없습니다. 이 요청을 철회해 주세요.";
  const third = officers.some((o) => isActive(o) && o.membership.user_id !== r.target_user_id && o.membership.user_id !== r.requested_by);
  return third ? null : "승인할 수 있는 다른 임원이 없습니다.";
}

export function canApproveRemoval(r: MembershipRemoval, userId: string, officers: Officer[]): boolean {
  return (
    r.status === "requested" &&
    isOfficer(officers, userId) &&
    userId !== r.target_user_id &&
    userId !== r.requested_by &&
    approvalBlock(r, officers) === null
  );
}

/** The requester; once they are out of office, any officer but the target. */
export function canWithdrawRemoval(r: MembershipRemoval, userId: string, officers: Officer[]): boolean {
  return (
    r.status === "requested" &&
    isOfficer(officers, userId) &&
    userId !== r.target_user_id &&
    (userId === r.requested_by || !isOfficer(officers, r.requested_by))
  );
}

export const MAX_OFFICER_REASON = 500;
/** Characters as the database counts them (char_length): an emoji is one. */
export const reasonLength = (reason: string): number => [...reason.trim()].length;
export const isValidReason = (reason: string): boolean => reasonLength(reason) >= 1 && reasonLength(reason) <= MAX_OFFICER_REASON;
