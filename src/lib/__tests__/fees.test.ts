import { describe, expect, it } from "vitest";
import { checkPaymentAgainstCohort, cohortLabel, cohortOf, countedRefunds, feeSummary, guessStatus, openRefundWarning, parseCohortInput, previewLegacy, previewRoster, remaining, rosterAlerts, studentFees } from "../fees";
import type { CohortFee, RefundEntry, Student, StudentPayment, StudentRefund, StudentStatus, Transaction } from "../../types/ledger";

const st = (id: number, student_no: string, status: StudentStatus = "enrolled", cohort = 2024, name = `학생${id}`): Student => ({
  id, org_id: 1, student_no, name, status, cohort, entry_type: "regular", created_at: "", updated_at: "",
});
const fee = (cohort: number, amount: number): CohortFee => ({ id: cohort, org_id: 1, cohort, amount, created_at: "", updated_at: "" });
const link = (student_id: number, transaction_id: number, amount: number): StudentPayment => ({
  id: student_id * 100 + transaction_id, org_id: 1, student_id, source: "ledger", transaction_id, amount, basis: null, request_id: null, created_at: "",
});
const legacy = (student_id: number, amount: number): StudentPayment => ({
  id: student_id * 1000, org_id: 1, student_id, source: "legacy", transaction_id: null, amount, basis: "excel", request_id: 1, created_at: "",
});
const entry = (id: number, amount: number) => ({ id, amount }) as Transaction;

describe("studentFees", () => {
  it("counts legacy rows and links of approved deposits only; a cohort without a fee is 기준 없음, not 완납", () => {
    const students = [st(1, "2024000001"), st(2, "2024000002"), st(3, "2024000003"), st(4, "2024000004"), st(5, "2023000005", "enrolled", 2023)];
    const payments = [
      link(1, 10, 300000), // approved: 완납
      link(2, 10, 100000), // approved: 부분
      link(2, 11, 200000), // draft or pending deposit 11: not paid yet
      legacy(3, 400000), // 초과
      legacy(3, -50000), // adjustment
      legacy(5, 1000),
    ];
    const f = studentFees(students, [fee(2024, 300000)], payments, new Set([10]));
    expect(f.get(1)).toEqual({ due: 300000, paid: 300000, refunded: 0, state: "paid" });
    expect(f.get(2)).toEqual({ due: 300000, paid: 100000, refunded: 0, state: "partial" });
    expect(f.get(3)).toEqual({ due: 300000, paid: 350000, refunded: 0, state: "over" });
    expect(f.get(4)?.state).toBe("unpaid");
    expect(f.get(5)).toEqual({ due: null, paid: 1000, refunded: 0, state: "no_fee" });
    expect(remaining(f.get(2))).toBe(200000);
    expect(remaining(f.get(3))).toBe(0);
    expect(remaining(f.get(5))).toBeNull();
  });
});

const refund = (student_id: number, transaction_id: number): StudentRefund =>
  ({ id: transaction_id, org_id: 1, student_id, transaction_id }) as StudentRefund;

