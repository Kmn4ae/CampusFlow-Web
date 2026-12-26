import { beforeEach, describe, expect, it, vi } from "vitest";
import { newestBankRow } from "../db/bank";
import {
  LEDGER_CHANGED,
  attachEvidence,
  clearDuplicate,
  uploadEvidence,
  evidenceUrls,
  reorderCategories,
  ledgerErrorMessage,
  listRequests,
  requestActions,
  requestChange,
  signRequest,
  listLedgerEntries,
  loadFeeData,
  listMyRejected,
  loadTransactionDetail,
  loadWarningCounts,
  rejectTransaction,
  saveDraft,
  signTransaction,
  importRoster,
  requestStudentNames,
  listFeeEntries,
  listRefundEntries,
  setPaymentLinks,
  updateStudent,
} from "../db/ledger";
import { addEventParticipants, listEventLinks, loadEventData, removeEventParticipant, setEventPayments } from "../db/events";
import { addTransactionEvidence, getRefundLink, listLinkHistory, listTransactionEvidences, removeTransactionEvidence, setRefundLink } from "../db/refunds";
import { cached } from "../db/cache";
import { UnansweredError } from "../unanswered";
import { supabase } from "../supabase";

const storageBucket = { upload: vi.fn(), createSignedUrl: vi.fn(), createSignedUrls: vi.fn() };
vi.mock("../supabase", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { getSession: vi.fn() },
    storage: { from: vi.fn(() => storageBucket) },
  },
}));

// Thenable query builder; a result is looked up as "table:firstEqColumn", then "table".
type Result = { data: unknown; error: unknown; status?: number; all?: unknown[] }; // all: served page by page through range()
const results: Record<string, Result> = {};
const calls: { table: string; ops: [string, unknown[]][] }[] = [];
const rpcResults: Record<string, Result> = {};
beforeEach(() => {
  for (const k of Object.keys(results)) delete results[k];
  for (const k of Object.keys(rpcResults)) delete rpcResults[k];
  calls.length = 0;
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const call: (typeof calls)[number] = { table, ops: [] };
    calls.push(call);
    const result = () => {
      const eq = call.ops.find(([op]) => op === "eq");
      const r = results[`${table}:${eq?.[1][0]}`] ?? results[table] ?? { data: [], error: null };
      const range = call.ops.find(([op]) => op === "range")?.[1] as [number, number] | undefined;
      if (!r.all || !range) return r;
      return { data: r.all.slice(range[0], range[1] + 1), error: null, count: r.all.length };
    };
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
    };
    for (const op of ["select", "order", "eq", "in", "maybeSingle", "range", "limit", "or"]) {
      q[op] = (...args: unknown[]) => {
        call.ops.push([op, args]);
        return q;
      };
    }
    return q;
  }) as never);
  vi.mocked(supabase.rpc).mockImplementation(((fn: string) =>
    Promise.resolve(rpcResults[fn] ?? { data: null, error: null })) as never);
  vi.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session: { user: { id: "a" } } }, error: null } as never);
});

