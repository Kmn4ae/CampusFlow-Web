// 학생회비 환불: the policy in force, the refund amount and the link the DB stores (set_refund_link). Pure functions.
// The DB checks shapes and ranges and never the arithmetic (20261219_refund_engine.sql), so the arithmetic lives here and
// is done in integers: a rate has at most 3 decimals, so rate × 1000 is a whole number and no float error can move an
// amount across a rounding step (200,000 × (1 − 0.7) is 60000.00000000001 in floats).
import type {
  DeductedItem,
  EntryType,
  FeePolicy,
  FeePolicyBody,
  RefundLinkInput,
  RefundReason,
} from "../types/ledger";
import type { FiscalYear } from "../types/org";

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  withdrawn: "자퇴",
  transferred_out: "전출·전과",
  admission_canceled: "입학 취소",
  overpayment: "오입금",
};
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = { regular: "일반", transfer: "편입" };

/** Our department's rules, offered by "기본 세칙 불러오기" in the editor. It is not in force until a request is approved. */
export const DEFAULT_POLICY: FeePolicyBody = {
  regular: { rates: [1, 0.7, 0.5, 0.35, 0.2, 0.1, 0] },
  transfer: { rates: [1, 0.7, 0.4, 0.15, 0] },
  early_days: 14,
  rounding_unit: 1000,
  personal_items: [{ name: "과잠", unit_cost: 50000 }],
};

/**
 * The policy in force for a refund of `year`: the newest version of the latest year up to that one (like
 * private.current_fee_policy). A policy of a year the caller does not know is of a later year (years are read
 * for every year the caller may see), so it is skipped.
 */
export function currentPolicy(policies: FeePolicy[], years: FiscalYear[], year: FiscalYear): FeePolicy | null {
  const yearNo = new Map(years.map((y) => [y.id, y.year]));
  let best: { p: FeePolicy; y: number } | null = null;
  for (const p of policies) {
    const y = yearNo.get(p.fiscal_year_id);
    if (y == null || y > year.year) continue;
    if (!best || y > best.y || (y === best.y && p.version > best.p.version)) best = { p, y };
  }
  return best?.p ?? null;
}

// ---- policy checks (mirror private.check_fee_policy, so the editor says what the DB would) ----

const isInt = (n: unknown, lo: number, hi: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi;
const decimals3 = (n: number) => Math.round(n * 1000) / 1000 === n;

/** 2..21 numbers in [0, 1] with at most 3 decimals, never rising. */
export function validRates(rates: unknown): rates is number[] {
  return (
    Array.isArray(rates) &&
    rates.length >= 2 &&
    rates.length <= 21 &&
    rates.every((r, i) => typeof r === "number" && r >= 0 && r <= 1 && decimals3(r) && (i === 0 || r <= rates[i - 1]))
  );
}

/** null = acceptable. The messages are the editor's; the DB checks the same things again. */
export function checkPolicy(p: FeePolicyBody): string | null {
  if (!validRates(p.regular.rates)) return "일반 요율표는 0~100% 사이 숫자 2~21개로, 뒤로 갈수록 오르지 않게 적어 주세요.";
  if (!validRates(p.transfer.rates)) return "편입 요율표는 0~100% 사이 숫자 2~21개로, 뒤로 갈수록 오르지 않게 적어 주세요.";
  if (!isInt(p.early_days, 0, 365)) return "신청 기한 일수는 0~365 사이 정수여야 합니다.";
  if (!isInt(p.rounding_unit, 1, 1_000_000)) return "절사 단위는 1~1,000,000 사이 정수여야 합니다.";
  if (p.personal_items.length > 20) return "개인 물품은 20개까지 등록할 수 있습니다.";
  const names = new Set<string>();
  for (const it of p.personal_items) {
    const name = it.name.trim();
    if (name === "" || [...it.name].length > 30) return "개인 물품 이름은 1~30자여야 합니다.";
    if (!isInt(it.unit_cost, 0, 10_000_000)) return "개인 물품 단가는 0~10,000,000원 사이 정수여야 합니다.";
    if (names.has(it.name)) return "같은 이름의 개인 물품이 두 번 있습니다.";
    names.add(it.name);
  }
  return null;
}

/** "100, 70, 50" (percent, one decimal at most) → rates [1, 0.7, 0.5]; error text when a value is unusable. */
export function parseRatesPercent(text: string): { rates: number[]; error: string | null } {
  const parts = text.split(/[\s,]+/).filter((x) => x !== "");
  const rates: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}(\.\d)?$/.test(part) || Number(part) > 100) return { rates: [], error: `'${part}'은(는) 0~100 사이 숫자(소수 한 자리까지)가 아닙니다.` };
    rates.push(Math.round(Number(part) * 10) / 1000);
  }
  return { rates, error: validRates(rates) ? null : "요율은 2~21개를 뒤로 갈수록 오르지 않게 적어 주세요." };
}

