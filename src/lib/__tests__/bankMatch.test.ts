import { describe, expect, it } from "vitest";
import { matchDeposits } from "../bankMatch";
import type { BankRow } from "../../types/bank";
import type { CohortFee, FeeData, Student, StudentPayment, StudentStatus, Transaction } from "../../types/ledger";

const YEAR = { starts_on: "2026-03-01", ends_on: "2027-02-28" };
const st = (id: number, name: string, student_no: string, status: StudentStatus = "enrolled", cohort = 2024): Student => ({
  id, org_id: 1, student_no, name, status, cohort, created_at: "", updated_at: "", entry_type: "regular",
});
const fee = (cohort: number, amount: number): CohortFee => ({ id: cohort, org_id: 1, cohort, amount, created_at: "", updated_at: "" });
const link = (student_id: number, transaction_id: number, amount = 30000): StudentPayment => ({
  id: transaction_id, org_id: 1, student_id, source: "ledger", transaction_id, amount, basis: null, request_id: null, created_at: "",
});
const dep = (id: number, counterparty: string, over: Partial<BankRow> = {}): BankRow =>
  ({ id, org_id: 1, occurred_at: "2026-06-16T01:03:00+00:00", seq: 0, type_label: "전자금융", counterparty, remit_memo: "", out_amount: 0, in_amount: 30000,
    balance: 1000000, transaction_id: null, imported_by: null, imported_at: "", ...over }) as BankRow;
const tx = (id: number, over: Partial<Transaction> = {}): Transaction =>
  ({ id, kind: "income", amount: 30000, summary: "학생회비 납부 (1명)", occurred_on: "2026-06-16", action: "record", status: "confirming", ...over }) as Transaction;

const STUDENTS = [st(1, "홍길동", "2024000001"), st(2, "김철수", "2024000002"), st(3, "박영희", "2023000003", "enrolled", 2023)];
const data = (over: Partial<FeeData> = {}): FeeData => ({ students: STUDENTS, fees: [fee(2024, 30000), fee(2023, 28000)], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [], ...over });
const run = (rows: BankRow[], d = data(), txs: Transaction[] = []) => matchDeposits(rows, txs, d, YEAR);

