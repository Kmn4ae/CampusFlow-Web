import type { AcceptedInvite, CreatedInvite, InvitePreview, OfficerInvite } from "../../types/officers";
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
