import { beforeEach, describe, expect, it, vi } from "vitest";
import { approveBudget, getBudgetExecution, listBudgetLines, listBudgets, upsertBudgetDraft } from "../db/budget";
import { clearDbCache } from "../db/cache";
import { LEDGER_CHANGED } from "../db/ledger";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

let tables: Record<string, { data: unknown; error: unknown; count?: number }>;
let reads: string[];
beforeEach(() => {
  clearDbCache();
  tables = {};
  reads = [];
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue({ data: 7, error: null } as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    reads.push(table);
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null, count: 0 }).then(res, rej),
    };
    for (const m of ["select", "eq", "in", "order", "range"]) q[m] = () => q;
    return q;
  }) as never);
});

describe("예산 쓰기", () => {
  it("초안 저장: 인자 이름이 DB 계약과 같고 줄은 그대로 넘긴다", async () => {
    const lines = [{ category_id: 1, planned_amount_krw: 100 }, { category_id: 2, event_id: 3, planned_amount_krw: 5, rationale: "근거" }];
    await expect(upsertBudgetDraft(2, "본예산", "", lines)).resolves.toBe(7);
    expect(supabase.rpc).toHaveBeenCalledWith("upsert_budget_draft", { p_year: 2, p_title: "본예산", p_note: "", p_lines: lines });
  });
  it("승인: 읽은 updated_at 문자열을 그대로 넘긴다(마이크로초 보존)", async () => {
    const stamp = "2026-12-21T03:04:05.123456+00:00";
    await approveBudget(9, stamp);
    expect(supabase.rpc).toHaveBeenCalledWith("approve_budget", { p_budget_id: 9, p_expected_updated_at: stamp });
  });
  it("성공하면 캐시를 비우고 변경 알림을 보낸다, 실패하면 DB 문구 그대로", async () => {
    await getBudgetExecution(2);
    await getBudgetExecution(2);
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledTimes(1); // cached
    const changed = vi.fn();
    window.addEventListener(LEDGER_CHANGED, changed);
    await approveBudget(9, "t");
    window.removeEventListener(LEDGER_CHANGED, changed);
    expect(changed).toHaveBeenCalledOnce();
    await getBudgetExecution(2);
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledTimes(3); // approve + re-read
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "다른 사람이 초안을 고쳤습니다" } } as never);
    await expect(approveBudget(9, "t")).rejects.toThrow("다른 사람이 초안을 고쳤습니다");
  });
});

describe("예산 읽기", () => {
  it("집행 현황: 승인본이 없으면 null, 읽을 수 없으면 던진다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    await expect(getBudgetExecution(2)).resolves.toBeNull();
    expect(supabase.rpc).toHaveBeenCalledWith("get_budget_execution", { p_year: 2 });
    clearDbCache();
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "이 연도의 예산을 볼 수 없습니다" } } as never);
    await expect(getBudgetExecution(2)).rejects.toThrow("예산 정보를 불러오지 못했습니다");
  });
  it("버전 목록은 이름을 붙여 캐시하고, 줄은 예산마다 따로 캐시한다", async () => {
    tables.budgets = { data: [{ id: 1, created_by: "u1", updated_by: "u1", approved_by: null }], error: null };
    tables.profiles = { data: [{ user_id: "u1", full_name: "김총무" }], error: null };
    const list = await listBudgets(2);
    expect(list.names.get("u1")).toBe("김총무");
    await listBudgets(2);
    expect(reads.filter((t) => t === "budgets")).toHaveLength(1);
    await listBudgetLines(1);
    await listBudgetLines(1);
    await listBudgetLines(2);
    expect(reads.filter((t) => t === "budget_lines")).toHaveLength(2);
  });
  it("읽기 실패는 한국어 오류", async () => {
    tables.budgets = { data: null, error: { message: "x" } };
    await expect(listBudgets(2)).rejects.toThrow("예산 정보를 불러오지 못했습니다");
  });
});