describe("환불 (5-2): 순납부액 = 낸 돈 − 승인된 환불", () => {
  const students = [st(1, "2024000001"), st(2, "2024000002", "withdrawn")];
  const payments = [link(1, 10, 300000), link(2, 10, 300000)];
  const approved = new Set([10]);

  it("승인된 환불만 빼고, 승인 전 환불과 다른 학생의 환불은 영향이 없다", () => {
    const refunds = [refund(1, 20), refund(1, 21), refund(2, 22)];
    const entries = [entry(20, 100000), entry(22, 200000)]; // 21 is still a draft: not in the approved entries
    const f = studentFees(students, [fee(2024, 300000)], payments, approved, countedRefunds(refunds, entries));
    expect(f.get(1)).toEqual({ due: 300000, paid: 200000, refunded: 100000, state: "partial" });
    expect(f.get(2)).toEqual({ due: 300000, paid: 100000, refunded: 200000, state: "partial" });
  });

  it("수정본이 바꾸는 원본의 환불은 빼지 않는다 (승인되면 원본은 대체됨)", () => {
    const refunds = [refund(1, 20)];
    const entries = [entry(20, 100000)];
    expect(countedRefunds(refunds, entries, 20)).toEqual([]);
    const f = studentFees(students, [fee(2024, 300000)], payments, approved, countedRefunds(refunds, entries, 20));
    expect(f.get(1)).toEqual({ due: 300000, paid: 300000, refunded: 0, state: "paid" });
  });

  it("전액 환불하면 미납으로 돌아간다", () => {
    const f = studentFees(students, [fee(2024, 300000)], payments, approved, [{ student_id: 1, amount: 300000 }]);
    expect(f.get(1)?.state).toBe("unpaid");
  });

  it("떠난 학생의 환불 뒤 부족분은 금액 불일치로 세지 않지만, 재학생과 환불 없는 학생은 센다", () => {
    const all = [st(1, "2024000001"), st(2, "2024000002", "withdrawn"), st(3, "2024000003", "transferred_out"), st(4, "2024000004", "withdrawn")];
    const pays = [link(1, 10, 100000), link(2, 10, 300000), link(3, 10, 300000), link(4, 10, 100000)];
    const f = studentFees(all, [fee(2024, 300000)], pays, approved, [
      { student_id: 1, amount: 50000 },
      { student_id: 2, amount: 100000 },
      { student_id: 3, amount: 300000 },
    ]);
    // 1: 재학 부분 납부(환불도 받음) → 센다 / 2·3: 떠났고 환불함 → 안 센다 / 4: 떠났지만 환불 없음 → 센다
    expect(rosterAlerts(all, f).mismatch).toBe(2);
  });

  it("전출·전과 상태 라벨과 파일의 값 추측", () => {
    expect(guessStatus("전출")).toBe("transferred_out");
    expect(guessStatus("전과")).toBe("transferred_out");
    expect(guessStatus("자퇴")).toBe("withdrawn");
  });
});

describe("feeSummary", () => {
  it("sums 재학·휴학 only, reports 상태 확인 필요 apart, refunds any status, and unlinked deposit money", () => {
    const students = [
      st(1, "2024000001"),
      st(2, "2024000002", "leave"),
      st(3, "2024000003", "unknown"),
      st(4, "2024000004", "graduated"),
      st(5, "2023000005", "enrolled", 2023),
    ];
    const payments = [link(1, 10, 300000), link(2, 10, 100000), legacy(4, 500000)];
    const fees = studentFees(students, [fee(2024, 300000)], payments, new Set([10, 12]));
    expect(feeSummary(students, fees, [entry(10, 450000), entry(12, 30000)], payments)).toEqual({
      due: 600000,
      received: 400000, // the 2023 student (no fee set) paid nothing here
      outstanding: 200000,
      unknownCount: 1,
      unknownOutstanding: 300000,
      noFeeCount: 1,
      refund: 200000, // the graduate paid 500,000 of 300,000
      unlinked: 80000, // 50,000 of deposit 10 + all of deposit 12
    });
  });
});

describe("previewRoster", () => {
  const current = [
    st(1, "2021000001", "enrolled", 2021, "김가나"),
    st(2, "2021000002", "leave", 2021, "이다라"),
    st(3, "2019000003", "graduated", 2019, "박마바"),
    st(4, "2022000004", "enrolled", 2022, "최사아"),
  ];
  it("adds new 학번, changes name or status, marks missing 재학·휴학 unknown, keeps graduates", () => {
    const p = previewRoster(
      current,
      [
        { student_no: "2021000001", name: "김가나", status: "enrolled" }, // same: no change
        { student_no: "2021000002", name: "이다라", status: "enrolled" }, // 휴학 → 재학
        { student_no: "2026000005", name: "정자차", status: "enrolled" },
      ],
      4,
    );
    expect(p.errors).toEqual([]);
    expect(p.added.map((r) => r.student_no)).toEqual(["2026000005"]);
    expect(p.changed.map((c) => c.student.id)).toEqual([2]);
    expect(p.unknown.map((s) => s.id)).toEqual([4]); // the graduate (3) stays as is
  });

  it("refuses what import_roster refuses, by line", () => {
    const p = previewRoster(
      current,
      [
        { student_no: "21-0001", name: "가", status: "enrolled" },
        { student_no: "2026000005", name: "", status: "enrolled" },
        { student_no: "2026000005", name: "나", status: "enrolled" },
        { student_no: "9999000006", name: "다", status: "enrolled" }, // new: 4-digit cohort out of range
        { student_no: "2021000001", name: "가".repeat(51), status: "enrolled" },
      ],
      4,
    );
    expect(p.errors).toEqual([
      "1번째 줄: 학번은 숫자 4~15자리여야 합니다.",
      "2번째 줄: 이름은 1~50자여야 합니다.",
      "3번째 줄: 학번이 앞줄과 겹칩니다.",
      "4번째 줄: 학번에서 입학년도(2000~2100)를 읽을 수 없습니다.",
      "5번째 줄: 이름은 1~50자여야 합니다.",
    ]);
    expect(previewRoster(current, [], 2).errors).toEqual(["명단은 1~5000명이어야 합니다."]);
  });

  it("checks the 4-digit cohort only for new 학번 (a known student keeps its cohort)", () => {
    const known = [st(9, "24000001", "enrolled", 2024)];
    expect(previewRoster(known, [{ student_no: "24000001", name: "학생9", status: "enrolled" }], 4).errors).toEqual([]);
  });
});

