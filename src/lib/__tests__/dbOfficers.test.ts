import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached, clearDbCache } from "../db/cache";
import { acceptOfficerInvite, cancelOfficerInvite, createOfficerInvite, listOfficerInvites, previewOfficerInvite } from "../db/officers";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

let tables: Record<string, { data: unknown; error: unknown }>;
let calls: string[];
beforeEach(() => {
  clearDbCache();
  tables = {};
  calls = [];
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue({ data: null, error: null } as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(res, rej),
    };
    for (const m of ["select", "eq", "in", "order"])
      q[m] = (...args: unknown[]) => {
        calls.push(`${table}.${m}:${JSON.stringify(args)}`);
        return q;
      };
    return q;
  }) as never);
});

describe("임원 초대 래퍼", () => {
  it("목록: 조직 기준, 최신순, token_hash는 고르지 않고 이름은 따로 읽는다", async () => {
    tables.officer_invites = { data: [{ id: 1, created_by: "u1", accepted_by: "u2", cancelled_by: null }], error: null };
    tables.profiles = { data: [{ user_id: "u1", full_name: "김학회" }, { user_id: "u2", full_name: "이총무" }], error: null };
    const r = await listOfficerInvites(7);
    expect(r.invites).toHaveLength(1);
    expect(r.names.get("u2")).toBe("이총무");
    const select = calls.find((c) => c.startsWith("officer_invites.select"))!;
    expect(select).not.toContain("token_hash");
    expect(select).not.toContain("*");
    expect(select).toContain("target_email");
    expect(calls).toContain('officer_invites.eq:["org_id",7]');
    expect(calls).toContain('officer_invites.order:["id",{"ascending":false}]');
    expect(calls).toContain('profiles.in:["user_id",["u1","u2"]]');
  });
  it("목록 읽기 실패는 한국어 오류", async () => {
    tables.officer_invites = { data: null, error: { message: "x" } };
    await expect(listOfficerInvites(1)).rejects.toThrow("초대 목록을 불러오지 못했습니다");
  });
  it("만들기·취소의 RPC 이름과 인자", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 1, token: "t" }, error: null } as never);
    await expect(createOfficerInvite(3, 2, "a@x.kr")).resolves.toMatchObject({ token: "t" });
    expect(supabase.rpc).toHaveBeenLastCalledWith("create_officer_invite", { p_year: 3, p_role_id: 2, p_target_email: "a@x.kr" });
    await cancelOfficerInvite(5);
    expect(supabase.rpc).toHaveBeenLastCalledWith("cancel_officer_invite", { p_invite_id: 5 });
  });
  it("수락: 인자를 넘기고 읽기 캐시를 비운다", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    await cached("org:1", load);
    await acceptOfficerInvite("tok", "홍길동");
    expect(supabase.rpc).toHaveBeenCalledWith("accept_officer_invite", { p_token: "tok", p_full_name: "홍길동" });
    await cached("org:1", load);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("수락 실패는 DB 문구를 그대로", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "이미 채워진 역할입니다" } } as never);
    await expect(acceptOfficerInvite("tok", null)).rejects.toThrow("이미 채워진 역할입니다");
  });
  it("미리보기: null은 null, 값은 그대로, 오류는 던진다", async () => {
    await expect(previewOfficerInvite("tok")).resolves.toBeNull();
    expect(supabase.rpc).toHaveBeenCalledWith("preview_officer_invite", { p_token: "tok" });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { org_name: "컴" }, error: null } as never);
    await expect(previewOfficerInvite("tok")).resolves.toEqual({ org_name: "컴" });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "network" } } as never);
    await expect(previewOfficerInvite("tok")).rejects.toThrow("초대 정보를 불러오지 못했습니다");
  });
});
