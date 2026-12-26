import { describe, expect, it } from "vitest";
import {
  auditChanges,
  correctionChanges,
  counterpartyLabel,
  describeRequest,
  canWriteCarryover,
  isBlankReason,
  ledgerTotals,
  parseAmount,
  priorYearForCorrection,
} from "../ledgerFormat";
import { role, year } from "../../test/orgFixtures";
import type { AuditLogEntry, Transaction } from "../../types/ledger";

describe("ledgerTotals", () => {
  it("balance = carryover + income - expense", () => {
    expect(
      ledgerTotals([
        { kind: "carryover", amount: 100_000 },
        { kind: "income", amount: 50_000 },
        { kind: "expense", amount: 30_000 },
        { kind: "expense", amount: 5_000 },
      ]),
    ).toEqual({ carryover: 100_000, income: 50_000, expense: 35_000, balance: 115_000 });
  });
});

describe("parseAmount", () => {
  it("accepts whole won with commas within the range", () => {
    expect(parseAmount("1,250,000", "expense")).toEqual({ value: 1_250_000, error: null });
    expect(parseAmount("0", "carryover")).toEqual({ value: 0, error: null });
    expect(parseAmount("100000000", "income").value).toBe(100_000_000);
  });

  it("reports decimals, junk and out-of-range values instead of rounding", () => {
    expect(parseAmount("1000.5", "expense").error).toContain("정수");
    expect(parseAmount("1e3", "expense").error).toContain("정수");
    expect(parseAmount("-5", "expense").error).toContain("정수");
    expect(parseAmount("", "expense").error).toContain("입력");
    expect(parseAmount("0", "expense").error).toContain("1원부터");
    expect(parseAmount("100000001", "carryover").error).toContain("100,000,000원까지");
  });
});

describe("rules", () => {
  it("blank reasons include tabs and line breaks", () => {
    expect(isBlankReason(" \t\r\n")).toBe(true);
    expect(isBlankReason(" 금액 다름 ")).toBe(false);
  });

  it("carryover only for the 총무 with no closed earlier year", () => {
    const y26 = year(2, 2026);
    const treasurer = [role(1, "총무", { can_confirm: true })];
    expect(canWriteCarryover(treasurer, [y26], y26)).toBe(true);
    expect(canWriteCarryover([role(2, "학회장", { can_approve: true })], [y26], y26)).toBe(false);
    expect(canWriteCarryover(treasurer, [y26, year(1, 2025, { status: "closed" })], y26)).toBe(false);
  });

  it("전년도 정정 needs the year right before to be closed", () => {
    const y26 = year(2, 2026);
    const closed25 = year(1, 2025, { status: "closed" });
    expect(priorYearForCorrection([y26, closed25], y26)).toBe(closed25);
    expect(priorYearForCorrection([y26, year(1, 2025)], y26)).toBeNull();
    expect(priorYearForCorrection([y26, year(1, 2024, { status: "closed" })], y26)).toBeNull();
  });
});

describe("correctionChanges", () => {
  const original = {
    id: 7, kind: "income", category_id: 3, event_id: null, occurred_on: "2026-04-01", amount: 7000, summary: "후원", counterparty: "학과", memo: "",
    status: "replaced", replaces_id: null, author_id: "u1", evidence_path: "a/evidence/1.jpg", duplicate_suspect: false, prior_year_correction: false,
  } as Transaction;
  const correct = (over: Partial<Transaction>) =>
    correctionChanges(original, { ...original, id: 9, status: "approving", replaces_id: 7, author_id: "u2", evidence_path: "b/evidence/2.jpg", ...over }, new Map([[3, "후원금"], [4, "기타 수입"]]), new Map([[5, "MT"]]));

  it("날짜·금액·항목·행사·적요·거래처·메모 가운데 달라진 것만 보이고, 상태·증빙·작성자는 견주지 않는다", () => {
    expect(correct({})).toEqual([]);
    expect(correct({ amount: 7700, memo: "영수증 재확인" }).map((c) => [c.label, c.before, c.after])).toEqual([["금액", "7,000원", "7,700원"], ["메모", "", "영수증 재확인"]]);
    expect(correct({ occurred_on: "2026-04-02", category_id: 4, event_id: 5, summary: "후원금", counterparty: "" }).map((c) => [c.label, c.before, c.after])).toEqual([
      ["항목", "후원금", "기타 수입"], ["행사", "", "MT"], ["날짜", "2026-04-01", "2026-04-02"], ["적요", "후원", "후원금"], ["입금자·기관명", "학과", ""],
    ]);
  });
});