describe("ledgerErrorMessage", () => {
  it("keeps the DB's Korean text, maps known constraints, and hides other English errors", () => {
    expect(ledgerErrorMessage({ message: "반려 사유를 적어 주세요" })).toBe("반려 사유를 적어 주세요");
    expect(ledgerErrorMessage({ message: 'new row violates check constraint "transactions_amount_range"' })).toContain(
      "1억 원",
    );
    expect(ledgerErrorMessage({ message: "duplicate key value violates unique constraint \"transactions_one_open_revision\"" }))
      .toContain("진행 중인 수정");
    expect(ledgerErrorMessage({ message: "connection reset" })).toBe("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  });
});

describe("writes", () => {
  it("3계단 RPCs: p_rows as given with the digit count, raw updated_at, and [] (never null) to clear links", async () => {
    rpcResults.import_roster = { data: { added: 1, updated: 0, unknown: 2 }, error: null };
    const rows = [{ student_no: "2026000001", name: "김가나", status: "enrolled" as const }];
    await expect(importRoster(1, rows, 4)).resolves.toEqual({ added: 1, updated: 0, unknown: 2 });
    expect(supabase.rpc).toHaveBeenCalledWith("import_roster", { p_org: 1, p_rows: rows, p_cohort_digits: 4 });
    const raw = "2026-12-13T01:02:03.456789+00:00";
    await updateStudent({ id: 3, updated_at: raw }, "김가나", "leave");
    expect(supabase.rpc).toHaveBeenCalledWith("update_student", { p_id: 3, p_name: "김가나", p_status: "leave", p_expected_updated_at: raw });
    await setPaymentLinks(7, []);
    expect(supabase.rpc).toHaveBeenCalledWith("set_payment_links", { p_id: 7, p_links: [] });
    await setPaymentLinks(7, [{ student_id: 3, amount: 1000, extra: 1 } as never]);
    expect(supabase.rpc).toHaveBeenCalledWith("set_payment_links", { p_id: 7, p_links: [{ student_id: 3, amount: 1000 }] });
  });

  it("requestStudentNames reads the paged roster (no id list in the URL) and names only requested students", async () => {
    results.students = { data: null, error: null, all: [
      { id: 1, name: "김가나", student_no: "2026000001" },
      { id: 2, name: "이다라", student_no: "2026000002" },
      { id: 3, name: "박마바", student_no: "2026000003" },
    ] };
    const req = (kind: string, payload: unknown) => ({ org_id: 1, kind, payload }) as never;
    const names = await requestStudentNames([
      req("legacy_payments", { rows: [{ student_id: 1, amount: 1, basis: "excel" }] }),
      req("student_cohort", { student_id: 3, cohort: 2025 }),
    ]);
    expect([...names]).toEqual([[1, "김가나(2026000001)"], [3, "박마바(2026000003)"]]);
    expect(calls.some((c) => c.ops.some(([op]) => op === "in"))).toBe(false);
    await expect(requestStudentNames([req("org_name", { name: "x" })])).resolves.toEqual(new Map());
  });

  it("listFeeEntries reads approved 학생회비 deposits of every year (no year filter)", async () => {
    results.ledger_entries = { data: null, error: null, all: [{ id: 1 }, { id: 2 }] };
    await expect(listFeeEntries(1, 4)).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    const eqs = calls[0].ops.filter(([op]) => op === "eq").map(([, a]) => a);
    expect(eqs).toEqual([["org_id", 1], ["kind", "income"], ["category_id", 4]]);
    expect(calls[0].ops).toContainEqual(["select", ["id, amount", { count: "exact" }]]);
  });

  it("listRefundEntries reads four columns of the 환불 records that still count for something (no void request, no cancelled or replaced row)", async () => {
    await listRefundEntries(1, 8);
    expect(calls.map((c) => c.table)).toEqual(["transactions"]);
    expect(calls[0].ops).toContainEqual(["select", ["id, amount, status, replaces_id", { count: "exact" }]]);
    expect(calls[0].ops.filter(([op]) => op === "eq").map(([, a]) => a)).toEqual([["org_id", 1], ["kind", "expense"], ["category_id", 8], ["action", "record"]]);
    expect(calls[0].ops).toContainEqual(["in", ["status", ["draft", "confirming", "approving", "rejected", "approved"]]]);
  });

  it("newestBankRow asks for one row of the whole department (not of a year) and tells 'nothing stored' from 'could not be read'", async () => {
    results.bank_rows = { data: [{ occurred_at: "2026-06-16T01:03:00+00:00", balance: 1000000 }], error: null };
    expect(await newestBankRow(1)).toEqual({ occurred_at: "2026-06-16T01:03:00+00:00", balance: 1000000 });
    expect(calls).toEqual([{ table: "bank_rows", ops: [
      ["select", ["occurred_at, balance"]],
      ["eq", ["org_id", 1]],
      ["order", ["occurred_at", { ascending: false }]],
      ["order", ["id", { ascending: false }]],
      ["limit", [1]],
    ] }]);
    results.bank_rows = { data: [], error: null };
    expect(await newestBankRow(1)).toBeNull();
    results.bank_rows = { data: null, error: { message: "x" } };
    await expect(newestBankRow(1)).rejects.toThrow("은행 거래내역을 불러오지 못했습니다");
  });

  it("loadFeeData keeps the undecided and rejected refunds apart from the approved ones, with no request more than before", async () => {
    results.categories = { data: [{ id: 8, kind: "expense", student_refund: true }], error: null };
    const row = (id: number, status: string) => ({ id, amount: 1000, status, replaces_id: null });
    results.transactions = { data: null, error: null, all: [row(1, "approved"), row(2, "draft"), row(3, "approving"), row(4, "rejected")] };
    const d = await loadFeeData(1);
    expect(d.refundEntries.map((t) => t.id)).toEqual([1]); // only these are taken off what was paid
    expect(d.openRefunds.map((t) => t.id)).toEqual([2, 3, 4]);
    expect(calls.map((c) => c.table).sort()).toEqual(["categories", "cohort_fees", "student_payments", "student_refunds", "students", "transactions"]);
  });

  it("sends updated_at back as the exact string the DB returned", async () => {
    const raw = "2026-12-11T13:51:18.123456+00:00";
    rpcResults.sign_transaction = { data: "approving", error: null };
    await expect(signTransaction({ id: 7, updated_at: raw })).resolves.toBe("approving");
    expect(supabase.rpc).toHaveBeenCalledWith("sign_transaction", { p_id: 7, p_expected_updated_at: raw });
    await rejectTransaction({ id: 7, updated_at: raw }, "금액 다름");
    expect(supabase.rpc).toHaveBeenCalledWith("reject_transaction", {
      p_id: 7,
      p_reason: "금액 다름",
      p_expected_updated_at: raw,
    });
  });

  it("maps save_draft arguments and throws the Korean RPC error", async () => {
    rpcResults.save_draft = { data: null, error: { message: "이월금은 총무만 입력할 수 있습니다" } };
    await expect(
      saveDraft({
        id: null, fiscal_year_id: 2, replaces_id: null, kind: "carryover", category_id: null,
        occurred_on: "2026-01-01", amount: 0, summary: "이월금", counterparty: "", memo: "", prior_year_correction: false,
        event_id: null,
      }),
    ).rejects.toThrow("이월금은 총무만 입력할 수 있습니다");
    expect(supabase.rpc).toHaveBeenCalledWith(
      "save_draft",
      expect.objectContaining({ p_id: null, p_amount: 0, p_kind: "carryover", p_event_id: null }),
    );
  });

  it("change requests: payload as given, the raw updated_at back, and an empty action list for null", async () => {
    rpcResults.request_change = { data: 12, error: null };
    await expect(requestChange(2, "overdue_days", { days: 5 })).resolves.toBe(12);
    expect(supabase.rpc).toHaveBeenCalledWith("request_change", { p_fiscal_year_id: 2, p_kind: "overdue_days", p_payload: { days: 5 } });
    rpcResults.reorder_categories = { data: null, error: null };
    await reorderCategories(2, "expense", [9, 3, 4]);
    expect(supabase.rpc).toHaveBeenCalledWith("reorder_categories", { p_fiscal_year_id: 2, p_kind: "expense", p_ids: [9, 3, 4] });
    const raw = "2026-12-12T01:02:03.456789+00:00";
    rpcResults.sign_request = { data: "approved", error: null };
    await expect(signRequest({ id: 12, updated_at: raw })).resolves.toBe("approved");
    expect(supabase.rpc).toHaveBeenCalledWith("sign_request", { p_id: 12, p_expected_updated_at: raw });
    await expect(requestActions(12)).resolves.toEqual([]);
  });

  it("announces a successful write so the inbox badge recounts, and not a read", async () => {
    const heard = vi.fn();
    window.addEventListener(LEDGER_CHANGED, heard);
    rpcResults.request_actions = { data: [], error: null };
    await requestActions(1);
    expect(heard).not.toHaveBeenCalled();
    rpcResults.sign_request = { data: "approving", error: null };
    await signRequest({ id: 1, updated_at: "x" });
    expect(heard).toHaveBeenCalledTimes(1);
    rpcResults.sign_request = { data: null, error: { message: "지금 이 요청에 서명할 차례가 아닙니다" } };
    await expect(signRequest({ id: 1, updated_at: "x" })).rejects.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(LEDGER_CHANGED, heard);
  });

  it("a write without an answer is told apart from a refusal, and nothing read before it is reused", async () => {
    const sign = () => signRequest({ id: 1, updated_at: "x" }).catch((e: unknown) => e);
    const read = vi.fn(async () => "row");
    const heard = vi.fn();
    window.addEventListener(LEDGER_CHANGED, heard);
    const GENERIC = "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    for (const [status, message] of [[0, "TypeError: Failed to fetch"], [502, "<html>Bad gateway</html>"]] as const) {
      read.mockClear();
      await cached(`k${status}`, read);
      rpcResults.sign_request = { data: null, error: { message, ...(status === 0 && { code: "" }) }, status };
      const e = await sign();
      expect(e).toBeInstanceOf(UnansweredError);
      expect((e as Error).message).toBe(GENERIC); // screens that do not tell them apart say what they always said
      await cached(`k${status}`, read);
      expect(read).toHaveBeenCalledTimes(2);
    }
    // The database itself said no (a code), or the request was turned away before it got there (4xx)
    for (const [status, error] of [[500, { code: "57014", message: "canceling statement due to statement timeout" }], [503, { code: "PGRST001", message: "no connection" }], [429, { message: "Too many requests" }]] as const) {
      rpcResults.sign_request = { data: null, error, status };
      const e = await sign();
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(UnansweredError);
    }
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener(LEDGER_CHANGED, heard);
  });

  it("maps the duplicate-name race on approval to Korean", () => {
    expect(ledgerErrorMessage({ message: 'duplicate key value violates unique constraint "categories_org_id_kind_name_key"' }))
      .toBe("이미 같은 이름의 항목이 있습니다.");
  });
});

describe("reads", () => {
  it("sums from the ledger_entries view of the year", async () => {
    await listLedgerEntries(2);
    expect(calls[0].table).toBe("ledger_entries");
    expect(calls[0].ops).toContainEqual(["eq", ["fiscal_year_id", 2]]);
  });

  it("reads past the 1000-row response cap so the balance sees every entry", async () => {
    results.ledger_entries = { data: null, error: null, all: Array.from({ length: 2500 }, (_, i) => ({ id: i })) };
    const rows = await listLedgerEntries(2);
    expect(rows).toHaveLength(2500);
    expect(calls.filter((c) => c.table === "ledger_entries")).toHaveLength(3);
    expect(calls[0].ops).toContainEqual(["order", ["id"]]);
  });

  it("listMyRejected asks for the ids of one author's rejected rows of the year", async () => {
    results.transactions = { data: null, error: null, all: [{ id: 5 }, { id: 8 }] };
    await expect(listMyRejected(2, "me")).resolves.toEqual([5, 8]);
    expect(calls).toHaveLength(1);
    expect(calls[0].ops.filter(([op]) => op === "eq")).toEqual([["eq", ["fiscal_year_id", 2]], ["eq", ["author_id", "me"]], ["eq", ["status", "rejected"]]]);
  });

  it("loads detail with names from a separate profiles query", async () => {
    results["transactions:id"] = { data: { id: 7, author_id: "a" }, error: null };
    results["transactions:replaces_id"] = { data: [{ id: 9 }], error: null };
    results.transaction_signoffs = { data: [{ id: 1, user_id: "b" }], error: null };
    results.audit_log = { data: [{ id: 1, actor: "a" }, { id: 2, actor: null }], error: null };
    results.profiles = { data: [{ user_id: "a", full_name: "가" }, { user_id: "b", full_name: "나" }], error: null };
    rpcResults.allowed_actions = { data: ["confirm", "reject"], error: null };

    const d = await loadTransactionDetail(7);
    expect(d?.actions).toEqual(["confirm", "reject"]);
    expect(d?.revisions).toEqual([{ id: 9 }]);
    expect(d?.names.get("b")).toBe("나");
    expect(d?.isAuthor).toBe(true); // the session user "a" wrote it
    const profiles = calls.find((c) => c.table === "profiles")!;
    expect(profiles.ops).toContainEqual(["in", ["user_id", ["a", "b"]]]);
    expect(calls.every((c) => c.ops.every(([op, args]) => op !== "select" || args[0] === "*"))).toBe(true);
  });

  it("lists a year's requests with author names from profiles", async () => {
    results.change_requests = { data: [{ id: 3, author_id: "a" }], error: null };
    results.profiles = { data: [{ user_id: "a", full_name: "가" }], error: null };
    const { requests, names } = await listRequests(2);
    expect(requests).toEqual([{ id: 3, author_id: "a" }]);
    expect(names.get("a")).toBe("가");
    expect(calls[0].ops).toContainEqual(["eq", ["fiscal_year_id", 2]]);
  });

  it("returns null for a row the caller cannot read", async () => {
    results["transactions:id"] = { data: null, error: null };
    await expect(loadTransactionDetail(7)).resolves.toBeNull();
  });

  it("counts warnings per membership", async () => {
    results.officer_warnings = { data: [{ membership_id: 1 }, { membership_id: 1 }, { membership_id: 3 }], error: null };
    const counts = await loadWarningCounts([1, 2, 3]);
    expect([...counts]).toEqual([[1, 2], [3, 1]]);
    expect(await loadWarningCounts([])).toEqual(new Map());
  });
});

describe("evidence", () => {
  it("uploads into the caller's evidence folder without overwriting", async () => {
    storageBucket.upload.mockResolvedValue({ data: {}, error: null });
    const path = await uploadEvidence(new File(["x"], "Receipt.JPG"), "a");
    expect(path).toMatch(/^a\/evidence\/[0-9a-f-]{36}\.jpg$/);
    expect(supabase.storage.from).toHaveBeenCalledWith("receipt-images");
    expect(storageBucket.upload).toHaveBeenCalledWith(path, expect.any(File), { contentType: "image/jpeg", upsert: false });
  });

  it("never stores an iPhone photo as it is: it must be converted to JPEG first", async () => {
    storageBucket.upload.mockReset().mockResolvedValue({ data: {}, error: null });
    for (const name of ["a.heic", "a.HEIF"]) await expect(uploadEvidence(new File(["x"], name), "a")).rejects.toThrow("JPEG로 변환");
    expect(storageBucket.upload).not.toHaveBeenCalled();
  });

  it("signs many evidence paths in one call and leaves out the ones Storage could not sign", async () => {
    storageBucket.createSignedUrls.mockResolvedValue({
      data: [{ path: "a/1.jpg", signedUrl: "https://s/1", error: null }, { path: "a/2.jpg", signedUrl: null, error: "not found" }],
      error: null,
    });
    expect([...(await evidenceUrls(["a/1.jpg", "a/2.jpg"]))]).toEqual([["a/1.jpg", "https://s/1"]]);
    expect(storageBucket.createSignedUrls).toHaveBeenCalledWith(["a/1.jpg", "a/2.jpg"], 600);
    storageBucket.createSignedUrls.mockClear();
    expect((await evidenceUrls([])).size).toBe(0); // nothing to sign: no request
    expect(storageBucket.createSignedUrls).not.toHaveBeenCalled();
    storageBucket.createSignedUrls.mockResolvedValue({ data: null, error: { message: "x" } });
    await expect(evidenceUrls(["a/1.jpg"])).rejects.toThrow("증빙을 불러오지 못했습니다");
  });

  it("reports a failed upload in Korean", async () => {
    storageBucket.upload.mockResolvedValue({ data: null, error: { message: "mime type not supported" } });
    await expect(uploadEvidence(new File(["x"], "a.pdf"), "a")).rejects.toThrow("증빙 파일을 올리지 못했습니다");
  });

  it("refuses to upload when another account signed in after the save started", async () => {
    storageBucket.upload.mockReset().mockResolvedValue({ data: {}, error: null });
    await expect(uploadEvidence(new File(["x"], "a.jpg"), "someone-else")).rejects.toThrow("계정이 바뀌었습니다");
    expect(storageBucket.upload).not.toHaveBeenCalled();
  });

  it("attaches, detaches with an empty path, and clears with the raw updated_at", async () => {
    rpcResults.attach_evidence = { data: true, error: null };
    await expect(attachEvidence(7, { path: "a/evidence/x.jpg", hash: "h", fingerprint: "f", total: 3000 }, true)).resolves.toBe(true);
    expect(supabase.rpc).toHaveBeenLastCalledWith("attach_evidence", {
      p_id: 7, p_path: "a/evidence/x.jpg", p_hash: "h", p_fingerprint: "f", p_total: 3000, p_allow_duplicate: true,
    });
    await attachEvidence(7, null);
    expect(supabase.rpc).toHaveBeenLastCalledWith("attach_evidence", {
      p_id: 7, p_path: "", p_hash: "", p_fingerprint: "", p_total: null, p_allow_duplicate: false,
    });
    await clearDuplicate({ id: 7, updated_at: "2026-04-02T03:04:05.123456+00:00" });
    expect(supabase.rpc).toHaveBeenLastCalledWith("clear_duplicate", {
      p_id: 7, p_expected_updated_at: "2026-04-02T03:04:05.123456+00:00",
    });
  });
});

describe("5-1 행사 참가비 db", () => {
  it("명단을 못 읽는 사용자는 참가자·납부 연결·장부 항목을 조회하지 않는다(0행을 '없음'으로 읽지 않게)", async () => {
    results.event_fees = { data: null, error: null, all: [{ id: 1, event_id: 5, participant_kind: "faculty", amount: 0 }] };
    const d = await loadEventData(1, 2, false);
    expect(d.fees).toHaveLength(1);
    expect(d.participants).toEqual([]);
    expect(d.payments).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(["event_fees"]);
  });

  it("명단을 읽을 수 있으면 참가자·연결·승인된 장부를 읽는다", async () => {
    await loadEventData(1, 2, true);
    expect(new Set(calls.map((c) => c.table))).toEqual(new Set(["event_fees", "event_participants", "event_payments", "ledger_entries"]));
    const ledger = calls.find((c) => c.table === "ledger_entries")!.ops;
    expect(ledger).toContainEqual(["select", ["id", { count: "exact" }]]);
    expect(ledger).toContainEqual(["eq", ["fiscal_year_id", 2]]);
  });

  it("RPC 인자 이름: p_event_id/p_rows, p_id, p_transaction_id/p_links(참가자·금액만, 빈 배열은 그대로)", async () => {
    rpcResults.add_event_participants = { data: 2, error: null };
    await expect(addEventParticipants(5, [{ kind: "student", student_id: 3 }, { kind: "faculty", name: "김교수" }])).resolves.toBe(2);
    expect(supabase.rpc).toHaveBeenCalledWith("add_event_participants", {
      p_event_id: 5,
      p_rows: [{ kind: "student", student_id: 3 }, { kind: "faculty", name: "김교수" }],
    });
    await removeEventParticipant(9);
    expect(supabase.rpc).toHaveBeenCalledWith("remove_event_participant", { p_id: 9 });
    await setEventPayments(7, []);
    expect(supabase.rpc).toHaveBeenCalledWith("set_event_payments", { p_transaction_id: 7, p_links: [] });
    await setEventPayments(7, [{ participant_id: 4, amount: 1000, extra: 1 } as never]);
    expect(supabase.rpc).toHaveBeenCalledWith("set_event_payments", { p_transaction_id: 7, p_links: [{ participant_id: 4, amount: 1000 }] });
  });

  it("한 거래의 연결을 못 읽으면 빈 목록이 아니라 오류를 던진다", async () => {
    results.event_payments = { data: null, error: { message: "boom" } };
    await expect(listEventLinks(7)).rejects.toThrow("불러오지 못했습니다");
  });
});

describe("환불 연결·추가 증빙 (5-2)", () => {
  it("한 거래의 환불 연결·추가 증빙을 못 읽으면 '없음'이 아니라 오류를 던진다(읽지 못한 폼이 덮어쓰지 않게)", async () => {
    results.student_refunds = { data: null, error: { message: "boom" } };
    await expect(getRefundLink(7)).rejects.toThrow("불러오지 못했습니다");
    results.transaction_evidences = { data: null, error: { message: "boom" } };
    await expect(listTransactionEvidences(7)).rejects.toThrow("불러오지 못했습니다");
    results.audit_log = { data: null, error: { message: "boom" } };
    await expect(listLinkHistory(7)).rejects.toThrow("불러오지 못했습니다");
  });

  it("빈 결과만 '없음'이다", async () => {
    results.student_refunds = { data: [], error: null };
    expect(await getRefundLink(7)).toBeNull();
    results.transaction_evidences = { data: [], error: null };
    expect(await listTransactionEvidences(7)).toEqual([]);
  });

  it("연결·증빙 RPC는 인자 이름 그대로 부르고, null은 연결 제거로 보낸다", async () => {
    await setRefundLink(7, null);
    expect(supabase.rpc).toHaveBeenCalledWith("set_refund_link", { p_transaction_id: 7, p_link: null });
    rpcResults.add_transaction_evidence = { data: 12, error: null };
    expect(await addTransactionEvidence(7, "me/evidence/a.jpg", "h", "통장사본")).toBe(12);
    expect(supabase.rpc).toHaveBeenCalledWith("add_transaction_evidence", { p_transaction_id: 7, p_path: "me/evidence/a.jpg", p_hash: "h", p_label: "통장사본" });
    await removeTransactionEvidence(12);
    expect(supabase.rpc).toHaveBeenCalledWith("remove_transaction_evidence", { p_id: 12 });
  });

  it("연결 이력은 자기 id가 아니라 transaction_id로 찾는다", async () => {
    await listLinkHistory(7);
    const ops = calls.find((c) => c.table === "audit_log")!.ops;
    expect(ops.find(([op]) => op === "in")![1]).toEqual(["table_name", ["student_refunds", "transaction_evidences"]]);
    expect(ops.find(([op]) => op === "eq")![1]).toEqual(["transaction_id", 7]); // the indexed generated column, not a JSON path
    expect(ops.some(([op]) => op === "or")).toBe(false);
    expect(ops.find(([op]) => op === "order")![1][0]).toBe("id");
  });
});
