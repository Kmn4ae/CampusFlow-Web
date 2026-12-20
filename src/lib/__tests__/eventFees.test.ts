import { describe, expect, it } from "vitest";
import {
  EVENT_PAY_STATE_LABELS,
  checkEventLinks,
  checkEventPayment,
  eventPaid,
  eventSummary,
  parseFeeAmount,
  participantViews,
  payState,
  studentFeeKind,
} from "../eventFees";
import { studentFees } from "../fees";
import type { CohortFee, EventFee, EventParticipant, EventPayment, Student, StudentPayment, StudentStatus } from "../../types/ledger";

const st = (id: number, status: StudentStatus = "enrolled", cohort = 2024): Student => ({
  id, org_id: 1, student_no: `${cohort}00000${id}`, name: `학생${id}`, status, cohort, created_at: "", updated_at: "", entry_type: "regular",
});
const cohortFee = (cohort: number, amount: number): CohortFee => ({ id: cohort, org_id: 1, cohort, amount, created_at: "", updated_at: "" });
const legacy = (student_id: number, amount: number): StudentPayment => ({
  id: student_id * 1000, org_id: 1, student_id, source: "legacy", transaction_id: null, amount, basis: "excel", request_id: 1, created_at: "",
});
const efee = (kind: EventFee["participant_kind"], amount: number): EventFee => ({
  id: 1, org_id: 1, fiscal_year_id: 2, event_id: 5, participant_kind: kind, amount, created_at: "", updated_at: "",
});
const part = (id: number, over: Partial<EventParticipant>): EventParticipant => ({
  id, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "student", student_id: null, name: null, created_at: "", ...over,
});
const pay = (participant_id: number, transaction_id: number, amount: number): EventPayment => ({
  id: participant_id * 100 + transaction_id, org_id: 1, participant_id, transaction_id, amount, created_at: "",
});

/** Students 1..5 in cohort 2024 (fee 100,000) except 6 in cohort 2020 (no fee set). */
function feesOf(students: Student[], payments: StudentPayment[]) {
  return studentFees(students, [cohortFee(2024, 100000)], payments, new Set());
}

describe("studentFeeKind: 학생회비 완납(paid ≥ due) 여부만 본다", () => {
  const students = [st(1), st(2), st(3, "leave"), st(4, "graduated"), st(5, "enrolled", 2020)];
  const fees = feesOf(students, [legacy(1, 100000), legacy(2, 40000), legacy(3, 100000), legacy(4, 100000)]);

  it("완납은 student_paid, 초과 납부도 student_paid", () => {
    expect(studentFeeKind(fees.get(1))).toBe("student_paid");
    expect(studentFeeKind(feesOf([st(1)], [legacy(1, 130000)]).get(1))).toBe("student_paid");
  });
  it("일부만 낸 학생(부분 납부)은 student_unpaid", () => {
    expect(studentFeeKind(fees.get(2))).toBe("student_unpaid");
  });
  it("학번 회비 기준이 없는 학생은 student_unpaid", () => {
    expect(studentFeeKind(fees.get(5))).toBe("student_unpaid");
  });
  it("재학이 아니어도(휴학·졸업) 완납이면 student_paid", () => {
    expect(studentFeeKind(fees.get(3))).toBe("student_paid");
    expect(studentFeeKind(fees.get(4))).toBe("student_paid");
  });
  it("정보가 없으면 student_unpaid", () => {
    expect(studentFeeKind(undefined)).toBe("student_unpaid");
  });
});

