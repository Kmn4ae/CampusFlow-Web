import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrgData } from "../../lib/db/org";
import type { FiscalYear, Membership, OrgRole } from "../../types/org";
import { defaultYear, readOnlyReason, useOrgContext } from "../useOrgContext";

vi.mock("../../lib/db/org", () => ({ loadOrgData: vi.fn() }));

const fy = (id: number, year: number, status: FiscalYear["status"], org_id = 1) => ({ id, org_id, year, status }) as FiscalYear;
const mem = (id: number, fiscal_year_id: number, role_id: number, status: Membership["status"] = "active") =>
  ({ id, fiscal_year_id, role_id, status }) as Membership;
const role = (id: number, sort_order: number, org_id = 1) => ({ id, org_id, sort_order }) as OrgRole;

describe("defaultYear", () => {
  it("prefers the open year, else the latest, else null", () => {
    expect(defaultYear([fy(1, 2026, "closed"), fy(2, 2025, "open")])?.id).toBe(2);
    expect(defaultYear([fy(1, 2024, "closed"), fy(2, 2026, "pending")])?.id).toBe(2);
    expect(defaultYear([])).toBeNull();
  });
});

describe("readOnlyReason", () => {
  it("maps pending/closed/not_member/null", () => {
    expect(readOnlyReason(fy(1, 2026, "pending"), [mem(1, 1, 1)])).toBe("pending");
    expect(readOnlyReason(fy(1, 2026, "closed"), [mem(1, 1, 1)])).toBe("closed");
    expect(readOnlyReason(fy(1, 2026, "open"), [mem(1, 1, 1, "revoked"), mem(2, 2, 1)])).toBe("not_member");
    expect(readOnlyReason(fy(1, 2026, "open"), [mem(1, 1, 1)])).toBeNull();
  });
});

