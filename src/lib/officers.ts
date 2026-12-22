import type { OfficerInvite } from "../types/officers";
import type { FiscalYear, FiscalYearStatus, Officer, OrgRole } from "../types/org";
import { nextYearOf, seatHolders } from "./closing";

/** The address an invitee gets. */
export const inviteUrl = (origin: string, token: string): string => `${origin}/invite/${token}`;

/** Where a Google sign-in comes back to: the invite address it was started from, else "" (the start page). */
export const inviteReturnPath = (pathname: string): string => (/^\/invite\/[0-9a-f]{64}$/.test(pathname) ? pathname : "");

/** Who makes and cancels a year's invites, as private.invite_manager decides it: the 학회장 seat (부학회장 when empty) of
 * an open year; of the year before when the year is pending, or open with both seats empty. */
export function inviteManager(status: FiscalYearStatus, own: Officer[], prior: Officer[]): string | null {
  if (status === "closed") return null;
  const seat = (officers: Officer[]) => seatHolders(officers).approve?.membership.user_id ?? null;
  return (status === "open" ? seat(own) : null) ?? seat(prior);
}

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