describe("participantViews", () => {
  const students = [st(1), st(2), st(5, "enrolled", 2020)];
  const sMap = new Map(students.map((s) => [s.id, s]));
  const standards = [efee("student_paid", 10000), efee("student_unpaid", 15000), efee("faculty", 0), efee("external", 20000)];
  const sf = feesOf(students, [legacy(1, 100000)]);

  it("학생은 회비 상태로, 교수·외부는 구분으로 적용 참가비를 정한다", () => {
    const v = participantViews(
      [
        part(10, { student_id: 1 }),
        part(11, { student_id: 2 }),
        part(12, { kind: "faculty", name: "김교수" }),
        part(13, { kind: "external", name: "이외부" }),
      ],
      sMap, sf, standards, new Map(),
    );
    expect(v.map((x) => [x.feeKind, x.due, x.state])).toEqual([
      ["student_paid", 10000, "unpaid"],
      ["student_unpaid", 15000, "unpaid"],
      ["faculty", 0, "waived"],
      ["external", 20000, "unpaid"],
    ]);
    expect(v[0].label).toBe("2024000001 학생1");
    expect(v[2].label).toBe("김교수");
  });

  it("회비 기준이 없는 학번의 학생은 미납 단가 + noCohortFee 배지", () => {
    const [v] = participantViews([part(10, { student_id: 5 })], sMap, sf, standards, new Map());
    expect(v.feeKind).toBe("student_unpaid");
    expect(v.noCohortFee).toBe(true);
    expect(v.due).toBe(15000);
  });

  it("미납 단가로 낸 뒤 학생회비를 완납하면 현재 상태로 계산하고 '완납(차액 발생)'이며 돌려줄 초과금으로 집계하지 않는다", () => {
    // paid 15,000 at the unpaid rate; the 학생회비 was completed afterwards, so the standard is now 10,000
    const views = participantViews([part(10, { student_id: 1 })], sMap, sf, standards, new Map([[10, 15000]]));
    expect(views[0].feeKind).toBe("student_paid");
    expect(views[0].state).toBe("diff");
    expect(EVENT_PAY_STATE_LABELS.diff).toBe("완납(차액 발생)");
    const sum = eventSummary(views);
    expect(sum.outstanding).toBe(0);
    expect(sum.unpaidCount).toBe(0);
    expect(Object.keys(sum)).toEqual(["count", "due", "paid", "outstanding", "unpaidCount"]); // no refund figure
  });

  it("기준이 없는 구분은 no_fee이고 받을 금액에 넣지 않는다", () => {
    const views = participantViews([part(12, { kind: "faculty", name: "김교수" })], sMap, sf, [], new Map([[12, 5000]]));
    expect(views[0].state).toBe("no_fee");
    expect(eventSummary(views)).toMatchObject({ due: 0, paid: 5000, outstanding: 0 });
  });
});

describe("payState / checkEventPayment", () => {
  it("완납·부분·미납·면제·차액", () => {
    expect(payState(10000, 10000)).toBe("paid");
    expect(payState(10000, 4000)).toBe("partial");
    expect(payState(10000, 0)).toBe("unpaid");
    expect(payState(0, 0)).toBe("waived");
    expect(payState(10000, 10001)).toBe("diff");
    expect(payState(null, 0)).toBe("no_fee");
  });
  it("기존 납부에 이번 금액을 더해 기준과 비교한다", () => {
    expect(checkEventPayment(10000, 4000, 6000).status).toBe("match");
    expect(checkEventPayment(10000, 0, 6000)).toMatchObject({ status: "short", diff: 4000 });
    expect(checkEventPayment(10000, 4000, 7000)).toMatchObject({ status: "over", diff: 1000 });
    expect(checkEventPayment(null, 0, 1000).status).toBe("no_fee");
  });
});

describe("eventPaid", () => {
  const payments = [pay(10, 1, 5000), pay(10, 2, 3000), pay(11, 3, 9000)];
  it("승인된 거래의 연결만 더한다", () => {
    expect(eventPaid(payments, new Set([1, 2])).get(10)).toBe(8000);
    expect(eventPaid(payments, new Set([1, 2])).has(11)).toBe(false);
  });
  it("수정본이 대체하는 거래는 뺀다(안 빼면 이중으로 보임)", () => {
    expect(eventPaid(payments, new Set([1, 2]), 2).get(10)).toBe(5000);
  });
});

describe("checkEventLinks", () => {
  const l = (amount: string, id = 1) => ({ participant_id: id, amount });
  it("정수 1원~1억 원만 받는다", () => {
    for (const bad of ["", "0", "1.5", "-1", "abc", "100000001"]) expect(checkEventLinks([l(bad)], null).error).not.toBeNull();
    expect(checkEventLinks([l("1"), l("100000000", 2)], null).error).toBeNull();
  });
  it("합이 거래 금액을 넘으면 오류, 같으면 통과", () => {
    expect(checkEventLinks([l("6000"), l("5000", 2)], 10000).error).toMatch(/거래 금액보다 큽니다/);
    expect(checkEventLinks([l("6000"), l("4000", 2)], 10000)).toEqual({ error: null, sum: 10000 });
  });
  it("101명부터는 오류", () => {
    const many = Array.from({ length: 101 }, (_, i) => l("1", i + 1));
    expect(checkEventLinks(many, null).error).toMatch(/100명/);
  });
});

describe("parseFeeAmount", () => {
  it("0(면제)도 받고, 쉼표·원은 걷어낸다", () => {
    expect(parseFeeAmount("0")).toEqual({ value: 0, error: null });
    expect(parseFeeAmount("15,000원")).toEqual({ value: 15000, error: null });
  });
  it("소수·음수·1억 초과·빈 값은 오류", () => {
    for (const bad of ["1.5", "-1", "100000001", "", "가"]) expect(parseFeeAmount(bad).value).toBeNull();
  });
});
