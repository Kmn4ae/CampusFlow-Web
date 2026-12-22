import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  acknowledgeHandover,
  listHandoverAcknowledgements,
  approveFiscalYearClose,
  cancelFiscalYearClose,
  getReadiness,
  listClosings,
  openNextFiscalYear,
  prepareNextFiscalYear,
  requestFiscalYearClose,
} from "../db/closing";
import { LEDGER_CHANGED } from "../db/ledger";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } } }));

let tables: Record<string, { data: unknown; error: unknown }>;
let reads: string[];
beforeEach(() => {
  tables = {};
  reads = [];
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue({ data: 7, error: null } as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    reads.push(table);
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(res, rej),
    };
    for (const m of ["select", "eq", "in", "order"]) q[m] = () => q;
    return q;
  }) as never);
});

describe("연도 마감 RPC 래퍼", () => {
  it("요청: 인자 이름이 DB 계약과 같고 통장 잔액이 없으면 null", async () => {
    await expect(requestFiscalYearClose(2, "메모", null)).resolves.toBe(7);
    expect(supabase.rpc).toHaveBeenCalledWith("request_fiscal_year_close", { p_year: 2, p_closing_note: "메모", p_reported_bank_balance_krw: null });
    await requestFiscalYearClose(2, "", 1500);
    expect(supabase.rpc).toHaveBeenLastCalledWith("request_fiscal_year_close", { p_year: 2, p_closing_note: "", p_reported_bank_balance_krw: 1500 });
  });
  it("철회·확정·준비·개시", async () => {
    await cancelFiscalYearClose(5);
    expect(supabase.rpc).toHaveBeenLastCalledWith("cancel_fiscal_year_close", { p_closing_id: 5 });
    await approveFiscalYearClose(5);
    expect(supabase.rpc).toHaveBeenLastCalledWith("approve_fiscal_year_close", { p_closing_id: 5 });
    await expect(prepareNextFiscalYear(1)).resolves.toBe(7);
    expect(supabase.rpc).toHaveBeenLastCalledWith("prepare_next_fiscal_year", { p_org: 1 });
    await expect(openNextFiscalYear(9)).resolves.toBe(7);
    expect(supabase.rpc).toHaveBeenLastCalledWith("open_next_fiscal_year", { p_next_year_id: 9 });
  });
  it("인계 확인: 인자 이름이 DB 계약과 같고, 성공하면 확인 현황을 다시 읽는다", async () => {
    await listHandoverAcknowledgements(5);
    await expect(acknowledgeHandover(5, "메모")).resolves.toBe(7);
    expect(supabase.rpc).toHaveBeenLastCalledWith("acknowledge_handover", { p_closing_id: 5, p_note: "메모" });
    await listHandoverAcknowledgements(5);
    expect(reads.filter((t) => t === "handover_acknowledgements")).toHaveLength(2);
  });
  it("쓰기가 성공하면 읽기 캐시를 비우고 변경 알림을 보낸다", async () => {
    tables.fiscal_year_closings = { data: [], error: null };
    await listClosings(2);
    await listClosings(2);
    expect(reads.filter((t) => t === "fiscal_year_closings")).toHaveLength(1); // the second read came from the cache
    const changed = vi.fn();
    window.addEventListener(LEDGER_CHANGED, changed);
    await cancelFiscalYearClose(5);
    window.removeEventListener(LEDGER_CHANGED, changed);
    expect(changed).toHaveBeenCalledOnce();
    await listClosings(2);
    expect(reads.filter((t) => t === "fiscal_year_closings")).toHaveLength(2);
  });
  it("실패한 쓰기는 캐시를 비우지 않고 DB의 한국어 메시지를 그대로 던진다", async () => {
    await listClosings(2);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "연도 마감은 총무만 요청할 수 있습니다" } } as never);
    await expect(requestFiscalYearClose(2, "", null)).rejects.toThrow("연도 마감은 총무만 요청할 수 있습니다");
    await listClosings(2);
    expect(reads.filter((t) => t === "fiscal_year_closings")).toHaveLength(1);
  });
  it("영어 오류는 일반 안내, 새 요청 유일 제약은 한국어 안내로", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "duplicate key value violates unique constraint \"fiscal_year_closings_one_active\"" } } as never);
    await expect(approveFiscalYearClose(5)).rejects.toThrow("이미 마감을 요청했거나 마감된 연도입니다");
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "boom" } } as never);
    await expect(cancelFiscalYearClose(5)).rejects.toThrow("요청을 처리하지 못했습니다");
  });
});

describe("조회", () => {
  it("점검은 캐시하지 않고 p_year로 부른다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { blocked: false }, error: null } as never);
    await getReadiness(2);
    await getReadiness(2);
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenCalledWith("check_fiscal_year_close_readiness", { p_year: 2 });
  });
  it("점검 거절(임원 아님)은 DB 메시지를 던진다", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "이 연도 임원만 마감 준비 상태를 볼 수 있습니다" } } as never);
    await expect(getReadiness(2)).rejects.toThrow("이 연도 임원만");
  });
  it("인계 확인 현황: 마감 기록별로 캐시하고 이름을 따로 읽으며, 읽기 실패는 빈 목록이 아니라 오류", async () => {
    tables.handover_acknowledgements = { data: [{ id: 1, user_id: "u1", note: "", acknowledged_at: "" }], error: null };
    tables.profiles = { data: [{ user_id: "u1", full_name: "가" }], error: null };
    const r = await listHandoverAcknowledgements(5);
    expect(r.acks).toHaveLength(1);
    expect(r.names.get("u1")).toBe("가");
    await listHandoverAcknowledgements(5);
    expect(reads.filter((t) => t === "handover_acknowledgements")).toHaveLength(1);
    tables.handover_acknowledgements = { data: null, error: { message: "x" } };
    await expect(listHandoverAcknowledgements(6)).rejects.toThrow("인계 확인 현황을 불러오지 못했습니다");
  });
  it("마감 목록: 이름을 따로 읽고, 읽기 실패는 한국어 오류", async () => {
    tables.fiscal_year_closings = { data: [{ id: 1, requested_by: "u1", approved_by: null, cancelled_by: "u2" }], error: null };
    tables.profiles = { data: [{ user_id: "u1", full_name: "가" }, { user_id: "u2", full_name: "나" }], error: null };
    const r = await listClosings(2);
    expect(r.closings).toHaveLength(1);
    expect(r.names.get("u2")).toBe("나");
    tables.fiscal_year_closings = { data: null, error: { message: "x" } };
    await expect(listClosings(3)).rejects.toThrow("연도 마감 정보를 불러오지 못했습니다");
  });
});
