import { vi } from "vitest";
import type { FiscalYear, Officer, OrgContextValue, OrgRole, Organization } from "../types/org";

export const org: Organization = { id: 1, slug: "cs", name: "컴퓨터학과", fiscal_start_month: 3, created_at: "", overdue_days: 3 };
export const role = (id: number, name: string, over: Partial<OrgRole> = {}): OrgRole => ({
  id, org_id: 1, name, sort_order: id, can_confirm: false, can_approve: false, can_proxy_approve: false, created_at: "", ...over,
});
export const year = (id: number, y: number, over: Partial<FiscalYear> = {}): FiscalYear => ({
  id, org_id: 1, year: y, cabinet_name: "", starts_on: `${y}-03-01`, ends_on: `${y + 1}-02-28`,
  status: "open", closed_at: null, created_at: "", ...over,
});
export const officer = (id: number, r: OrgRole, fullName: string | null, over: Partial<Officer["membership"]> = {}): Officer => ({
  membership: {
    id, org_id: 1, fiscal_year_id: 1, role_id: r.id, user_id: `u${id}`, status: "active",
    appointed_via: "operator", revoked_at: null, revoked_reason: "", created_at: "", ...over,
  },
  role: r,
  fullName,
});

/** An organization with titles of its own: whatever a screen says of a seat has to use these. */
export const OWN_TITLES = [role(1, "회계", { can_confirm: true }), role(2, "회장", { can_approve: true }), role(3, "부회장", { can_proxy_approve: true })];

const treasurer = role(1, "총무", { can_confirm: true });
export const makeCtx = (over: Partial<OrgContextValue> = {}): OrgContextValue => ({
  userId: "u1", loading: false, error: null, organizations: [org], organization: org,
  years: [year(2, 2026, { cabinet_name: "도약" }), year(1, 2025)], year: year(2, 2026, { cabinet_name: "도약" }),
  roles: [treasurer, role(2, "학회장", { can_approve: true })], myRoles: [treasurer], readOnlyReason: null, canReadRoster: true, isOperator: false,
  selectOrganization: vi.fn(), selectYear: vi.fn(), reload: vi.fn(),
  ...over,
});
