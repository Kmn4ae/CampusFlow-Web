// 1:1 with CampusFlow-Engine supabase/migrations/20261211_org_year_membership.sql (+ overdue_days from 20261212). snake_case = DB columns.
// bigint ids arrive as JSON numbers (safe: identity values stay far below 2^53).

export interface Organization {
  id: number;
  slug: string;
  name: string;
  fiscal_start_month: number; // 1..12
  created_at: string;
  overdue_days: number; // 1..14, days before the 총무·부학회장 may audit a pending approval (20261212)
}

/** What an operator is told of every organization (public.operator_organizations, 20261236). */
export interface OperatorOrganization {
  id: number;
  name: string;
  slug: string;
  year: number | null; // the open year, else the latest; null: put in by hand without one
  approver_title: string | null;
  approver_name: string | null; // null = the seat is empty
}

/** What an operator fills in for a new organization (public.create_organization, 20261236). */
export interface NewOrganization {
  name: string;
  slug: string;
  year: number;
  startMonth: number; // 1..12
  approverTitle: string;
  deputyTitle: string;
  confirmerTitle: string;
  email: string; // of whoever takes the approving seat
  fullName: string;
}

export interface OrgRole {
  id: number;
  org_id: number;
  name: string;
  sort_order: number;
  can_confirm: boolean; // 총무 확인
  can_approve: boolean; // 학회장 승인
  can_proxy_approve: boolean; // 부학회장 대행
  created_at: string;
}

export type FiscalYearStatus = "pending" | "open" | "closed";

export interface FiscalYear {
  id: number;
  org_id: number;
  year: number;
  cabinet_name: string; // '' when the cabinet has no name
  starts_on: string; // YYYY-MM-DD
  ends_on: string;
  status: FiscalYearStatus;
  closed_at: string | null;
  created_at: string;
}

export type MembershipStatus = "active" | "revoked";

export interface Membership {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  role_id: number;
  user_id: string;
  status: MembershipStatus;
  appointed_via: "operator" | "consent";
  revoked_at: string | null;
  revoked_reason: string;
  created_at: string;
}

export interface Profile {
  user_id: string;
  full_name: string;
  created_at: string;
}

// ---- UI contract (src/lib/db/org.ts, src/hooks/useOrgContext.ts → components/pages) ----

/** Why the selected year is read-only; null = writable. Labels: READ_ONLY_LABELS. */
export type ReadOnlyReason = "pending" | "closed" | "not_member";

export const READ_ONLY_LABELS: Record<ReadOnlyReason, string> = {
  pending: "인계 대기",
  closed: "마감됨",
  not_member: "이전 연도 열람",
};

/** One membership row of a year with its role and the holder's name (null when no profiles row). */
export interface Officer {
  membership: Membership;
  role: OrgRole;
  fullName: string | null;
}

export interface OrgContextValue {
  userId: string; // the signed-in user: only for "is this mine" hints, the DB decides who may act
  loading: boolean;
  error: string | null; // Korean message for the user
  organizations: Organization[]; // empty after loading = no active membership (NoOrgView)
  organization: Organization | null; // selected
  years: FiscalYear[]; // readable years of the selected org, year descending
  year: FiscalYear | null; // selected; default = open year, else the latest
  roles: OrgRole[]; // roles of the selected org, sort_order ascending
  myRoles: OrgRole[]; // my active roles in the selected year (concurrent office = several)
  readOnlyReason: ReadOnlyReason | null;
  // Officer of an open or pending year of the org (DB private.can_read_roster): the roster, payments and student
  // requests are readable. Per org, not per selected year; writing still follows readOnlyReason (open year only).
  canReadRoster: boolean;
  isOperator: boolean; // may add organizations (/organizations); says nothing about the ones on screen
  selectOrganization(id: number): void; // also resets the year to that org's default
  selectYear(id: number): void;
  reload(): void;
}