describe("auditChanges", () => {
  const cats = new Map([[3, "식비"], [4, "비품·소모품"]]);
  const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
    id: 1, table_name: "transactions", row_id: 7, op: "UPDATE", old_row: null, new_row: null, actor: null, created_at: "",
    ...over,
  });

  it("lists changed fields only, formatted", () => {
    const changes = auditChanges(
      entry({
        old_row: { amount: 7000, category_id: 3, status: "rejected", summary: "회식", updated_at: "a" },
        new_row: { amount: 7700, category_id: 4, status: "rejected", summary: "회식", updated_at: "b" },
      }),
      cats,
    );
    expect(changes).toEqual([
      { field: "category_id", label: "항목", before: "식비", after: "비품·소모품" },
      { field: "amount", label: "금액", before: "7,000원", after: "7,700원" },
    ]);
  });

  it("names the 상대방 field by the row's kind", () => {
    expect(counterpartyLabel("expense")).toBe("지급처");
    expect(counterpartyLabel("income")).toBe("입금자·기관명");
    expect(counterpartyLabel("carryover")).toBe("상대방");
    const changes = auditChanges(entry({ old_row: { kind: "income", counterparty: "" }, new_row: { kind: "income", counterparty: "학과" } }), cats);
    expect(changes).toEqual([{ field: "counterparty", label: "입금자·기관명", before: "", after: "학과" }]);
  });

  it("shows the event by name", () => {
    const changes = auditChanges(entry({ old_row: { event_id: null }, new_row: { event_id: 5 } }), cats, new Map([[5, "MT"]]));
    expect(changes).toEqual([{ field: "event_id", label: "행사", before: "", after: "MT" }]);
  });

  it("INSERT lists the filled fields", () => {
    const changes = auditChanges(
      entry({ op: "INSERT", new_row: { kind: "expense", amount: 1000, memo: "", prior_year_correction: false } }),
      cats,
    );
    expect(changes.map((c) => [c.label, c.after])).toEqual([
      ["종류", "지출"],
      ["금액", "1,000원"],
      ["전년도 정정", "아니오"],
    ]);
  });
});

describe("describeRequest", () => {
  const cats = new Map([[3, "식비"]]);
  const evs = new Map([[5, "MT"]]);
  it.each([
    ["category_add", { kind: "expense", name: "회의비" }, "항목 추가: 지출 · 회의비"],
    ["category_hide", { id: 3 }, "항목 숨김: 식비"],
    ["event_show", { id: 5 }, "행사 다시 보이기: MT"],
    ["overdue_days", { days: 5 }, "지연 기준 일수 변경: 5일"],
    ["cabinet_name", { name: "" }, "집행부 이름 변경: (없음)"],
    ["cohort_fee", { cohort: 2026, amount: 300000 }, "회비 기준: 2026년도 · 300,000원"],
    ["student_cohort", { student_id: 9, cohort: 2023 }, "회비 기준 연도 변경: 김가나(2024000009) → 2023년도"],
    ["student_cohort", { student_id: 8, cohort: 2023 }, "회비 기준 연도 변경: 학생 #8 → 2023년도"], // roster not readable
    [
      "legacy_payments",
      { rows: [{ student_id: 1, amount: 300000, basis: "excel" }, { student_id: 2, amount: -50000, basis: "none" }] },
      "과거 납부: 2명 · 합계 250,000원",
    ],
    ["event_fee", { event_id: 5, kind: "student_unpaid", amount: 15000 }, "행사 참가비 기준: MT · 학생(학생회비 미납) · 15,000원"],
    ["event_fee", { event_id: 5, kind: "faculty", amount: 0 }, "행사 참가비 기준: MT · 교수 · 면제(0원)"],
  ] as const)("%s", (kind, payload, text) => {
    expect(describeRequest({ kind, payload }, cats, evs, new Map([[9, "김가나(2024000009)"]]))).toBe(text);
  });
});
