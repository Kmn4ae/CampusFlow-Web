import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY,
  buildLink,
  INITIAL_CALC,
  buildManualLink,
  buildSnapshot,
  calcFromLink,
  calcFromQuery,
  calcToQuery,
  calculateRefund,
  checkPolicy,
  currentPolicy,
  parseRatesPercent,
  ratesToPercent,
  snapshotError,
  toInput,
  validRates,
  type RefundInput,
} from "../refund";
import type { FeePolicy, FeePolicyBody } from "../../types/ledger";
import type { FiscalYear } from "../../types/org";

const base: RefundInput = {
  reason: "withdrawn",
  entryType: "regular",
  consumedSemesters: 0,
  withinEarly: false,
  items: [],
  netPaid: 200000,
  due: 200000,
  policy: DEFAULT_POLICY,
};
const amount = (over: Partial<RefundInput>) => calculateRefund({ ...base, ...over }).calculatedAmount;

describe("calculateRefund", () => {
  it("신청 기한 이내는 100%, 물품 공제는 그대로", () => {
    expect(amount({ withinEarly: true, consumedSemesters: 3 })).toBe(200000);
    expect(amount({ withinEarly: true, consumedSemesters: 3, items: [{ name: "과잠", qty: 1, unit_cost: 50000 }] })).toBe(150000);
    expect(calculateRefund({ ...base, withinEarly: true, consumedSemesters: 3 }).appliedRate).toBe(1);
  });

  it("일반 요율표: 학기마다 비율이 줄고 마지막 칸은 그 이상 모두에 적용된다 ", () => {
    expect(amount({ consumedSemesters: 0 })).toBe(200000);
    // 200000 × (1 − 0.7) is 60000.00000000001 in floats; the whole-number arithmetic never sees that (140000, not 139000)
    expect(amount({ consumedSemesters: 1 })).toBe(140000);
    expect(amount({ consumedSemesters: 2 })).toBe(100000);
    expect(amount({ consumedSemesters: 3 })).toBe(70000);
    expect(amount({ consumedSemesters: 6 })).toBe(0);
    expect(amount({ consumedSemesters: 20 })).toBe(0);
  });

  it("편입 요율표", () => {
    expect(amount({ entryType: "transfer", consumedSemesters: 1 })).toBe(140000);
    expect(amount({ entryType: "transfer", consumedSemesters: 2 })).toBe(80000);
    expect(amount({ entryType: "transfer", consumedSemesters: 3 })).toBe(30000);
    expect(amount({ entryType: "transfer", consumedSemesters: 4 })).toBe(0);
    expect(amount({ entryType: "transfer", consumedSemesters: 9 })).toBe(0);
  });

  it("받은 물품은 두 번 공제되지 않는다 (완납 20만 − 과잠 5만 − 50% = 7.5만)", () => {
    const r = calculateRefund({ ...base, consumedSemesters: 2, items: [{ name: "과잠", qty: 1, unit_cost: 50000 }] });
    expect(r.deductedTotal).toBe(50000);
    expect(r.calculatedAmount).toBe(75000);
    expect(r.appliedRate).toBe(0.5);
  });

  it("부분 납부자: 기준액 기준으로 쓴 몫을 빼고 남은 만큼만", () => {
    expect(amount({ consumedSemesters: 2, netPaid: 150000 })).toBe(50000);
    expect(amount({ consumedSemesters: 2, netPaid: 100000 })).toBe(0); // 낸 돈이 쓴 몫과 같다
    expect(amount({ consumedSemesters: 2, netPaid: 60000 })).toBe(0); // negative before the floor at 0
  });

  it("0% 구간은 물품이나 납부액이 얼마든 0원", () => {
    expect(amount({ consumedSemesters: 6, netPaid: 500000 })).toBe(0);
    expect(amount({ consumedSemesters: 6, due: null, netPaid: 500000 })).toBe(0);
    expect(calculateRefund({ ...base, consumedSemesters: 6 }).appliedRate).toBe(0);
  });

  it("회비 기준이 없으면 (낸 돈 − 물품) × 환불율", () => {
    expect(amount({ due: null, consumedSemesters: 1, netPaid: 100000, items: [{ name: "과잠", qty: 1, unit_cost: 20000 }] })).toBe(56000);
  });

  it("오입금: 기준을 넘게 낸 만큼만, 기준이 없으면 낸 전액, 요율·물품은 쓰지 않음", () => {
    const o = { reason: "overpayment" as const, consumedSemesters: 6, items: [{ name: "과잠", qty: 1, unit_cost: 50000 }] };
    expect(amount({ ...o, netPaid: 230000 })).toBe(30000);
    expect(amount({ ...o, netPaid: 150000 })).toBe(0);
    expect(amount({ ...o, netPaid: 150000, due: null })).toBe(150000);
    const r = calculateRefund({ ...base, ...o, netPaid: 230000 });
    expect(r.appliedRate).toBe(1);
    expect(r.deductedTotal).toBe(0);
  });

  it("단위 절사와 상한", () => {
    expect(amount({ consumedSemesters: 3, netPaid: 133500, due: 200000 })).toBe(3000); // 133500 − 130000 × 0.65 = 49000
    expect(amount({ withinEarly: true, netPaid: 133500, due: 133500 })).toBe(133000);
    expect(amount({ withinEarly: true, netPaid: -5000, due: 200000 })).toBe(0);
    expect(amount({ withinEarly: true, netPaid: 133500, due: 133500, policy: { ...DEFAULT_POLICY, rounding_unit: 1 } })).toBe(133500);
  });

  it("계산 근거를 한 줄씩 돌려준다", () => {
    const r = calculateRefund({ ...base, consumedSemesters: 2 });
    expect(r.basis.length).toBeGreaterThanOrEqual(3);
    expect(r.basis.join("\n")).toContain("50%");
  });
});

