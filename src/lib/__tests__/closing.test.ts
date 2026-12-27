import { describe, expect, it } from "vitest";
import {
  CONFIRM_PHRASE,
  activeClosing,
  checkRows,
  closingActors,
  nextYearOf,
  parseReported,
  phraseOk,
  requestProblems,
  seatHolders,
  seatTitles,
  canAcknowledgeHandover,
  HANDOVER_NOTE_MAX,
  handoverNoteLength,
  handoverProgress,
  priorClosedYearOf,
} from "../closing";
import { OWN_TITLES, officer, role, year } from "../../test/orgFixtures";
import type { ClosingReadiness, FiscalYearClosing, HandoverAck } from "../../types/closing";

const treasurer = role(1, "총무", { can_confirm: true });
const president = role(2, "학회장", { can_approve: true });
const vice = role(3, "부학회장", { can_proxy_approve: true });
const closing = (over: Partial<FiscalYearClosing> = {}): FiscalYearClosing => ({
  id: 5, org_id: 1, fiscal_year_id: 2, status: "requested", closing_balance_krw: 1000, closing_note: "", missing_evidence_count: 0,
  duplicate_suspect_count: 0, unlinked_bank_row_count: 0, bank_ending_balance_krw: null, balance_diff_krw: null,
  reported_bank_balance_krw: null, requested_by: "u1", requested_at: "2026-12-21T00:00:00Z", approved_by: null, approved_at: null,
  cancelled_by: null, cancelled_at: null, ...over,
});
const ready = (over: Partial<ClosingReadiness> = {}): ClosingReadiness => ({
  year_id: 2, closing_balance_krw: 1000, chk01_open_transactions: 0, chk02_open_requests: 0, chk06_balance_ok: true,
  chk03_missing_evidence: 0, chk04_duplicate_suspects: 0, chk04_unlinked_bank_rows: 0, bank_row_count: 0,
  bank_ending_balance_krw: null, balance_diff_krw: null, blocked: false, note_required: false, ...over,
});

describe("seatTitles", () => {
  it("조직이 정한 역할 이름을 권한으로 찾는다", () => {
    expect(seatTitles(OWN_TITLES)).toEqual({ approve: "회장", proxy: "부회장", confirm: "회계" });
    expect(seatTitles([role(9, "서기"), ...OWN_TITLES].reverse())).toEqual({ approve: "회장", proxy: "부회장", confirm: "회계" });
  });
  it("역할을 아직 못 읽었거나 자리가 없으면 원래 이름을 쓴다", () => {
    expect(seatTitles([])).toEqual({ approve: "학회장", proxy: "부학회장", confirm: "총무" });
  });
});

describe("seatHolders", () => {
  const all = [officer(1, treasurer, "가"), officer(2, president, "나"), officer(3, vice, "다")];
  it("총무는 확인 권한, 학회장 자리는 승인 권한이고 비면 대행 권한이다", () => {
    expect(seatHolders(all).confirm?.fullName).toBe("가");
    expect(seatHolders(all).approve?.fullName).toBe("나");
    expect(seatHolders([all[0], all[2]]).approve?.fullName).toBe("다");
    expect(seatHolders([all[0]]).approve).toBeNull();
  });
  it("물러난 임원은 자리를 갖지 않는다", () => {
    const left = officer(1, treasurer, "가", { status: "revoked" });
    expect(seatHolders([left, all[1]]).confirm).toBeNull();
    expect(seatHolders([officer(2, president, "나", { status: "revoked" }), all[2]]).approve?.fullName).toBe("다");
  });
});

describe("closingActors", () => {
  const all = [officer(1, treasurer, "가"), officer(2, president, "나"), officer(3, vice, "다")];
  it("요청은 총무 자리만, 확정은 학회장 자리이며 요청자가 아닌 사람만", () => {
    expect(closingActors("u1", all, null).canRequest).toBe(true);
    expect(closingActors("u2", all, null).canRequest).toBe(false);
    expect(closingActors("u2", all, closing()).canApprove).toBe(true);
    expect(closingActors("u3", all, closing()).canApprove).toBe(false); // 학회장이 있으면 부학회장은 대행하지 않음
    expect(closingActors("u1", all, closing()).canApprove).toBe(false);
  });
  it("학회장이 요청자이기도 하면 확정 버튼이 없다(겸직)", () => {
    expect(closingActors("u2", all, closing({ requested_by: "u2" })).canApprove).toBe(false);
    expect(closingActors("u2", all, closing({ requested_by: "u2" })).isRequester).toBe(true);
  });
  it("철회는 아직 임원인 요청자 또는 학회장 자리", () => {
    expect(closingActors("u1", all, closing()).canCancel).toBe(true);
    expect(closingActors("u2", all, closing()).canCancel).toBe(true);
    expect(closingActors("u3", all, closing()).canCancel).toBe(false);
    const left = [officer(1, treasurer, "가", { status: "revoked" }), all[1], all[2]];
    expect(closingActors("u1", left, closing()).canCancel).toBe(false);
  });
  it("마감 요청이 없으면 철회·확정이 없다", () => {
    const a = closingActors("u2", all, null);
    expect(a.canApprove || a.canCancel).toBe(false);
  });
});

