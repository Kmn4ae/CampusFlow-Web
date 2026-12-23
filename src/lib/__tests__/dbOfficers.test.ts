import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached, clearDbCache } from "../db/cache";
import {
  acceptOfficerInvite, approveMembershipRemoval, cancelMembershipRemoval, cancelOfficerInvite, createOfficerInvite, getYearInviteManager,
  listMembershipRemovals, listOfficerInvites, previewOfficerInvite, requestMembershipRemoval, resignMembership,
} from "../db/officers";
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
  it("초대 관리자: 연도로 묻고, null은 null, 연도마다 따로 캐시하며 쓰기가 비운다", async () => {
    await expect(getYearInviteManager(7)).resolves.toBeNull();
    expect(supabase.rpc).toHaveBeenCalledWith("get_year_invite_manager", { p_year: 7 });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: "u9", error: null } as never);
    await expect(getYearInviteManager(7)).resolves.toBeNull();
    await expect(getYearInviteManager(8)).resolves.toBe("u9");
    await cancelOfficerInvite(5);
    await expect(getYearInviteManager(7)).resolves.toBe("u9");
  });
  it("초대 관리자를 읽지 못하면 권한 없음(null)이 아니라 오류이고, 다시 물을 수 있다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "Could not find the function" } } as never);
    await expect(getYearInviteManager(7)).rejects.toThrow("초대 권한을 확인하지 못했습니다");
    vi.mocked(supabase.rpc).mockResolvedValue({ data: "u9", error: null } as never);
    await expect(getYearInviteManager(7)).resolves.toBe("u9");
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

describe("사직·해임 래퍼", () => {
  it("목록: 연도 기준, 최신순, 관련된 네 사람의 이름, 짧은 캐시", async () => {
    tables.membership_removals = { data: [{ id: 1, target_user_id: "u1", requested_by: "u2", approved_by: "u3", cancelled_by: null }, { id: 2, target_user_id: "u1", requested_by: "u2", approved_by: null, cancelled_by: "u4" }], error: null };
    tables.profiles = { data: [{ user_id: "u3", full_name: "박승인" }], error: null };
    const r = await listMembershipRemovals(7);
    expect(r.removals).toHaveLength(2);
    expect(r.names.get("u3")).toBe("박승인");
    expect(calls.find((c) => c.startsWith("membership_removals.select"))).not.toContain("*");
    expect(calls).toContain('membership_removals.eq:["fiscal_year_id",7]');
    expect(calls).toContain('membership_removals.order:["id",{"ascending":false}]');
    expect(calls).toContain('profiles.in:["user_id",["u1","u2","u3","u4"]]');
    const n = calls.length;
    await listMembershipRemovals(7);
    expect(calls).toHaveLength(n);
    await listMembershipRemovals(8);
    expect(calls.length).toBeGreaterThan(n);
  });
  it("목록 읽기 실패는 빈 목록이 아니라 한국어 오류", async () => {
    tables.membership_removals = { data: null, error: { message: "x" } };
    await expect(listMembershipRemovals(1)).rejects.toThrow("해임 요청을 불러오지 못했습니다");
  });
  it("네 RPC의 이름과 인자. 성공하면 캐시를 비운다", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    for (const [call, name, args] of [
      [() => resignMembership(3, "사유"), "resign_membership", { p_membership_id: 3, p_reason: "사유" }],
      [() => requestMembershipRemoval(4, "사유"), "request_membership_removal", { p_membership_id: 4, p_reason: "사유" }],
      [() => cancelMembershipRemoval(5), "cancel_membership_removal", { p_removal_id: 5 }],
      [() => approveMembershipRemoval(6), "approve_membership_removal", { p_removal_id: 6 }],
    ] as const) {
      await cached("k", load);
      load.mockClear();
      await call();
      expect(supabase.rpc).toHaveBeenLastCalledWith(name, args);
      await cached("k", load);
      expect(load, name).toHaveBeenCalledTimes(1);
    }
  });
  it("거부되면 DB 문구 그대로", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "마지막 남은 임원은 사직할 수 없습니다. 다른 임원이 먼저 들어와야 합니다" } } as never);
    await expect(resignMembership(1, "x")).rejects.toThrow("마지막 남은 임원은 사직할 수 없습니다. 다른 임원이 먼저 들어와야 합니다");
  });
});
