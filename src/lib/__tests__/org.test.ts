import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Membership, OrgRole } from "../../types/org";
import { createOrganization, listOperatorOrganizations, listYearOfficers, loadOrgData } from "../db/org";
import { supabase } from "../supabase";
import { UnansweredError } from "../unanswered";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

// Thenable query builder: every chained call returns itself, awaiting yields the table's result.
const results: Record<string, { data: unknown; error: unknown }> = {};
const calls: { table: string; select?: string; ops: [string, unknown[]][] }[] = [];
beforeEach(() => {
  for (const k of Object.keys(results)) delete results[k];
  calls.length = 0;
  rpc({ data: null, error: null });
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

function rpc(answer: { data: unknown; error: unknown; status?: number }) {
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue(answer as never);
}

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

describe("운영자", () => {
  const rows = [{ id: 7, name: "가상자치회", slug: "gasang", year: 2027, approver_title: "회장", approver_name: "가상인" }];

  it("목록을 받은 사람만 운영자다. 조직이 하나도 없어도 운영자는 운영자다", async () => {
    expect((await loadOrgData("u1")).isOperator).toBe(false); // null
    for (const data of [[], rows]) {
      rpc({ data, error: null });
      expect((await loadOrgData("u1")).isOperator).toBe(true);
    }
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith("operator_organizations");
  });

  it("확인에 실패해도(함수가 아직 없을 때 포함) 앱은 그대로 열린다", async () => {
    results.organizations = { data: [{ id: 1 }], error: null };
    rpc({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    await expect(loadOrgData("u1")).resolves.toMatchObject({ organizations: [{ id: 1 }], isOperator: false });
    await expect(listOperatorOrganizations()).rejects.toThrow("조직 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    vi.mocked(supabase.rpc).mockReset().mockRejectedValue(new Error("offline"));
    await expect(loadOrgData("u1")).resolves.toMatchObject({ isOperator: false });
  });

  const made = {
    name: "가상자치회", slug: "gasang", year: 2027, startMonth: 3, approverTitle: "회장", deputyTitle: "부회장", confirmerTitle: "회계",
    email: "head@x.kr", fullName: "가상인",
  };

  it("조직 추가는 값을 제자리에 넘기고, 저장된 이름을 돌려준다", async () => {
    rpc({ data: { id: 7, approver_name: "이미 있던 이름" }, error: null, status: 200 });
    await expect(createOrganization(made)).resolves.toBe("이미 있던 이름");
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith("create_organization", {
      p_name: "가상자치회", p_slug: "gasang", p_year: 2027, p_start_month: 3, p_approver_title: "회장", p_deputy_title: "부회장",
      p_confirmer_title: "회계", p_email: "head@x.kr", p_full_name: "가상인",
    });
  });

  it("거절은 DB 문구 그대로, 답이 오지 않은 것은 따로 알린다", async () => {
    rpc({ data: null, error: { code: "P0001", message: "이미 쓰고 있는 영문 식별자입니다" }, status: 400 });
    await expect(createOrganization(made)).rejects.toThrow("이미 쓰고 있는 영문 식별자입니다");
    rpc({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "organizations_slug_key"' }, status: 409 });
    await expect(createOrganization(made)).rejects.toThrow("이미 쓰고 있는 영문 식별자입니다."); // two of the same at the same moment
    rpc({ data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 });
    await expect(createOrganization(made)).rejects.toBeInstanceOf(UnansweredError);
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