describe("activeClosing · nextYearOf", () => {
  it("요청 중이거나 확정된 것만, 철회된 것은 아니다", () => {
    expect(activeClosing([closing({ id: 3, status: "cancelled" })])).toBeNull();
    expect(activeClosing([closing({ id: 4, status: "cancelled" }), closing({ id: 3, status: "closed" })])?.id).toBe(3);
  });
  it("다음 연도는 같은 조직의 year + 1", () => {
    const y26 = year(2, 2026);
    expect(nextYearOf([year(3, 2027), y26], y26)?.id).toBe(3);
    expect(nextYearOf([y26], y26)).toBeNull();
    expect(nextYearOf([{ ...year(3, 2027), org_id: 9 }, y26], y26)).toBeNull();
  });
});

describe("checkRows", () => {
  it("필수 3 + 경고 3(은행 원장 없음 포함)을 CHK 번호와 함께 돌려준다", () => {
    const rows = checkRows(ready());
    expect(rows.map((r) => `${r.code}:${r.kind}`)).toEqual(["CHK-01:hard", "CHK-02:hard", "CHK-06:hard", "CHK-03:soft", "CHK-04:soft", "CHK-04:soft", "CHK-05:soft"]);
    expect(rows.every((r) => r.ok)).toBe(true);
    expect(rows[6].detail).toContain("은행 원장 없음");
  });
  it("은행 행이 없으면 차액을 계산하지 않는다(null이어도)", () => {
    expect(checkRows(ready({ bank_row_count: 0, balance_diff_krw: 5, bank_ending_balance_krw: 5 }))[6].detail).toContain("은행 원장 없음");
  });
  it("막는 항목과 경고, 은행 차액을 문구로 보인다", () => {
    const rows = checkRows(ready({
      chk01_open_transactions: 2, chk02_open_requests: 1, chk06_balance_ok: false, closing_balance_krw: 150000000,
      chk03_missing_evidence: 3, chk04_duplicate_suspects: 1, chk04_unlinked_bank_rows: 4,
      bank_row_count: 9, bank_ending_balance_krw: 900, balance_diff_krw: -149999100,
    }));
    expect(rows.filter((r) => !r.ok).map((r) => r.detail)).toEqual([
      expect.stringContaining("2건"),
      expect.stringContaining("1건"),
      expect.stringContaining("1억원 이하"),
      "3건",
      "1건",
      "4건",
      "은행 900원, 차액 -149,999,100원 (은행 − 장부)",
    ]);
  });
  it.each([300, -300])("은행이 더 많으면 +로 보인다(DB의 부호가 바뀌기 전이든 뒤든: %i)", (balance_diff_krw) => {
    expect(checkRows(ready({ bank_row_count: 3, closing_balance_krw: 1000, bank_ending_balance_krw: 1300, balance_diff_krw }))[6].detail).toBe("은행 1,300원, 차액 +300원 (은행 − 장부)");
  });
  it("은행 잔액이 장부와 같으면 일치", () => {
    expect(checkRows(ready({ bank_row_count: 3, bank_ending_balance_krw: 1000, balance_diff_krw: 0 }))[6]).toMatchObject({ ok: true, detail: "일치 (1,000원)" });
  });
});

describe("parseReported · requestProblems · phraseOk", () => {
  it("통장 잔액: 빈 칸은 null, 0 이상의 정수만", () => {
    expect(parseReported("")).toEqual({ value: null, error: null });
    expect(parseReported(" 1,234,500 ")).toEqual({ value: 1234500, error: null });
    expect(parseReported("0").value).toBe(0);
    for (const bad of ["-1", "1.5", "12원", "1e5", "9999999999999999999"]) expect(parseReported(bad).error).not.toBeNull();
  });
  it("막힌 점검, 필수 메모, 500자, 통장 잔액 오류가 각각 요청을 막는다", () => {
    expect(requestProblems(ready(), "", null)).toEqual([]);
    expect(requestProblems(ready({ blocked: true }), "", null)).toHaveLength(1);
    expect(requestProblems(ready({ note_required: true }), "  ", null)).toHaveLength(1);
    expect(requestProblems(ready({ note_required: true }), "소명", null)).toEqual([]);
    expect(requestProblems(ready(), "가".repeat(501), null)).toHaveLength(1);
    expect(requestProblems(ready(), "가".repeat(500), null)).toEqual([]);
    expect(requestProblems(ready(), "", "오류")).toEqual(["오류"]);
  });
  it("확인 문구는 앞뒤 공백만 허용하고 그대로 같아야 한다", () => {
    expect(phraseOk(CONFIRM_PHRASE)).toBe(true);
    expect(phraseOk(`  ${CONFIRM_PHRASE} `)).toBe(true);
    expect(phraseOk("확인했습니다.")).toBe(false);
    expect(phraseOk("")).toBe(false);
  });
});