describe("cohortOf · guessStatus", () => {
  it("reads 2 or 4 leading digits, and guesses Korean status words", () => {
    expect(cohortOf("21000001", 2)).toBe(2021);
    expect(cohortOf("2021000001", 4)).toBe(2021);
    expect(["재학", "휴학생", "졸업", "자퇴", "제적", "수료"].map(guessStatus)).toEqual([
      "enrolled", "leave", "graduated", "withdrawn", "withdrawn", "unknown",
    ]);
  });
});

describe("previewLegacy", () => {
  it("fills a blank amount with the cohort fee, keeps negative adjustments, and refuses unknown, duplicate or bad rows", () => {
    const students = [st(1, "2024000001"), st(2, "2023000002", "enrolled", 2023), st(3, "2024000003")];
    const p = previewLegacy(
      students,
      [fee(2024, 300000)],
      [
        { student_no: "2024000001", amount: "" },
        { student_no: "2024000003", amount: "-50,000원" },
        { student_no: "2023000002", amount: "" },
        { student_no: "2099000009", amount: "1000" },
        { student_no: "2024000001", amount: "1000" },
        { student_no: "2024000003", amount: "0" },
      ],
      "bank",
    );
    expect(p.rows).toEqual([
      { student_id: 1, amount: 300000, basis: "bank" },
      { student_id: 3, amount: -50000, basis: "bank" },
    ]);
    expect(p.errors).toEqual([
      "3번째 줄: 금액이 비어 있고 2023년도 회비 기준도 없습니다.",
      "4번째 줄: 명단에 없는 학번입니다.",
      "5번째 줄: 같은 학생이 앞줄에 있습니다.",
      "6번째 줄: 같은 학생이 앞줄에 있습니다.",
    ]);
    expect(previewLegacy(students, [], [{ student_no: "2024000001", amount: "0" }], "none").errors).toEqual([
      "1번째 줄: 금액은 0이 아닌 정수(1억 원 이하)여야 합니다.",
    ]);
  });

  it("reports cohort-fee mismatches when pasted amount differs from the student's cohort fee", () => {
    const students = [st(1, "2023000001", "enrolled", 2023), st(2, "2024000002", "enrolled", 2024)];
    const p = previewLegacy(
      students,
      [fee(2023, 100000), fee(2024, 150000)],
      [
        { student_no: "2023000001", amount: "100000" }, // exact match
        { student_no: "2024000002", amount: "120000" }, // 30,000 short
      ],
      "excel",
    );
    expect(p.errors).toEqual([]);
    expect(p.mismatches).toEqual([{ student: students[1], amount: 120000, due: 150000, diff: -30000 }]);
  });
});

describe("parseCohortInput · cohortLabel · checkPaymentAgainstCohort", () => {
  it("parses both 2-digit and 4-digit cohort years and formats readable labels", () => {
    expect(parseCohortInput("23")).toBe(2023);
    expect(parseCohortInput("2024")).toBe(2024);
    expect(parseCohortInput("1999")).toBeNull();
    expect(parseCohortInput("202")).toBeNull();
    expect(cohortLabel(2023)).toBe("2023년도");
  });

  it("checks a deposit amount against the student's cohort fee", () => {
    expect(checkPaymentAgainstCohort({ due: 100000, paid: 0, state: "unpaid" }, 100000)).toEqual({
      status: "match", due: 100000, after: 100000, diff: 0,
    });
    expect(checkPaymentAgainstCohort({ due: 100000, paid: 30000, state: "partial" }, 50000)).toEqual({
      status: "short", due: 100000, after: 80000, diff: 20000,
    });
    expect(checkPaymentAgainstCohort({ due: 100000, paid: 80000, state: "partial" }, 40000)).toEqual({
      status: "over", due: 100000, after: 120000, diff: 20000,
    });
    expect(checkPaymentAgainstCohort({ due: null, paid: 0, state: "no_fee" }, 100000)).toEqual({
      status: "no_fee", due: null, after: 100000, diff: 0,
    });
  });
});

