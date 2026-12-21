import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicSettlement, listSnapshots, publishSnapshot, revokeSnapshot } from "../db/publicSettlement";
import { LEDGER_CHANGED } from "../db/ledger";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

let tables: Record<string, { data: unknown; error: unknown }>;
let selects: string[];
beforeEach(() => {
  tables = {};
  selects = [];
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue({ data: null, error: null } as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(res, rej),
    };
    for (const m of ["eq", "in", "order"]) q[m] = () => q;
    q.select = (cols: string) => {
      selects.push(`${table}:${cols}`);
      return q;
    };
    return q;
  }) as never);
});

describe("공개 결산 래퍼", () => {
  it("발행: 인자 이름이 DB 계약과 같고, 기한이 없으면 null, 쓰기 이벤트가 난다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: "i", share_slug: "s", published_at: "t", expires_at: null }, error: null } as never);
    const changed = vi.fn();
    window.addEventListener(LEDGER_CHANGED, changed);
    await expect(publishSnapshot({ yearId: 2, from: "2026-03-01", to: "2026-12-31", title: "제목", expiresAt: null })).resolves.toMatchObject({ share_slug: "s" });
    expect(supabase.rpc).toHaveBeenCalledWith("publish_settlement_snapshot", {
      p_fiscal_year_id: 2, p_starts_on: "2026-03-01", p_ends_on: "2026-12-31", p_title: "제목", p_expires_at: null,
    });
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener(LEDGER_CHANGED, changed);
  });
  it("폐기: p_snapshot_id", async () => {
    await revokeSnapshot("uuid-1");
    expect(supabase.rpc).toHaveBeenCalledWith("revoke_settlement_snapshot", { p_snapshot_id: "uuid-1" });
  });
  it("발행 실패는 DB의 한국어 문구를 그대로 던진다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "결산 공개는 총무·학회장·부학회장만 할 수 있습니다" } } as never);
    await expect(publishSnapshot({ yearId: 2, from: "a", to: "b", title: "t", expiresAt: null })).rejects.toThrow("결산 공개는 총무·학회장·부학회장만");
  });
  it("목록: 본문 json 두 열은 고르지 않고, 이름은 따로 읽는다", async () => {
    tables.public_settlement_snapshots = { data: [{ id: "i", published_by: "u1", revoked_by: null }], error: null };
    tables.profiles = { data: [{ user_id: "u1", full_name: "김총무", created_at: "" }], error: null };
    const r = await listSnapshots(2);
    expect(r.names.get("u1")).toBe("김총무");
    const cols = selects.find((s) => s.startsWith("public_settlement_snapshots:"))!;
    expect(cols).not.toContain("summary_json");
    expect(cols).not.toContain("masked_ledger_json");
    expect(cols).toContain("share_slug");
  });
  it("목록 읽기 실패는 한국어 오류", async () => {
    tables.public_settlement_snapshots = { data: null, error: { message: "x" } };
    await expect(listSnapshots(99)).rejects.toThrow("불러오지 못했습니다");
  });
  it("공개 조회: 캐시 없이 매번 묻고, NULL은 null, 오류는 던진다", async () => {
    await expect(getPublicSettlement("abc")).resolves.toBeNull();
    await getPublicSettlement("abc");
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenCalledWith("get_public_settlement", { p_share_slug: "abc" });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "network" } } as never);
    await expect(getPublicSettlement("abc")).rejects.toThrow();
  });
});
