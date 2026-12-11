import { supabase } from "../supabase";
import type { FiscalYear, Membership, Officer, OrgRole, Organization, Profile } from "../../types/org";

export interface OrgData {
  organizations: Organization[];
  roles: OrgRole[];
  years: FiscalYear[];
  myMemberships: Membership[];
}

// RLS already limits every table to what the caller may read, so there are no extra filters.
export async function loadOrgData(userId: string): Promise<OrgData> {
  const [orgs, roles, years, mine] = await Promise.all([
    supabase.from("organizations").select("*"),
    supabase.from("org_roles").select("*").order("sort_order", { ascending: true }),
    supabase.from("fiscal_years").select("*").order("year", { ascending: false }),
    supabase.from("memberships").select("*").eq("user_id", userId),
  ]);
  if (orgs.error || roles.error || years.error || mine.error) {
    throw new Error("조직 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
  return {
    organizations: orgs.data as Organization[],
    roles: roles.data as OrgRole[],
    years: years.data as FiscalYear[],
    myMemberships: mine.data as Membership[],
  };
}

export async function listYearOfficers(yearId: number, roles: OrgRole[]): Promise<Officer[]> {
  const ms = await supabase.from("memberships").select("*").eq("fiscal_year_id", yearId);
  if (ms.error) throw new Error("임원 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
  const rows = ms.data as Membership[];
  const names = new Map<string, string>();
  if (rows.length > 0) {
    // memberships has no direct FK to profiles, so an embedded join fails (PGRST200); query separately.
    const ids = [...new Set(rows.map((m) => m.user_id))];
    const ps = await supabase.from("profiles").select("*").in("user_id", ids);
    if (ps.error) throw new Error("임원 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    for (const p of ps.data as Profile[]) names.set(p.user_id, p.full_name);
  }
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const officers: Officer[] = [];
  for (const membership of rows) {
    const role = roleById.get(membership.role_id);
    if (role) officers.push({ membership, role, fullName: names.get(membership.user_id) ?? null });
  }
  const revokedAt = (o: Officer) => o.membership.revoked_at ?? "";
  return officers.sort((a, b) => {
    const aa = a.membership.status === "active";
    if (aa !== (b.membership.status === "active")) return aa ? -1 : 1;
    return aa ? a.role.sort_order - b.role.sort_order : revokedAt(b).localeCompare(revokedAt(a));
  });
}
