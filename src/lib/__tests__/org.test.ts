import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Membership, OrgRole } from "../../types/org";
import { listYearOfficers, loadOrgData } from "../db/org";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn() } }));

// Thenable query builder: every chained call returns itself, awaiting yields the table's result.
const results: Record<string, { data: unknown; error: unknown }> = {};
const calls: { table: string; select?: string; ops: [string, unknown[]][] }[] = [];
beforeEach(() => {
  for (const k of Object.keys(results)) delete results[k];
  calls.length = 0;
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const call: (typeof calls)[number] = { table, ops: [] };
    calls.push(call);
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(results[table] ?? { data: [], error: null }).then(res, rej),
    };
    for (const op of ["select", "order", "eq", "in"]) {
      q[op] = (...args: unknown[]) => {
        if (op === "select") call.select = args[0] as string;
        call.ops.push([op, args]);
        return q;
      };
    }
    return q;
  }) as never);
});

const role = (id: number, sort_order: number) => ({ id, org_id: 1, name: `r${id}`, sort_order }) as OrgRole;
const mem = (id: number, user_id: string, role_id: number, status: "active" | "revoked", revoked_at: string | null = null) =>
  ({ id, user_id, role_id, status, revoked_at, fiscal_year_id: 5 }) as Membership;

describe("loadOrgData", () => {
  it("queries four tables with select * and the documented order/filter", async () => {
    results.organizations = { data: [{ id: 1 }], error: null };
    const d = await loadOrgData("u1");
    expect(d.organizations).toEqual([{ id: 1 }]);
    expect(calls.map((c) => c.table).sort()).toEqual(["fiscal_years", "memberships", "org_roles", "organizations"]);
    expect(calls.every((c) => c.select === "*")).toBe(true);
    expect(calls.find((c) => c.table === "org_roles")!.ops).toContainEqual(["order", ["sort_order", { ascending: true }]]);
    expect(calls.find((c) => c.table === "fiscal_years")!.ops).toContainEqual(["order", ["year", { ascending: false }]]);
    expect(calls.find((c) => c.table === "memberships")!.ops).toContainEqual(["eq", ["user_id", "u1"]]);
  });

  it("throws a Korean error", async () => {
    results.fiscal_years = { data: null, error: { message: "x" } };
    await expect(loadOrgData("u1")).rejects.toThrow("조직 정보를 불러오지 못했습니다");
  });
});

describe("listYearOfficers", () => {
  const roles = [role(1, 1), role(2, 2)];

  it("merges profiles from a separate query, sorts active first then revoked newest first", async () => {
    results.memberships = {
      data: [
        mem(1, "a", 1, "revoked", "2026-01-01"),
        mem(2, "b", 2, "active"),
        mem(3, "c", 1, "active"),
        mem(4, "a", 2, "revoked", "2026-03-01"),
        mem(5, "d", 99, "active"), // unknown role -> dropped
      ],
      error: null,
    };
    results.profiles = { data: [{ user_id: "a", full_name: "에이" }, { user_id: "b", full_name: "비" }], error: null };
    const out = await listYearOfficers(5, roles);
    expect(out.map((o) => [o.membership.id, o.fullName])).toEqual([[3, null], [2, "비"], [4, "에이"], [1, "에이"]]);
    const mc = calls.find((c) => c.table === "memberships")!;
    expect(mc.select).toBe("*"); // no embedded join (PGRST200)
    expect(mc.ops).toContainEqual(["eq", ["fiscal_year_id", 5]]);
    const pc = calls.find((c) => c.table === "profiles")!;
    expect(pc.ops).toContainEqual(["in", ["user_id", ["a", "b", "c", "d"]]]);
  });

  it("skips the profiles query when there are no memberships", async () => {
    await expect(listYearOfficers(5, roles)).resolves.toEqual([]);
    expect(calls.some((c) => c.table === "profiles")).toBe(false);
  });
});