/** Rates as the editor shows them: percent, comma separated. */
export const ratesToPercent = (rates: number[]): string => rates.map((r) => String(Math.round(r * 1000) / 10)).join(", ");
/** The same for reading: "100%, 70%, 0%". */
export const ratesText = (rates: number[]): string => rates.map((r) => `${Math.round(r * 1000) / 10}%`).join(", ");

// ---- the refund ----

export interface RefundInput {
  reason: RefundReason;
  entryType: EntryType;
  consumedSemesters: number; // 등록한 학기 수, 0..20
  withinEarly: boolean; // applied within the policy's early_days: the rate is 100% (deductions still apply)
  items: DeductedItem[]; // personal items already received
  netPaid: number; // paid − refunded already
  due: number | null; // the cohort's fee; null = no standard yet
  policy: FeePolicyBody | null; // null only for an overpayment (it needs no rules)
}

export interface RefundResult {
  appliedRate: number; // 0..1, 3 decimals
  deductedTotal: number;
  calculatedAmount: number;
  basis: string[]; // the calculation, line by line, for the screen
}

export const deductedTotal = (items: DeductedItem[]): number => items.reduce((a, i) => a + i.qty * i.unit_cost, 0);
const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const pct = (r1000: number) => `${r1000 / 10}%`;

/** The rate in force for these inputs, in thousandths (a whole number). */
export function rateOf(input: RefundInput): number {
  if (input.reason === "overpayment" || input.withinEarly || !input.policy) return 1000;
  const rates = input.policy[input.entryType].rates;
  return Math.round(rates[Math.min(Math.max(input.consumedSemesters, 0), rates.length - 1)] * 1000);
}

export function calculateRefund(input: RefundInput): RefundResult {
  const { netPaid, due } = input;
  const items = deductedTotal(input.items);
  const paid = Math.max(0, netPaid);
  if (input.reason === "overpayment") {
    const amount = due != null ? Math.max(0, netPaid - due) : paid;
    return {
      appliedRate: 1,
      deductedTotal: 0,
      calculatedAmount: amount,
      basis: due != null ? [`순납부액 ${won(netPaid)} − 회비 기준 ${won(due)} = ${won(amount)}`] : [`회비 기준이 없어 순납부액 ${won(paid)} 전액`],
    };
  }
  const policy = input.policy;
  if (!policy) throw new Error("환불 세칙이 필요합니다.");
  const r = rateOf(input);
  const basis = [
    input.withinEarly
      ? `신청 기한(${policy.early_days}일) 이내: 환불율 100%`
      : `${input.consumedSemesters}학기 등록 · ${input.entryType === "transfer" ? "편입" : "일반"} 요율표: 환불율 ${pct(r)}`,
  ];
  if (r === 0) return { appliedRate: 0, deductedTotal: items, calculatedAmount: 0, basis: [...basis, "환불율 0%: 환불할 금액이 없습니다"] };
  // Thousandths of a won, so that nothing is a fraction until the rounding step
  let raw1000: number;
  if (due != null) {
    // What the student owes for the time used is the standard less the received items (counted once), at the unused share
    const netStandard = Math.max(0, due - items);
    raw1000 = netPaid * 1000 - netStandard * (1000 - r) - items * 1000;
    basis.push(`순납부액 ${won(netPaid)} − (회비 기준 ${won(due)} − 수령 물품 ${won(items)}) × ${pct(1000 - r)} − 수령 물품 ${won(items)}`);
  } else {
    raw1000 = (netPaid - items) * r;
    basis.push(`(순납부액 ${won(netPaid)} − 수령 물품 ${won(items)}) × ${pct(r)} (회비 기준 없음)`);
  }
  const unit = policy.rounding_unit;
  const rounded = Math.floor(Math.max(0, raw1000) / (unit * 1000)) * unit;
  const amount = Math.min(paid, rounded);
  basis.push(`${won(unit)} 단위로 내림${amount < rounded ? ", 순납부액을 넘을 수 없음" : ""}: ${won(amount)}`);
  return { appliedRate: r / 1000, deductedTotal: items, calculatedAmount: amount, basis };
}