describe("matchDeposits", () => {
  it("이름 + 학번 뒤 3자리 + 기준 회비와 같은 금액 + 미납이면 확실; 공백은 어디에 있어도 된다", () => {
    for (const text of ["홍길동001", "홍길동 001", "홍 길동 001", "  홍길동001  "]) {
      const [m] = run([dep(1, text)]);
      expect(m.kind, text).toBe("sure");
      expect(m.candidates.map((c) => c.student.id)).toEqual([1]);
      expect(m.reason).toBe("");
    }
  });

  it("송금메모에 적어도 같다", () => {
    expect(run([dep(1, "KB", { remit_memo: "김철수002" })])[0].kind).toBe("sure");
  });

  it("전체 학번을 이름과 함께, 또는 학번만 적어도 확실", () => {
    expect(run([dep(1, "홍길동2024000001")])[0].kind).toBe("sure");
    expect(run([dep(1, "2024000001")])[0].kind).toBe("sure");
    expect(run([dep(1, "학생회비 2024000001 입금")])[0].kind).toBe("sure");
  });

  it("숫자가 더 이어지면 다른 값이다(0011은 001이 아님, 20240000012는 학번이 아님)", () => {
    expect(run([dep(1, "홍길동0011")])[0]?.kind).toBe("review"); // name only
    expect(run([dep(1, "20240000012")])).toEqual([]);
  });

  it("이름 앞에 글자가 더 붙으면 다른 사람이다(김홍길동001은 홍길동이 아님: 확실로 자동 체크하지 않는다)", () => {
    for (const text of ["김홍길동001", "kim홍길동001"]) {
      const [m] = run([dep(1, text)]);
      expect(m.kind, text).toBe("review");
    }
    expect(run([dep(1, "(주)홍길동001")])[0].kind).toBe("sure"); // punctuation before the name is fine
  });

  it("금액이 다르면 확인 필요(부족·초과 모두), 사유에 기준 회비가 있다", () => {
    for (const amount of [20000, 40000]) {
      const [m] = run([dep(1, "홍길동001", { in_amount: amount })]);
      expect(m.kind).toBe("review");
      expect(m.reason).toContain("30,000원");
    }
  });

  it("전액 환불받아 미납으로 돌아간 학생의 같은 금액 입금도 자동으로 만들지 않고 확인 필요로 둔다", () => {
    const refundTx = { id: 70, amount: 30000 } as Transaction;
    const refunded = data({
      payments: [{ ...link(1, 9), source: "legacy", transaction_id: null, amount: 30000 }],
      refunds: [{ student_id: 1, transaction_id: 70 } as never],
      refundEntries: [refundTx],
    });
    const m = run([dep(1, "홍길동001")], refunded)[0];
    expect(m.kind).toBe("review");
    expect(m.reason).toContain("환불 이력");
    // a student who never got a refund is still matched automatically
    expect(run([dep(1, "김철수002")], refunded)[0].kind).toBe("sure");
  });

  it("이미 완납·일부 납부한 학생, 기준 없는 학번, 재학·휴학이 아닌 학적은 확인 필요", () => {
    const paid = data({ payments: [{ ...link(1, 9), source: "legacy", transaction_id: null, amount: 30000 }] });
    expect(run([dep(1, "홍길동001")], paid)[0].reason).toContain("완납");
    const part = data({ payments: [{ ...link(1, 9), source: "legacy", transaction_id: null, amount: 10000 }] });
    expect(run([dep(1, "홍길동001")], part)[0].reason).toContain("부분 납부");
    expect(run([dep(1, "홍길동001")], data({ fees: [] }))[0].reason).toContain("회비 기준이 없습니다");
    const grad = data({ students: [st(1, "홍길동", "2024000001", "graduated")] });
    expect(run([dep(1, "홍길동001")], grad)[0].reason).toContain("졸업");
    expect(run([dep(1, "홍길동001")], data({ students: [st(1, "홍길동", "2024000001", "leave")] }))[0].kind).toBe("sure");
  });

  it("이름과 뒤 3자리가 같은 학생이 여럿이면 후보만, 이름만 같으면 확인 필요", () => {
    const twins = data({ students: [st(1, "홍길동", "2023000001", "enrolled", 2023), st(2, "홍길동", "2024000001")] });
    const [m] = run([dep(1, "홍길동001")], twins);
    expect(m.kind).toBe("review");
    expect(m.candidates.map((c) => c.student.id)).toEqual([1, 2]);
    const [n] = run([dep(1, "홍길동")]);
    expect(n.kind).toBe("review");
    expect(n.candidates.map((c) => c.student.id)).toEqual([1]);
    expect(n.reason).toContain("이름만");
  });

  describe("여러 학생의 합산 입금", () => {
    const names = (m: { candidates: { student: Student }[] }) => m.candidates.map((c) => c.student.name);

    it("이름이 다른 학생이 둘 이상 적히면(번호가 있든 없든) 합산 입금으로 보고, 금액이 1인 회비여도 한 명에게 넣지 않는다", () => {
      for (const [text, over] of [
        ["홍길동001 김철수002", { in_amount: 60000 }],
        ["홍길동001김철수002", { in_amount: 60000 }], // no space
        ["홍길동 김철수", { in_amount: 60000 }], // names alone
        ["홍길동001", { in_amount: 60000, remit_memo: "김철수 002" }], // one name in each column
        ["2024000001/2024000002", { in_amount: 60000 }],
        ["홍길동001 김철수002", {}], // 30,000: exactly one fee, and still not one person's
      ] as [string, Partial<BankRow>][]) {
        const [m] = run([dep(1, text, over)]);
        expect(m, text).toMatchObject({ kind: "review", combined: true, reason: "여러 학생의 합산 입금으로 보입니다. '거래 작성'에서 학생별로 나누어 연결해 주세요." });
        expect(names(m), text).toEqual(["홍길동", "김철수"]);
      }
    });

    it("한 명은 번호까지, 다른 한 명은 이름만 있으면 금액이 그 학생의 회비보다 클 때만 합산으로 본다", () => {
      const [more] = run([dep(1, "홍길동001 김철수", { in_amount: 60000 })]);
      expect(more.combined).toBe(true);
      expect(names(more)).toEqual(["홍길동", "김철수"]);
      // Exactly one fee: the other name may only be whose account it came from
      const [same] = run([dep(1, "김철수", { remit_memo: "홍길동001" })]);
      expect(same).toMatchObject({ kind: "sure", combined: false });
      expect(names(same)).toEqual(["홍길동"]);
      // No fee standard: nothing to compare with
      const [none] = run([dep(1, "홍길동001 김철수", { in_amount: 60000 })], data({ fees: [] }));
      expect(none).toMatchObject({ kind: "review", combined: false });
      expect(none.reason).toContain("회비 기준이 없습니다");
    });

    it("진짜 동명이인은 합산이 아니라 지금처럼 한 명을 고르게 한다", () => {
      const twins = [st(1, "홍길동", "2024000001"), st(4, "홍길동", "2023100001")];
      const [byDigits] = run([dep(1, "홍길동001", { in_amount: 60000 })], data({ students: twins }));
      expect(byDigits).toMatchObject({ combined: false, reason: "이름과 학번 뒤 3자리가 같은 학생이 여럿입니다. 학생을 골라 주세요." });
      expect(byDigits.candidates).toHaveLength(2);
      const [byName] = run([dep(1, "홍길동", { in_amount: 60000 })], data({ students: twins }));
      expect(byName).toMatchObject({ combined: false, reason: "학번 숫자 없이 이름만 같습니다. 학생을 확인해 주세요." });
      expect(byName.candidates).toHaveLength(2);
    });

    it("긴 이름 안에 들어 있는 짧은 이름은 다른 학생으로 세지 않고, 따로 적혀 있으면 센다", () => {
      const roster = data({ students: [st(1, "김민수", "2024000001"), st(2, "김민", "2024000002")] });
      expect(run([dep(1, "김민수", { in_amount: 60000 })], roster)[0].combined).toBe(false);
      expect(run([dep(1, "김민수001", { in_amount: 60000 })], roster)[0]).toMatchObject({ combined: false, reason: "입금액이 기준 회비 30,000원과 다릅니다." });
      expect(run([dep(1, "김민수 김민", { in_amount: 60000 })], roster)[0].combined).toBe(true);
      expect(run([dep(1, "김민수", { in_amount: 60000, remit_memo: "김민" })], roster)[0].combined).toBe(true);
    });

    it("학생 한 명의 입금은 금액이 커도 합산이 아니다", () => {
      expect(run([dep(1, "홍길동001", { in_amount: 60000 })])[0]).toMatchObject({ combined: false, reason: "입금액이 기준 회비 30,000원과 다릅니다." });
    });

    it("이미 학생별로 나눠 만든 거래가 있으면 그 거래를 함께 알려 준다", () => {
      const [m] = run([dep(1, "홍길동001 김철수002", { in_amount: 60000 })], data({ payments: [link(1, 77), link(2, 77)] }), [tx(77, { amount: 60000 })]);
      expect(m.candidates.map((c) => c.existing.map((t) => t.id))).toEqual([[77], [77]]);
    });
  });

  it("학생이 없는 입금(이자·지원금)은 목록에 오르지 않는다", () => {
    expect(run([dep(1, "KB국민은행", { type_label: "이자" }), dep(2, "학과사무실")])).toEqual([]);
  });

  it("연도 밖 입금, 짝이 있는 입금, 출금은 대상이 아니다(날짜는 한국 시각 기준)", () => {
    const rows = [
      dep(1, "홍길동001", { occurred_at: "2026-02-28T14:59:59+00:00" }), // 2026-02-28 23:59 KST: before the year
      dep(2, "김철수002", { occurred_at: "2026-02-28T15:00:00+00:00" }), // 2026-03-01 00:00 KST: the first day
      dep(3, "홍길동001", { transaction_id: 7 }),
      dep(4, "홍길동001", { in_amount: 0, out_amount: 30000 }),
      dep(5, "홍길동001", { occurred_at: "2027-02-28T14:59:00+00:00" }), // last day
      dep(6, "홍길동001", { occurred_at: "2027-02-28T15:00:00+00:00" }), // 2027-03-01 KST: after
    ];
    expect(run(rows).map((m) => m.row.id)).toEqual([2, 5]);
  });

  it("같은 학생의 입금이 한 목록에 두 건이면 먼저 것만 확실, 나머지는 확인 필요", () => {
    const [a, b] = run([dep(1, "홍길동001"), dep(2, "홍길동001", { occurred_at: "2026-06-17T01:00:00+00:00" })]);
    expect([a.kind, b.kind]).toEqual(["sure", "review"]);
    expect(b.reason).toContain("여러 건");
  });

  it("승인 대기 중인 납부가 있는 학생은 확인 필요, 취소된 거래의 연결은 영향이 없다", () => {
    const waiting = data({ payments: [link(1, 5)] });
    expect(run([dep(1, "홍길동001")], waiting, [tx(5, { status: "confirming" })])[0].kind).not.toBe("sure");
    expect(run([dep(1, "홍길동001", { occurred_at: "2026-09-01T00:00:00+00:00" })], waiting, [tx(5, { status: "cancelled", occurred_on: "2026-06-01" })])[0].kind).toBe("sure");
  });

  it("이 학생에게 이미 제출된 같은 금액 거래가 있으면 existing에 담는다(실패 뒤 다시 만들지 않게)", () => {
    const d = data({ payments: [link(1, 5)] });
    const [m] = run([dep(1, "홍길동001")], d, [tx(5)]);
    expect(m.candidates[0].existing.map((t) => t.id)).toEqual([5]);
    // another student's transaction of the same amount does not block
    expect(run([dep(1, "홍길동001")], data({ payments: [link(2, 5)] }), [tx(5)])[0].candidates[0].existing).toEqual([]);
    // a transaction already paired with another bank row does not count
    expect(run([dep(1, "홍길동001"), dep(2, "김철수002", { transaction_id: 5 })], d, [tx(5)])[0].candidates[0].existing).toEqual([]);
    // a draft is not submitted yet
    expect(run([dep(1, "홍길동001")], d, [tx(5, { status: "draft" })])[0].candidates[0].existing).toEqual([]);
  });
});