const ack = (id: number, userId: string, note = ""): HandoverAck => ({ id, user_id: userId, note, acknowledged_at: "2027-03-02T00:00:00Z" });

describe("priorClosedYearOf", () => {
  const y2027 = year(3, 2027, { status: "pending" });
  it("같은 조직의 바로 앞 연도가 마감된 경우만", () => {
    const closed = year(2, 2026, { status: "closed" });
    expect(priorClosedYearOf([y2027, closed], y2027)).toBe(closed);
    expect(priorClosedYearOf([y2027, year(2, 2026)], y2027)).toBeNull(); // still open
    expect(priorClosedYearOf([y2027, year(1, 2025, { status: "closed" })], y2027)).toBeNull(); // a gap year between
    expect(priorClosedYearOf([y2027, year(9, 2026, { status: "closed", org_id: 7 })], y2027)).toBeNull();
    expect(priorClosedYearOf([year(4, 2028, { status: "closed" })], y2027)).toBeNull(); // the one after
  });
});

describe("handoverProgress", () => {
  it("겸직은 한 사람으로 세고 역할을 함께 보인다", () => {
    const both = [officer(1, treasurer, "가"), officer(2, president, "가", { user_id: "u1" }), officer(3, vice, "다")];
    const p = handoverProgress(both, [ack(1, "u1", "메모")]);
    expect(p.rows.map((r) => [r.userId, r.fullName, r.roles, r.active, r.ack?.note])).toEqual([
      ["u1", "가", ["총무", "학회장"], true, "메모"],
      ["u3", "다", ["부학회장"], true, undefined],
    ]);
    expect([p.confirmed, p.total]).toEqual([1, 2]);
  });
  it("확인하고 물러난 사람은 남기되 N/M에는 세지 않고, 확인 없이 물러난 사람은 없다", () => {
    const list = [
      officer(1, treasurer, "가"),
      officer(2, president, "나", { status: "revoked" }),
      officer(3, vice, "다", { status: "revoked" }),
    ];
    const p = handoverProgress(list, [ack(1, "u2"), ack(2, "u9")]);
    expect(p.rows.map((r) => [r.userId, r.roles, r.active, !!r.ack])).toEqual([
      ["u1", ["총무"], true, false],
      ["u2", ["학회장"], false, true],
      ["u9", [], false, true], // no seat we can read: the record still shows
    ]);
    expect([p.confirmed, p.total]).toEqual([0, 1]);
  });
  it("한 자리만 내려놓은 사람은 남은 자리로 한 번만 나온다", () => {
    const list = [officer(1, treasurer, "가"), officer(2, president, "가", { user_id: "u1", status: "revoked" })];
    const p = handoverProgress(list, [ack(1, "u1")]);
    expect(p.rows.map((r) => [r.roles, r.active])).toEqual([[["총무"], true]]);
    expect([p.confirmed, p.total]).toEqual([1, 1]);
  });
});

describe("canAcknowledgeHandover", () => {
  const list = [officer(1, treasurer, "가"), officer(2, president, "나", { status: "revoked" })];
  it("준비 중·열린 연도의 현직 임원이 아직 확인하지 않았을 때만", () => {
    expect(canAcknowledgeHandover("pending", list, [], "u1")).toBe(true);
    expect(canAcknowledgeHandover("open", list, [ack(1, "u2")], "u1")).toBe(true); // someone else's does not count
    expect(canAcknowledgeHandover("closed", list, [], "u1")).toBe(false);
    expect(canAcknowledgeHandover("open", list, [ack(1, "u1")], "u1")).toBe(false);
    expect(canAcknowledgeHandover("open", list, [], "u2")).toBe(false); // left
    expect(canAcknowledgeHandover("open", list, [], "u9")).toBe(false);
  });
});

describe("handoverNoteLength", () => {
  it("DB처럼 글자 단위로 세고(이모지 1자) 앞뒤 공백은 뺀다", () => {
    expect(handoverNoteLength("  ")).toBe(0);
    expect(handoverNoteLength(` ${"😀".repeat(HANDOVER_NOTE_MAX)}\n`)).toBe(300);
    expect(handoverNoteLength("😀".repeat(301))).toBe(301);
  });
});