// ---- the link the DB stores ----

/**
 * The flat snapshot (≤ 20 keys named a-z and _; numbers, flags, a rate list, and the two texts reason and entry_type).
 * `reason` here is only the adjustment's reason: the DB takes any non-blank one as the explanation for an amount
 * that differs from the calculation, so the refund's own reason (withdrawn …) lives in the link's `reason` only.
 */
export function buildSnapshot(input: RefundInput, result: RefundResult, adjustment: string): RefundLinkInput["applied_rule_snapshot"] {
  const snap: RefundLinkInput["applied_rule_snapshot"] = {
    applied_rate: result.appliedRate,
    net_paid: input.netPaid,
    deducted_total: result.deductedTotal,
    entry_type: input.entryType,
  };
  if (input.due != null) snap.due = input.due;
  const policy = input.policy;
  if (input.reason !== "overpayment" && policy) {
    // An overpayment uses no rules: nothing of the policy is recorded for it
    snap.consumed_semesters = input.consumedSemesters;
    snap.rounding_unit = policy.rounding_unit;
    snap.early_days = policy.early_days;
    snap.within_early_days = input.withinEarly;
    snap.rates = policy[input.entryType].rates;
  }
  const text = adjustment.trim();
  if (text !== "") snap.reason = text;
  return snap;
}

export const MAX_ADJUST_REASON = 200;

export function buildLink(args: {
  studentId: number;
  policyId: number | null;
  input: RefundInput;
  result: RefundResult;
  adjustment: string;
}): RefundLinkInput {
  const { input, result } = args;
  const link: RefundLinkInput = {
    student_id: args.studentId,
    reason: input.reason,
    consumed_semesters: input.consumedSemesters,
    deducted_items: input.reason === "overpayment" ? [] : input.items,
    applied_rate: result.appliedRate,
    calculated_amount: result.calculatedAmount,
    applied_rule_snapshot: buildSnapshot(input, result, args.adjustment),
  };
  if (args.policyId != null) link.policy_id = args.policyId;
  return link;
}

/** The DB's snapshot rule, for tests and for a last look before sending: null = acceptable. */
export function snapshotError(snap: Record<string, unknown>): string | null {
  const keys = Object.keys(snap);
  if (keys.length > 20) return "too many keys";
  for (const k of keys) {
    const v = snap[k];
    if (!/^[a-z_]{1,30}$/.test(k)) return `key ${k}`;
    if (k === "reason") {
      if (typeof v !== "string" || [...v].length > 200) return "reason";
    } else if (k === "entry_type") {
      if (v !== "regular" && v !== "transfer") return "entry_type";
    } else if (typeof v !== "number" && typeof v !== "boolean" && !validRates(v)) return `value of ${k}`;
  }
  return null;
}

/** An amount other than the calculated one needs a written reason (DB: set_refund_link). */
export const needsAdjustment = (amount: number, calculated: number): boolean => amount !== calculated;

/** A refund without a calculation: no policy is in force, so the amount is the officer's, with the reason it needs. */
export function buildManualLink(args: {
  studentId: number;
  reason: RefundReason;
  consumedSemesters: number;
  netPaid: number;
  entryType: EntryType;
  adjustment: string;
}): RefundLinkInput {
  const snap: RefundLinkInput["applied_rule_snapshot"] = { applied_rate: 0, net_paid: args.netPaid, entry_type: args.entryType, manual: true };
  if (args.adjustment.trim() !== "") snap.reason = args.adjustment.trim();
  return {
    student_id: args.studentId,
    reason: args.reason,
    consumed_semesters: args.consumedSemesters,
    deducted_items: [],
    applied_rate: 0,
    calculated_amount: 0,
    applied_rule_snapshot: snap,
  };
}

// ---- the calculator's form state (shared by the fee settings page and the refund form) ----