describe("buildSnapshot / buildLink", () => {
  const input: RefundInput = { ...base, consumedSemesters: 2, items: [{ name: "과잠", qty: 1, unit_cost: 50000 }] };
  const result = calculateRefund(input);

  it("DB 형식(평평한 객체, 키 a-z와 _)을 지키고, 사유가 없으면 reason 키를 두지 않는다", () => {
    const snap = buildSnapshot(input, result, "   ");
    expect(snapshotError(snap)).toBeNull();
    expect("reason" in snap).toBe(false);
    expect(Object.keys(snap).length).toBeLessThanOrEqual(20);
    expect(snap.rates).toEqual(DEFAULT_POLICY.regular.rates);
    expect(snap.entry_type).toBe("regular");
  });

  it("reason은 조정 사유만이다: 환불 사유(withdrawn …)가 섞여 '사유 있음'으로 통과하지 않는다", () => {
    const snap = buildSnapshot(input, result, "");
    expect(Object.values(snap)).not.toContain("withdrawn");
    expect(buildSnapshot(input, result, " 학과장 승인 ").reason).toBe("학과장 승인");
  });

  it("오입금 스냅샷에는 요율표가 없고 기준액이 없으면 due도 없다", () => {
    const over: RefundInput = { ...base, reason: "overpayment", due: null, netPaid: 230000 };
    const snap = buildSnapshot(over, calculateRefund(over), "");
    expect("rates" in snap).toBe(false);
    expect("due" in snap).toBe(false);
    expect(snapshotError(snap)).toBeNull();
    // No rules were used, so none of the policy's numbers is recorded (also with no policy in force)
    const noPolicy: RefundInput = { ...over, policy: null };
    const s2 = buildSnapshot(noPolicy, calculateRefund(noPolicy), "");
    expect(Object.keys(s2).sort()).toEqual(["applied_rate", "deducted_total", "entry_type", "net_paid"]);
  });

  it("세칙 없이 직접 정한 금액: 계산 금액 0원이라 사유가 있어야 하는 모양을 만든다", () => {
    const m = buildManualLink({ studentId: 4, reason: "withdrawn", consumedSemesters: 2, netPaid: 90000, entryType: "transfer", adjustment: " 학과 합의 " });
    expect(m).toMatchObject({ student_id: 4, applied_rate: 0, calculated_amount: 0, deducted_items: [] });
    expect(m.applied_rule_snapshot.reason).toBe("학과 합의");
    expect(snapshotError(m.applied_rule_snapshot)).toBeNull();
    expect("reason" in buildManualLink({ studentId: 4, reason: "withdrawn", consumedSemesters: 0, netPaid: 1, entryType: "regular", adjustment: "" }).applied_rule_snapshot).toBe(false);
  });

  it("연결: 세칙이 없으면 policy_id를 보내지 않고, 오입금은 공제 물품을 비운다", () => {
    const a = buildLink({ studentId: 7, policyId: null, input, result, adjustment: "" });
    expect("policy_id" in a).toBe(false);
    expect(a).toMatchObject({ student_id: 7, reason: "withdrawn", consumed_semesters: 2, applied_rate: 0.5, calculated_amount: 75000 });
    expect(a.deducted_items).toEqual(input.items);
    expect(buildLink({ studentId: 7, policyId: 3, input, result, adjustment: "" }).policy_id).toBe(3);
    const over: RefundInput = { ...input, reason: "overpayment", netPaid: 230000 };
    expect(buildLink({ studentId: 7, policyId: 3, input: over, result: calculateRefund(over), adjustment: "" }).deducted_items).toEqual([]);
  });

  it("snapshotError는 DB가 거부하는 모양을 거부한다", () => {
    expect(snapshotError({ refund_reason: "withdrawn" })).not.toBeNull(); // another text key
    expect(snapshotError({ reason: false })).not.toBeNull();
    expect(snapshotError({ entry_type: "x" })).not.toBeNull();
    expect(snapshotError({ rates1: 1 })).not.toBeNull(); // digits in a key
    expect(snapshotError({ rates: [0.5] })).not.toBeNull();
    expect(snapshotError({ nested: { a: 1 } })).not.toBeNull();
    expect(snapshotError(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${String.fromCharCode(97 + i)}`.replace("k", "k_"), 1])))).not.toBeNull();
  });
});

describe("currentPolicy", () => {
  const y = (id: number, year: number) => ({ id, year }) as FiscalYear;
  const years = [y(1, 2025), y(2, 2026), y(3, 2027)];
  const pol = (id: number, fiscal_year_id: number, version: number) => ({ id, fiscal_year_id, version }) as FeePolicy;
  const policies = [pol(10, 1, 1), pol(11, 1, 2), pol(12, 3, 1)];

  it("환불 연도 이하 중 가장 최근 연도의 최신 버전", () => {
    expect(currentPolicy(policies, years, y(2, 2026))?.id).toBe(11); // 2026 has none: 2025's newest version
    expect(currentPolicy(policies, years, y(3, 2027))?.id).toBe(12);
    expect(currentPolicy(policies, years, y(1, 2025))?.id).toBe(11);
  });
  it("세칙이 없거나 모르는 연도의 것만 있으면 null", () => {
    expect(currentPolicy([], years, y(2, 2026))).toBeNull();
    expect(currentPolicy([pol(20, 99, 1)], years, y(2, 2026))).toBeNull();
    expect(currentPolicy([pol(12, 3, 1)], years, y(2, 2026))).toBeNull(); // a later year's rules
  });
});

describe("checkPolicy", () => {
  const edit = (f: (p: FeePolicyBody) => void) => {
    const p: FeePolicyBody = structuredClone(DEFAULT_POLICY);
    f(p);
    return checkPolicy(p);
  };
  it("기본 세칙은 통과", () => expect(checkPolicy(DEFAULT_POLICY)).toBeNull());
  it("요율표 규칙", () => {
    expect(edit((p) => (p.regular.rates = [1]))).not.toBeNull();
    expect(edit((p) => (p.regular.rates = [0.5, 1]))).not.toBeNull(); // rising
    expect(edit((p) => (p.transfer.rates = [1, 0.1234]))).not.toBeNull();
    expect(edit((p) => (p.transfer.rates = [1.5, 0]))).not.toBeNull();
    expect(edit((p) => (p.regular.rates = Array(22).fill(0)))).not.toBeNull();
    expect(edit((p) => (p.regular.rates = Array(21).fill(0.5)))).toBeNull();
  });
  it("기한·단위·물품", () => {
    expect(edit((p) => (p.early_days = 366))).not.toBeNull();
    expect(edit((p) => (p.early_days = 0))).toBeNull();
    expect(edit((p) => (p.rounding_unit = 0))).not.toBeNull();
    expect(edit((p) => (p.personal_items = [{ name: "a", unit_cost: 1 }, { name: "a", unit_cost: 2 }]))).not.toBeNull();
    expect(edit((p) => (p.personal_items = [{ name: " ", unit_cost: 1 }]))).not.toBeNull();
    expect(edit((p) => (p.personal_items = [{ name: "a", unit_cost: 10_000_001 }]))).not.toBeNull();
    expect(edit((p) => (p.personal_items = Array.from({ length: 21 }, (_, i) => ({ name: `n${i}`, unit_cost: 1 }))))).not.toBeNull();
  });
});

describe("요율 입력", () => {
  it("퍼센트 ↔ 요율", () => {
    expect(parseRatesPercent("100, 70, 50, 35.5, 0")).toEqual({ rates: [1, 0.7, 0.5, 0.355, 0], error: null });
    expect(ratesToPercent([1, 0.7, 0.355, 0])).toBe("100, 70, 35.5, 0");
    expect(parseRatesPercent("100 70").rates).toEqual([1, 0.7]);
  });
  it("틀린 입력은 오류", () => {
    expect(parseRatesPercent("100, abc").error).not.toBeNull();
    expect(parseRatesPercent("100, 120").error).not.toBeNull();
    expect(parseRatesPercent("100, 70.55").error).not.toBeNull();
    expect(parseRatesPercent("50, 70").error).not.toBeNull(); // rising
    expect(parseRatesPercent("100").error).not.toBeNull();
  });
  it("validRates", () => expect(validRates([1, 0.7, 0])).toBe(true));
});

describe("계산기 상태", () => {
  const student = { entry_type: "transfer" as const };
  const money = { netPaid: 200000, due: 200000 };

  it("toInput: 학기 수가 숫자가 아니거나 세칙이 필요한데 없으면 null, 오입금은 세칙 없이도 계산", () => {
    expect(toInput({ ...INITIAL_CALC, consumed: "x" }, student, money, DEFAULT_POLICY)).toBeNull();
    expect(toInput({ ...INITIAL_CALC, consumed: "21" }, student, money, DEFAULT_POLICY)).toBeNull();
    expect(toInput(INITIAL_CALC, student, money, null)).toBeNull();
    const over = toInput({ ...INITIAL_CALC, reason: "overpayment", consumed: "5", withinEarly: true }, student, money, null);
    expect(over).toMatchObject({ reason: "overpayment", consumedSemesters: 0, withinEarly: false, items: [], policy: null });
  });

  it("toInput: 입학 구분은 학생의 것, 물품은 세칙 목록의 단가와 입력한 수량", () => {
    const i = toInput({ ...INITIAL_CALC, consumed: "2", qty: { 과잠: "1", 없는물품: "3" } }, student, money, DEFAULT_POLICY);
    expect(i?.entryType).toBe("transfer");
    expect(i?.items).toEqual([{ name: "과잠", qty: 1, unit_cost: 50000 }]);
    expect(toInput({ ...INITIAL_CALC, qty: { 과잠: "0" } }, student, money, DEFAULT_POLICY)?.items).toEqual([]);
    expect(toInput({ ...INITIAL_CALC, qty: { 과잠: "101" } }, student, money, DEFAULT_POLICY)).toBeNull();
  });

  it("잘못된 물품 수량(101·1.5·글자)은 공제를 조용히 빼지 않고 계산 자체를 막는다. 0·빈 칸은 받지 않음", () => {
    const withQty = (v: string) => toInput({ ...INITIAL_CALC, qty: { 과잠: v } }, student, money, DEFAULT_POLICY);
    for (const bad of ["101", "1.5", "x", "-1"]) expect(withQty(bad)).toBeNull();
    expect(withQty("0")?.items).toEqual([]);
    expect(withQty("")?.items).toEqual([]);
    expect(withQty(" 2 ")?.items).toEqual([{ name: "과잠", qty: 2, unit_cost: 50000 }]);
  });

  it("물품 이름이 constructor·__proto__여도 상속된 값을 수량으로 읽지 않는다", () => {
    const pol = { ...DEFAULT_POLICY, personal_items: [{ name: "constructor", unit_cost: 1000 }, { name: "__proto__", unit_cost: 1000 }] };
    expect(toInput(INITIAL_CALC, student, money, pol)?.items).toEqual([]);
    expect(toInput({ ...INITIAL_CALC, qty: { constructor: "2" } }, student, money, pol)?.items).toEqual([{ name: "constructor", qty: 2, unit_cost: 1000 }]);
  });

  it("저장된 연결에서 상태를 되살린다", () => {
    const state = calcFromLink({
      reason: "transferred_out",
      consumed_semesters: 3,
      deducted_items: [{ name: "과잠", qty: 2, unit_cost: 50000 }],
      applied_rule_snapshot: { within_early_days: true },
    });
    expect(state).toEqual({ reason: "transferred_out", consumed: "3", withinEarly: true, qty: { 과잠: "2" } });
  });

  it("주소로 넘기고 받는다 (물품 이름에 :나 쉼표가 있어도 마지막 :가 수량)", () => {
    const s = { reason: "withdrawn" as const, consumed: "2", withinEarly: false, qty: { "과잠:XL": "1", "후드,큰것": "2", 모자: "0" } };
    const back = calcFromQuery(new URLSearchParams(calcToQuery(9, s)));
    expect(back).toEqual({ studentId: 9, state: { ...s, qty: { "과잠:XL": "1", "후드,큰것": "2" } } });
    expect(calcFromQuery(new URLSearchParams("refund_student=x&r=withdrawn"))).toBeNull();
    expect(calcFromQuery(new URLSearchParams("refund_student=3&r=bogus"))).toBeNull();
  });
});