describe("useOrgContext", () => {
  const data = {
    organizations: [
      { id: 1, name: "A" },
      { id: 2, name: "B" },
    ],
    roles: [role(1, 1), role(2, 2), role(3, 1, 2)],
    years: [fy(10, 2026, "open"), fy(11, 2025, "closed"), fy(20, 2026, "open", 2)],
    myMemberships: [mem(1, 10, 2), mem(2, 10, 1), mem(3, 11, 1)],
  };
  beforeEach(() => vi.mocked(loadOrgData).mockReset());

  it("selects defaults, has two myRoles for concurrent office, and switches org/year", async () => {
    vi.mocked(loadOrgData).mockResolvedValue(data as never);
    const { result } = renderHook(() => useOrgContext("u1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.userId).toBe("u1");
    expect(result.current.organization?.id).toBe(1);
    expect(result.current.year?.id).toBe(10);
    expect(result.current.myRoles.map((r) => r.id)).toEqual([1, 2]);
    expect(result.current.readOnlyReason).toBeNull();
    act(() => result.current.selectYear(11));
    expect(result.current.readOnlyReason).toBe("closed");
    act(() => result.current.selectOrganization(2));
    expect(result.current.year?.id).toBe(20);
    expect(result.current.roles.map((r) => r.id)).toEqual([3]);
  });

  it("운영자인지는 읽은 그대로이고, 읽기 전에는 아니다", async () => {
    vi.mocked(loadOrgData).mockResolvedValue({ ...data, isOperator: true } as never);
    const { result } = renderHook(() => useOrgContext("u1"));
    expect(result.current.isOperator).toBe(false);
    await waitFor(() => expect(result.current.isOperator).toBe(true));
  });

  describe("remembered choice", () => {
    const key = (u: string) => `campusflow:sel:${u}`;
    const open = async (u = "u1") => {
      vi.mocked(loadOrgData).mockResolvedValue(data as never);
      const r = renderHook(() => useOrgContext(u));
      await waitFor(() => expect(r.result.current.loading).toBe(false));
      return r;
    };

    it("saves the choice and restores it after a reload", async () => {
      const first = await open();
      act(() => first.result.current.selectOrganization(2));
      expect(JSON.parse(localStorage.getItem(key("u1"))!)).toEqual({ orgId: 2, yearId: null });
      act(() => first.result.current.selectYear(20));
      expect(JSON.parse(localStorage.getItem(key("u1"))!)).toEqual({ orgId: 2, yearId: 20 });
      first.unmount();
      const second = await open();
      expect(second.result.current.organization?.id).toBe(2);
      expect(second.result.current.year?.id).toBe(20);
    });

    it("keeps a chosen closed year (the read-only badge follows it)", async () => {
      const first = await open();
      act(() => first.result.current.selectYear(11));
      first.unmount();
      const second = await open();
      expect(second.result.current.year?.id).toBe(11);
      expect(second.result.current.readOnlyReason).toBe("closed");
    });

    it("falls back to the defaults when the saved ids are gone or belong to another organization", async () => {
      localStorage.setItem(key("u1"), JSON.stringify({ orgId: 99, yearId: 98 }));
      const gone = await open();
      expect(gone.result.current.organization?.id).toBe(1);
      expect(gone.result.current.year?.id).toBe(10);
      gone.unmount();
      localStorage.setItem(key("u1"), JSON.stringify({ orgId: 1, yearId: 20 })); // year 20 is organization 2's
      const mixed = await open();
      expect(mixed.result.current.year?.id).toBe(10);
    });

    it("does not carry one account's choice to another, and ignores damaged or blocked storage", async () => {
      localStorage.setItem(key("u1"), JSON.stringify({ orgId: 2, yearId: 20 }));
      const other = await open("u2");
      expect(other.result.current.organization?.id).toBe(1);
      other.unmount();
      localStorage.setItem(key("u1"), "{not json");
      expect((await open("u1")).result.current.organization?.id).toBe(1);
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      const blocked = await open();
      act(() => blocked.result.current.selectOrganization(2));
      expect(blocked.result.current.organization?.id).toBe(2); // still works for this visit
      vi.restoreAllMocks();
    });
  });

  it("canReadRoster: an active member of an open or pending year of the org, whichever year is selected", async () => {
    const roster = async (years: FiscalYear[], myMemberships: Membership[]) => {
      vi.mocked(loadOrgData).mockResolvedValue({ ...data, years, myMemberships } as never);
      const { result } = renderHook(() => useOrgContext("u1"));
      await waitFor(() => expect(result.current.loading).toBe(false));
      return result;
    };
    const open = await roster([fy(10, 2026, "open"), fy(11, 2025, "closed")], [mem(1, 10, 1)]);
    expect(open.current.canReadRoster).toBe(true);
    act(() => open.current.selectYear(11)); // browsing a closed year: still readable, writes follow readOnlyReason
    expect(open.current.canReadRoster).toBe(true);
    expect(open.current.readOnlyReason).toBe("closed");
    expect((await roster([fy(12, 2027, "pending"), fy(10, 2026, "open")], [mem(1, 12, 1)])).current.canReadRoster).toBe(true);
    expect((await roster([fy(10, 2026, "open"), fy(11, 2025, "closed")], [mem(1, 11, 1)])).current.canReadRoster).toBe(false);
    expect((await roster([fy(10, 2026, "open")], [mem(1, 10, 1, "revoked")])).current.canReadRoster).toBe(false);
    // An open year of another organization does not count for this one
    expect((await roster([fy(11, 2025, "closed"), fy(20, 2026, "open", 2)], [mem(1, 11, 1), mem(2, 20, 3)])).current.canReadRoster)
      .toBe(false);
  });

  it("keeps roles/years references across re-renders (pages refetch on change)", async () => {
    vi.mocked(loadOrgData).mockResolvedValue(data as never);
    const { result, rerender } = renderHook(() => useOrgContext("u1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const { roles, years } = result.current;
    rerender();
    expect(result.current.roles).toBe(roles);
    expect(result.current.years).toBe(years);
  });

  it("returns empty organizations as-is and reports load errors", async () => {
    vi.mocked(loadOrgData).mockResolvedValueOnce({ organizations: [], roles: [], years: [], myMemberships: [], isOperator: false });
    const { result } = renderHook(() => useOrgContext("u1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.organizations).toEqual([]);
    expect(result.current.organization).toBeNull();
    vi.mocked(loadOrgData).mockRejectedValueOnce(new Error("실패"));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBe("실패"));
  });

  it("reload keeps loading false (screens stay mounted) and swaps in the new data", async () => {
    vi.mocked(loadOrgData).mockResolvedValueOnce(data as never);
    const { result } = renderHook(() => useOrgContext("u1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let resolve!: (v: never) => void;
    vi.mocked(loadOrgData).mockReturnValueOnce(new Promise((r) => (resolve = r)));
    act(() => result.current.reload());
    expect(result.current.loading).toBe(false);
    await act(async () => resolve({ ...data, organizations: [{ ...data.organizations[0], name: "새 이름" }] } as never));
    expect(result.current.organization?.name).toBe("새 이름");
    expect(result.current.loading).toBe(false);
  });

  it("a new user's failed first load is an error, not a failed reload of the previous user", async () => {
    vi.mocked(loadOrgData).mockResolvedValueOnce(data as never);
    const { result, rerender } = renderHook(({ id }) => useOrgContext(id), { initialProps: { id: "a" } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.mocked(loadOrgData).mockRejectedValueOnce(new Error("실패"));
    rerender({ id: "b" });
    await waitFor(() => expect(result.current.error).toBe("실패"));
  });

  it("shows loading again when the user changes", async () => {
    vi.mocked(loadOrgData).mockResolvedValueOnce(data as never);
    const { result, rerender } = renderHook(({ id }) => useOrgContext(id), { initialProps: { id: "a" } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.mocked(loadOrgData).mockReturnValueOnce(new Promise(() => {}));
    rerender({ id: "b" });
    expect(result.current.loading).toBe(true);
  });

  it("ignores a stale response after userId changes", async () => {
    let resolveOld!: (v: never) => void;
    vi.mocked(loadOrgData)
      .mockReturnValueOnce(new Promise((r) => (resolveOld = r)))
      .mockResolvedValueOnce({ ...data, organizations: [{ id: 2, name: "B" }] } as never);
    const { result, rerender } = renderHook(({ id }) => useOrgContext(id), { initialProps: { id: "old" } });
    rerender({ id: "new" });
    await waitFor(() => expect(result.current.organization?.id).toBe(2));
    await act(async () => resolveOld(data as never));
    expect(result.current.organization?.id).toBe(2);
  });
});
