import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { notify } from "../components/Toast";
import { clearDbCache } from "../lib/db/cache";
import { loadOrgData, type OrgData } from "../lib/db/org";
import type { FiscalYear, Membership, OrgContextValue, ReadOnlyReason } from "../types/org";

export function defaultYear(years: FiscalYear[]): FiscalYear | null {
  return years.find((y) => y.status === "open") ?? years.reduce<FiscalYear | null>((a, y) => (!a || y.year > a.year ? y : a), null);
}

export function readOnlyReason(year: FiscalYear, myMemberships: Membership[]): ReadOnlyReason | null {
  if (year.status === "pending") return "pending";
  if (year.status === "closed") return "closed";
  const member = myMemberships.some((m) => m.fiscal_year_id === year.id && m.status === "active");
  return member ? null : "not_member";
}

const EMPTY: OrgData = { organizations: [], roles: [], years: [], myMemberships: [], isOperator: false };

// The chosen organization and year survive a reload; one key per account so nobody inherits another's choice.
// An id that no longer exists is simply not found below, and the default takes over.
const selKey = (userId: string) => `campusflow:sel:${userId}`;
type Selection = { orgId: number | null; yearId: number | null };
function readSelection(userId: string): Selection {
  try {
    const v = JSON.parse(localStorage.getItem(selKey(userId)) ?? "null") as Partial<Selection> | null;
    const id = (n: unknown) => (typeof n === "number" && Number.isInteger(n) ? n : null);
    return { orgId: id(v?.orgId), yearId: id(v?.yearId) };
  } catch {
    return { orgId: null, yearId: null }; // storage blocked or the value is damaged
  }
}
export function writeSelection(userId: string, sel: Selection) {
  try {
    localStorage.setItem(selKey(userId), JSON.stringify(sel));
  } catch {
    // shortcut: a blocked storage only loses the memory of the choice, not the choice itself
  }
}

export function useOrgContext(userId: string): OrgContextValue {
  const [data, setData] = useState<OrgData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved] = useState(() => readSelection(userId));
  const [orgId, setOrgId] = useState<number | null>(saved.orgId);
  const [yearId, setYearId] = useState<number | null>(saved.yearId);
  const [tick, setTick] = useState(0);
  // The spinner (App unmounts Layout and every screen in it) only until this user's first load;
  // reload() for the same user swaps the data under the screen that is already showing.
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    let active = true; // a late response after unmount / userId change must not overwrite state
    if (loadedFor.current !== userId) setLoading(true);
    loadOrgData(userId).then(
      (d) => {
        if (!active) return;
        loadedFor.current = userId;
        setData(d);
        setError(null);
        setLoading(false);
      },
      (e: unknown) => {
        if (!active) return;
        setLoading(false);
        // A failed reload keeps the screen (and what was typed in it). Without an organization there is no Layout,
        // so no Toast either: that case keeps the error screen.
        if (loadedFor.current === userId && data.organizations.length > 0) {
          notify("최신 정보를 불러오지 못했습니다. 이전 내용이 보일 수 있으니 새로고침해 주세요.");
          return;
        }
        setError(e instanceof Error ? e.message : "조직 정보를 불러오지 못했습니다.");
      },
    );
    return () => {
      active = false;
    };
  }, [userId, tick]);

  const organization = data.organizations.find((o) => o.id === orgId) ?? data.organizations[0] ?? null;
  const orgKey = organization?.id;
  // Stable references: pages refetch when these change (e.g. OfficersPage depends on roles)
  const years = useMemo(() => data.years.filter((y) => y.org_id === orgKey), [data.years, orgKey]);
  const year = years.find((y) => y.id === yearId) ?? defaultYear(years);
  const roles = useMemo(() => data.roles.filter((r) => r.org_id === orgKey), [data.roles, orgKey]);
  const myRoleIds = new Set(
    data.myMemberships.filter((m) => m.fiscal_year_id === year?.id && m.status === "active").map((m) => m.role_id),
  );

  const canReadRoster = data.myMemberships.some(
    (m) => m.status === "active" && years.some((y) => y.id === m.fiscal_year_id && (y.status === "open" || y.status === "pending")),
  );

  const selectOrganization = useCallback(
    (id: number) => {
      setOrgId(id);
      setYearId(null);
      writeSelection(userId, { orgId: id, yearId: null });
    },
    [userId],
  );
  // The year is saved with the organization it was chosen in (the one on screen)
  const selectYear = useCallback(
    (id: number) => {
      setYearId(id);
      writeSelection(userId, { orgId: orgKey ?? null, yearId: id });
    },
    [userId, orgKey],
  );
  const reload = useCallback(() => {
    clearDbCache(); // the reload is asked for because something changed: read it again, not from the short-lived cache
    setTick((t) => t + 1);
  }, []);

  return {
    userId,
    loading,
    error,
    organizations: data.organizations,
    organization,
    years,
    year,
    roles,
    myRoles: roles.filter((r) => myRoleIds.has(r.id)),
    readOnlyReason: year ? readOnlyReason(year, data.myMemberships) : null,
    canReadRoster,
    isOperator: data.isOperator,
    selectOrganization,
    selectYear,
    reload,
  };
}
