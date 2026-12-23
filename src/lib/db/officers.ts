import type { AcceptedInvite, CreatedInvite, InvitePreview, MembershipRemoval, OfficerInvite } from "../../types/officers";
import { supabase } from "../supabase";
import { cached } from "./cache";
import { loadNames, write } from "./ledger";

const LOAD_FAILED = "초대 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
// Every column but token_hash: nothing on the screen needs it
const COLUMNS =
  "id, org_id, fiscal_year_id, role_id, target_email, status, expires_at, created_by, created_at, accepted_by, accepted_at, cancelled_by, cancelled_at";

export interface InviteList {
  invites: OfficerInvite[]; // newest first, every year of the organization the caller may see (RLS)
  names: Map<string, string>; // user_id → name (who made, accepted, cancelled)
}

/** The invites of an organization, by organization and not by year: the next year's id is only known from its invites. */
export function listOfficerInvites(orgId: number): Promise<InviteList> {
  return cached(`officer_invites:${orgId}`, async () => {
    const r = await supabase.from("officer_invites").select(COLUMNS).eq("org_id", orgId).order("id", { ascending: false });
    if (r.error) throw new Error(LOAD_FAILED);
    const invites = r.data as unknown as OfficerInvite[];
    const names = await loadNames(invites.flatMap((i) => [i.created_by, i.accepted_by, i.cancelled_by]));
    return { invites, names };
  });
}

/** The user id of whoever manages the year's invites, as the database decides it. For the next year, whose officers and removals
 * cannot be read from this one. null = nobody, or a year the caller has no part in. */
export function getYearInviteManager(yearId: number): Promise<string | null> {
  return cached(`invite_manager:${yearId}`, async () => {
    const { data, error } = await supabase.rpc("get_year_invite_manager", { p_year: yearId });
    if (error) throw new Error("초대 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    return (data as string | null) ?? null;
  });
}

/** The year's invite manager only (lib/officers.ts inviteManager). The token in the answer is never shown again. */
export function createOfficerInvite(yearId: number, roleId: number, email: string): Promise<CreatedInvite> {
  return write<CreatedInvite>("create_officer_invite", { p_year: yearId, p_role_id: roleId, p_target_email: email });
}

/** The invite manager, or whoever made it. Works during a close request too. */
export async function cancelOfficerInvite(id: number): Promise<void> {
  await write<void>("cancel_officer_invite", { p_invite_id: id });
}

/** null = no usable invite for this account (the database does not say why). A failure to ask is an error, not a null. */
export async function previewOfficerInvite(token: string): Promise<InvitePreview | null> {
  const { data, error } = await supabase.rpc("preview_officer_invite", { p_token: token });
  if (error) throw new Error("초대 정보를 불러오지 못했습니다.");
  return (data as InvitePreview | null) ?? null;
}

/** Joins the year in the invited role. fullName is used only when the account has no name yet. Like every write it clears
 * the read cache, so the organization shows up at once. */
export function acceptOfficerInvite(token: string, fullName: string | null): Promise<AcceptedInvite> {
  return write<AcceptedInvite>("accept_officer_invite", { p_token: token, p_full_name: fullName });
}

const REMOVAL_COLUMNS =
  "id, org_id, fiscal_year_id, target_membership_id, target_user_id, reason, status, requested_by, requested_at, approved_by, approved_at, cancelled_by, cancelled_at";

export interface RemovalList {
  removals: MembershipRemoval[]; // newest first
  names: Map<string, string>; // user_id → name (target, who asked, approved, withdrew)
}

export function listMembershipRemovals(yearId: number): Promise<RemovalList> {
  return cached(`membership_removals:${yearId}`, async () => {
    const r = await supabase.from("membership_removals").select(REMOVAL_COLUMNS).eq("fiscal_year_id", yearId).order("id", { ascending: false });
    if (r.error) throw new Error("해임 요청을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    const removals = r.data as unknown as MembershipRemoval[];
    const names = await loadNames(removals.flatMap((x) => [x.target_user_id, x.requested_by, x.approved_by, x.cancelled_by]));
    return { removals, names };
  });
}

/** Gives up one of the caller's own seats. */
export async function resignMembership(membershipId: number, reason: string): Promise<void> {
  await write<void>("resign_membership", { p_membership_id: membershipId, p_reason: reason });
}

/** Answers the id of the request. Nothing changes until another officer approves it. */
export function requestMembershipRemoval(membershipId: number, reason: string): Promise<number> {
  return write<number>("request_membership_removal", { p_membership_id: membershipId, p_reason: reason });
}

/** Works during a close request and in a closed year too: it changes nobody's seat. */
export async function cancelMembershipRemoval(removalId: number): Promise<void> {
  await write<void>("cancel_membership_removal", { p_removal_id: removalId });
}

export async function approveMembershipRemoval(removalId: number): Promise<void> {
  await write<void>("approve_membership_removal", { p_removal_id: removalId });
}