describe("rosterAlerts", () => {
  it("counts 미납 among 재학·휴학, 금액 불일치 in any status, and 상태 확인 필요", () => {
    const students = [
      st(1, "2024000001"), // paid in full
      st(2, "2024000002"), // unpaid
      st(3, "2024000003", "leave"), // unpaid
      st(4, "2024000004", "graduated"), // unpaid but not owing: not counted
      st(5, "2024000005", "unknown"), // unpaid, 상태 확인 필요: only in unknown
      st(6, "2024000006"), // partial
      st(7, "2024000007", "graduated"), // over
      st(8, "2023000008", "enrolled", 2023), // no fee standard
    ];
    const payments = [legacy(1, 300000), legacy(6, 100000), legacy(7, 400000)];
    const fees = studentFees(students, [fee(2024, 300000)], payments, new Set());
    expect(rosterAlerts(students, fees)).toEqual({ total: 8, unpaid: 2, mismatch: 2, unknown: 1 });
  });
});

describe("openRefundWarning", () => {
  const link = (transaction_id: number, student_id: number) => ({ transaction_id, student_id }) as StudentRefund;
  const row = (id: number, status: RefundEntry["status"], amount = 30000, replaces_id: number | null = null): RefundEntry => ({ id, status, amount, replaces_id });
  const say = (openRefunds: RefundEntry[], refunds: StudentRefund[], self: number | null = null, refundEntries = [entry(1, 50000)]) =>
    openRefundWarning({ refunds, refundEntries, openRefunds }, 1, self);

  it("대기 환불이 없으면 아무 말도 하지 않는다(승인된 것, 다른 학생의 것, 연결을 읽을 수 없는 것은 세지 않는다)", () => {
    expect(say([], [link(1, 1)])).toBeNull();
    expect(say([row(2, "approving"), row(3, "approving")], [link(1, 1), link(2, 9)])).toBeNull();
  });

  it("승인 대기 건수·합계를 말하고, 임시저장이 섞였으면 그것도 말한다", () => {
    expect(say([row(2, "approving")], [link(2, 1)])).toBe("승인 대기 중인 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 거래 번호: #2");
    expect(say([row(2, "approving"), row(3, "confirming", 5000), row(4, "draft", 1000)], [link(2, 1), link(3, 1), link(4, 1)])).toBe(
      "승인 대기 중인 환불 3건 (총 36,000원, 임시저장 1건 포함)이 있습니다. 이미 송금했는지 확인해 주세요. 거래 번호: #2, #3, #4",
    );
  });

  it("반려된 환불은 따로 말한다: 승인 대기로 부르지 않는다", () => {
    expect(say([row(2, "rejected")], [link(2, 1)])).toBe("반려된 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 거래 번호: #2");
    expect(say([row(2, "rejected"), row(3, "approving", 7000)], [link(2, 1), link(3, 1)])).toBe(
      "승인 대기 중인 환불 1건 (총 7,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 반려된 환불 1건 (총 30,000원)도 있습니다. 거래 번호: #2, #3",
    );
  });

  it("지금 쓰고 있는 거래 자신은 세지 않는다", () => {
    expect(say([row(2, "draft")], [link(2, 1)], 2)).toBeNull();
    expect(say([row(2, "draft"), row(3, "draft")], [link(2, 1), link(3, 1)], 2)).toContain("환불 1건 (총 30,000원");
  });

  it("이 학생의 승인된 환불을 고치는 수정본은 늘어난 금액만 센다", () => {
    const links = [link(1, 1), link(2, 1)];
    expect(say([row(2, "approving", 50000, 1)], links)).toBeNull(); // the same amount: it was sent, and is in the paid amount
    expect(say([row(2, "approving", 40000, 1)], links)).toBeNull();
    expect(say([row(2, "approving", 80000, 1)], links)).toContain("1건 (총 30,000원)");
  });

  it("다른 학생의 환불을 이 학생 앞으로 옮기는 수정본은 전액을 센다", () => {
    expect(say([row(2, "approving", 50000, 1)], [link(1, 9), link(2, 1)])).toContain("1건 (총 50,000원)");
  });
});