export interface CalcState {
  reason: RefundReason;
  consumed: string; // 등록한 학기 수 as typed
  withinEarly: boolean;
  qty: Record<string, string>; // personal item name → quantity as typed
}
export const INITIAL_CALC: CalcState = { reason: "withdrawn", consumed: "0", withinEarly: false, qty: {} };

export const parseCount = (text: string, lo: number, hi: number): number | null => {
  const t = text.trim();
  return /^\d{1,3}$/.test(t) && Number(t) >= lo && Number(t) <= hi ? Number(t) : null;
};

// Own properties only: a policy item may be named "constructor"
const typed = (state: CalcState, name: string): string => (Object.hasOwn(state.qty, name) ? state.qty[name].trim() : "");

/** The items received, from the policy's list and the typed quantities (0 or blank = not received). */
export function itemsOf(state: CalcState, policy: FeePolicyBody | null): DeductedItem[] {
  return (policy?.personal_items ?? []).flatMap((it) => {
    const qty = parseCount(typed(state, it.name), 1, 100);
    return qty == null ? [] : [{ name: it.name, qty, unit_cost: it.unit_cost }];
  });
}

/** A quantity that is neither blank, 0 nor a whole number 1..100 would silently drop its deduction: the calculation must not run. */
export const badQuantity = (state: CalcState, policy: FeePolicyBody | null): boolean =>
  (policy?.personal_items ?? []).some((it) => {
    const t = typed(state, it.name);
    return t !== "" && t !== "0" && parseCount(t, 1, 100) == null;
  });

/** The calculation's input; null while something is missing: the semesters or a quantity are not valid, or the reason needs a policy and none is in force. */
export function toInput(
  state: CalcState,
  student: { entry_type: EntryType },
  money: { netPaid: number; due: number | null },
  policy: FeePolicyBody | null,
): RefundInput | null {
  const consumed = parseCount(state.consumed, 0, 20);
  // An overpayment uses neither the semesters nor the rules
  if (state.reason !== "overpayment" && (consumed == null || !policy || badQuantity(state, policy))) return null;
  return {
    reason: state.reason,
    entryType: student.entry_type,
    consumedSemesters: state.reason === "overpayment" ? 0 : consumed!,
    withinEarly: state.reason !== "overpayment" && state.withinEarly,
    items: state.reason === "overpayment" ? [] : itemsOf(state, policy),
    netPaid: money.netPaid,
    due: money.due,
    policy,
  };
}

/** The state a saved refund started from (editing a draft, correcting an approved refund). */
export function calcFromLink(link: {
  reason: RefundReason;
  consumed_semesters: number;
  deducted_items: DeductedItem[];
  applied_rule_snapshot: Record<string, unknown>;
}): CalcState {
  return {
    reason: link.reason,
    consumed: String(link.consumed_semesters),
    withinEarly: link.applied_rule_snapshot.within_early_days === true,
    qty: Object.fromEntries(link.deducted_items.map((i) => [i.name, String(i.qty)])),
  };
}

/** The fee settings page hands its calculation to the form in the address: ?refund_student=7&r=withdrawn&n=2&e=1&i=과잠:1 (one i per item). */
export function calcToQuery(studentId: number, s: CalcState): string {
  const q = new URLSearchParams({ refund_student: String(studentId), r: s.reason, n: s.consumed, e: s.withinEarly ? "1" : "0" });
  const items = Object.entries(s.qty).filter(([, v]) => parseCount(v, 1, 100) != null);
  for (const [k, v] of items) q.append("i", `${k}:${v}`); // one parameter per item: an item name may hold a comma
  return q.toString();
}

export function calcFromQuery(q: URLSearchParams): { studentId: number; state: CalcState } | null {
  const id = Number(q.get("refund_student"));
  const reason = q.get("r") as RefundReason | null;
  if (!Number.isInteger(id) || id <= 0 || !reason || !(reason in REFUND_REASON_LABELS)) return null;
  const qty: Record<string, string> = {};
  for (const part of q.getAll("i")) {
    const at = part.lastIndexOf(":");
    if (at > 0) qty[part.slice(0, at)] = part.slice(at + 1);
  }
  return { studentId: id, state: { reason, consumed: q.get("n") ?? "0", withinEarly: q.get("e") === "1", qty } };
}
