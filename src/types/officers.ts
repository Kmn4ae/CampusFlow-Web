// 1:1 with CampusFlow-Engine supabase/migrations/20261227_officer_invites.sql and 20261229_membership_governance.sql
// (snake_case = DB columns).

export type InviteStatus = "pending" | "accepted" | "cancelled";

/** public.officer_invites without token_hash: one row per link ever made. */
export interface OfficerInvite {
  id: number;
  org_id: number;
  fiscal_year_id: number; // may be a year the caller cannot read: the next one, handled from the year before
  role_id: number;
  target_email: string; // lower case
  status: InviteStatus; // an expired link stays 'pending' until the role is invited again
  expires_at: string;
  created_by: string;
  created_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
}

/** create_officer_invite: the only time the token leaves the database. */
export interface CreatedInvite {
  id: number;
  token: string; // 64 hex characters
  expires_at: string;
  target_email: string;
}

/** preview_officer_invite. It answers NULL when the link is no good for this account, without saying why. */
export interface InvitePreview {
  org_name: string;
  year: number;
  role_name: string;
  expires_at: string;
  has_profile: boolean; // false: the account has no name yet, accept needs one
  full_name: string | null;
}

/** accept_officer_invite */
export interface AcceptedInvite {
  membership_id: number;
  org_id: number;
  fiscal_year_id: number;
  role_id: number;
}

export type MembershipRemovalStatus = "requested" | "approved" | "cancelled";

/** public.membership_removals: one officer asks to remove another from a seat, a third approves. */
export interface MembershipRemoval {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  target_membership_id: number; // the seat; someone holding two keeps the other
  target_user_id: string;
  reason: string;
  status: MembershipRemovalStatus;
  requested_by: string;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  cancelled_by: string | null; // on an automatic cancellation, whoever caused it
  cancelled_at: string | null;
}
