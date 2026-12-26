// 학생회비: per-student payment state, the roster merge preview and the summary. Pure functions; the DB checks
// everything again (import_roster, set_payment_links, the legacy_payments request).
import { MAX_AMOUNT, formatWon } from "./ledgerFormat";
import type { ChangeRequest, CohortFee, FeeData, LegacyBasis, RefundEntry, RosterRow, Student, StudentPayment, StudentRefund, StudentStatus, Transaction } from "../types/ledger";

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  enrolled: "재학",
  leave: "휴학",
  graduated: "졸업",
  withdrawn: "제적·자퇴",
  transferred_out: "전출·전과",
  unknown: "상태 확인 필요",
};

export const BASIS_LABELS: Record<LegacyBasis, string> = { excel: "기존 엑셀", bank: "통장 내역", none: "근거 없음(초기 조정)" };

export type PayState = "no_fee" | "unpaid" | "partial" | "paid" | "over";
export const PAY_STATE_LABELS: Record<PayState, string> = {
  no_fee: "회비 기준 없음",
  unpaid: "미납",
  partial: "부분 납부",
  paid: "완납",
  over: "초과 납부",
};

export interface StudentFee {
  due: number | null; // the cohort's fee; null = no fee set for that cohort yet (not 0: nobody is 완납 by default)
  paid: number; // 순납부액: deposits and past payments minus the refunds already approved
  refunded: number; // of that, what was paid back
  state: PayState;
}

/** Students who owe the fee; unknown (상태 확인 필요) is reported on its own line. */
const OWES = (s: StudentStatus) => s === "enrolled" || s === "leave";

/** What students got back: one entry per refund whose transaction is an approved record (entries: loadFeeData's refundEntries). */
export interface RefundAmount {
  student_id: number;
  amount: number;
}

/** excludeTx: the approved original that a correction in progress replaces; its refund stops counting once the correction is approved. */
export function countedRefunds(refunds: StudentRefund[], entries: Pick<Transaction, "id" | "amount">[], excludeTx: number | null = null): RefundAmount[] {
  const amount = new Map(entries.map((e) => [e.id, e.amount]));
  return refunds.flatMap((r) => (r.transaction_id !== excludeTx && amount.has(r.transaction_id) ? [{ student_id: r.student_id, amount: amount.get(r.transaction_id)! }] : []));
}

/** The students a 학생회비 or 환불 transaction is linked to: "홍길동(2024000001) 외 2명", '' when it has none. */
export function linkedStudents(data: Pick<FeeData, "students" | "payments" | "refunds">, txId: number): string {
  const ids = [...data.payments, ...data.refunds].filter((l) => l.transaction_id === txId).map((l) => l.student_id);
  const first = data.students.find((s) => s.id === ids[0]);
  return first ? `${first.name}(${first.student_no})${ids.length > 1 ? ` 외 ${ids.length - 1}명` : ""}` : "";
}

export const REFUNDS_UNREAD = "이 학생의 다른 환불이 있는지 확인하지 못했습니다. 이미 송금한 환불이 없는지 장부에서 확인해 주세요.";

/**
 * What to say of a student's refunds that the paid amount does not show; null = there are none. A refund needs a document
 * before it is submitted, so the money may be gone already, for a rejected one too. `self`: the row being written.
 * A correction of the student's own approved refund counts only for what it adds: the rest is in the paid amount.
 */
export function openRefundWarning(data: Pick<FeeData, "refunds" | "refundEntries" | "openRefunds">, studentId: number, self: number | null = null): string | null {
  const studentOf = new Map(data.refunds.map((r) => [r.transaction_id, r.student_id]));
  const counted = new Map(data.refundEntries.map((e) => [e.id, e.amount]));
  const mine = data.openRefunds
    .filter((t) => t.id !== self && studentOf.get(t.id) === studentId)
    .map((t) => ({ ...t, amount: t.amount - (t.replaces_id != null && studentOf.get(t.replaces_id) === studentId ? (counted.get(t.replaces_id) ?? 0) : 0) }))
    .filter((t) => t.amount > 0);
  if (mine.length === 0) return null;
  const total = (rows: RefundEntry[]) => formatWon(rows.reduce((a, t) => a + t.amount, 0));
  const rejected = mine.filter((t) => t.status === "rejected");
  const waiting = mine.filter((t) => t.status !== "rejected");
  const drafts = waiting.filter((t) => t.status === "draft").length;
  return [
    waiting.length > 0 && `승인 대기 중인 환불 ${waiting.length}건 (총 ${total(waiting)}${drafts > 0 ? `, 임시저장 ${drafts}건 포함` : ""})이 있습니다. 이미 송금했는지 확인해 주세요.`,
    rejected.length > 0 && `반려된 환불 ${rejected.length}건 (총 ${total(rejected)})${waiting.length > 0 ? "도 있습니다." : "이 있습니다. 이미 송금했는지 확인해 주세요."}`,
    `거래 번호: ${mine.map((t) => `#${t.id}`).join(", ")}`, // the ledger names no student: without it the row is hard to find
  ]
    .filter(Boolean)
    .join(" ");
}

/** paid = legacy rows + links of approved deposits (approvedIds: ids of listFeeEntries) − approved refunds (refundAmounts). */
export function studentFees(
  students: Student[],
  fees: CohortFee[],
  payments: StudentPayment[],
  approvedIds: Set<number>,
  refundAmounts: RefundAmount[] = [],
): Map<number, StudentFee> {
  const feeOf = new Map(fees.map((f) => [f.cohort, f.amount]));
  const paid = new Map<number, number>();
  for (const p of payments) {
    if (p.source === "legacy" || (p.transaction_id != null && approvedIds.has(p.transaction_id))) {
      paid.set(p.student_id, (paid.get(p.student_id) ?? 0) + p.amount);
    }
  }
  const refunded = new Map<number, number>();
  for (const r of refundAmounts) refunded.set(r.student_id, (refunded.get(r.student_id) ?? 0) + r.amount);
  const out = new Map<number, StudentFee>();
  for (const s of students) {
    const due = feeOf.get(s.cohort) ?? null;
    const back = refunded.get(s.id) ?? 0;
    const p = (paid.get(s.id) ?? 0) - back;
    const state: PayState =
      due == null ? "no_fee" : p <= 0 ? "unpaid" : p < due ? "partial" : p === due ? "paid" : "over";
    out.set(s.id, { due, paid: p, refunded: back, state });
  }
  return out;
}

/** What is still owed (0 when paid up or over), null when the cohort has no fee. */
export const remaining = (f: StudentFee | undefined): number | null => (f?.due == null ? null : Math.max(f.due - f.paid, 0));

/** Parse a cohort year typed as 2 digits ("23" → 2023) or 4 digits ("2023" → 2023), valid in 2000..2100. */
export function parseCohortInput(text: string): number | null {
  const s = text.trim();
  if (/^\d{2}$/.test(s)) return 2000 + Number(s);
  if (/^\d{4}$/.test(s)) {
    const n = Number(s);
    return n >= 2000 && n <= 2100 ? n : null;
  }
  return null;
}

/** Human-readable cohort year label (e.g. "2023년도"). */
export const cohortLabel = (cohort: number): string => `${cohort}년도`;

export interface PaymentCheck {
  status: "no_fee" | "match" | "short" | "over";
  due: number | null;
  after: number;
  diff: number; // positive shortage for "short", positive excess for "over", 0 otherwise
}

/** Compare a student's paid total (including an in-progress deposit amount) against their cohort's fee. */
export function checkPaymentAgainstCohort(fee: Pick<StudentFee, "due" | "paid" | "state"> | undefined, addAmount: number): PaymentCheck {
  const after = (fee?.paid ?? 0) + addAmount;
  const due = fee?.due ?? null;
  if (due == null) return { status: "no_fee", due: null, after, diff: 0 };
  if (after === due) return { status: "match", due, after, diff: 0 };
  if (after < due) return { status: "short", due, after, diff: due - after };
  return { status: "over", due, after, diff: after - due };
}

export interface FeeSummary {
  due: number; // 받아야 할 금액: 재학·휴학 students' fees
  received: number; // 받은 금액 from them, also from those whose cohort has no fee yet
  outstanding: number; // 미수금
  unknownCount: number; // 상태 확인 필요 students, outside the sums above
  unknownOutstanding: number;
  noFeeCount: number; // 재학·휴학 students whose cohort has no fee yet
  refund: number; // 돌려줄 금액: paid beyond the fee, any status
  unlinked: number; // 미연결 입금: approved 학생회비 deposits not yet split between students
}

export function feeSummary(
  students: Student[],
  fees: Map<number, StudentFee>,
  entries: Pick<Transaction, "id" | "amount">[],
  payments: StudentPayment[],
): FeeSummary {
  const sum: FeeSummary = { due: 0, received: 0, outstanding: 0, unknownCount: 0, unknownOutstanding: 0, noFeeCount: 0, refund: 0, unlinked: 0 };
  for (const s of students) {
    const f = fees.get(s.id);
    if (!f) continue;
    if (f.due != null) sum.refund += Math.max(f.paid - f.due, 0);
    if (s.status === "unknown") {
      sum.unknownCount++;
      sum.unknownOutstanding += remaining(f) ?? 0;
    } else if (OWES(s.status)) {
      sum.received += f.paid;
      if (f.due == null) sum.noFeeCount++;
      else {
        sum.due += f.due;
        sum.outstanding += remaining(f)!;
      }
    }
  }
  const linked = new Map<number, number>();
  for (const p of payments) {
    if (p.source === "ledger" && p.transaction_id != null) linked.set(p.transaction_id, (linked.get(p.transaction_id) ?? 0) + p.amount);
  }
  for (const e of entries) sum.unlinked += Math.max(e.amount - (linked.get(e.id) ?? 0), 0);
  return sum;
}

export interface RosterAlerts {
  total: number;
  unpaid: number; // 미납: 재학·휴학 students with a fee standard and nothing paid
  mismatch: number; // 금액 불일치 (isMismatch)
  unknown: number; // 상태 확인 필요
}

/** 금액 불일치: partial or over (any status), except a leaver who was refunded: short of the fee by design. One rule for the count and the filter. */
export const isMismatch = (s: Student, f: StudentFee | undefined): boolean =>
  (f?.state === "partial" || f?.state === "over") && !(f.refunded > 0 && !OWES(s.status));

/** Head counts for the dashboard and the students page; amounts live on the fee settings page (feeSummary). */
export function rosterAlerts(students: Student[], fees: Map<number, StudentFee>): RosterAlerts {
  const out: RosterAlerts = { total: students.length, unpaid: 0, mismatch: 0, unknown: 0 };
  for (const s of students) {
    const state = fees.get(s.id)?.state;
    if (s.status === "unknown") out.unknown++;
    if (isMismatch(s, fees.get(s.id))) out.mismatch++;
    if (state === "unpaid" && OWES(s.status)) out.unpaid++;
  }
  return out;
}

// ---- 명단 올리기 (mirrors import_roster: the same file gives the same result there) ----

export const STUDENT_NO = /^[0-9]{4,15}$/;
export const MAX_ROSTER_ROWS = 5000;

/** 회비 기준 연도 of a new 학번: its leading 4-digit year (2023… → 2023, the short 학번 "23" being digits 3~4), or 20 + the leading 2 digits. */
export const cohortOf = (studentNo: string, digits: 2 | 4 = 4): number =>
  digits === 4 ? Number(studentNo.slice(0, 4)) : 2000 + Number(studentNo.slice(0, 2));

/** First guess for a status value of the department's file; the screen lets the user change each mapping. */
export function guessStatus(value: string): StudentStatus {
  if (value.includes("재학")) return "enrolled";
  if (value.includes("휴학")) return "leave";
  if (value.includes("졸업")) return "graduated";
  if (/제적|자퇴|퇴학/.test(value)) return "withdrawn";
  if (/전출|전과/.test(value)) return "transferred_out";
  return "unknown";
}

export interface RosterPreview {
  errors: string[]; // "N번째 줄: …" (N counts the rows sent, header excluded); any error blocks 반영
  added: RosterRow[];
  changed: { student: Student; row: RosterRow }[]; // name or status differs
  unknown: Student[]; // 재학·휴학 students missing from the file
}

export function previewRoster(current: Student[], rows: RosterRow[], digits: 2 | 4): RosterPreview {
  const errors: string[] = [];
  if (rows.length === 0 || rows.length > MAX_ROSTER_ROWS) errors.push(`명단은 1~${MAX_ROSTER_ROWS}명이어야 합니다.`);
  const byNo = new Map(current.map((s) => [s.student_no, s]));
  const seen = new Set<string>();
  const added: RosterRow[] = [];
  const changed: RosterPreview["changed"] = [];
  rows.forEach((r, i) => {
    const line = `${i + 1}번째 줄`;
    const known = byNo.get(r.student_no);
    if (!STUDENT_NO.test(r.student_no)) errors.push(`${line}: 학번은 숫자 4~15자리여야 합니다.`);
    else if (seen.has(r.student_no)) errors.push(`${line}: 학번이 앞줄과 겹칩니다.`);
    else if (!known && digits === 4 && (cohortOf(r.student_no, 4) < 2000 || cohortOf(r.student_no, 4) > 2100)) {
      errors.push(`${line}: 학번에서 입학년도(2000~2100)를 읽을 수 없습니다.`);
    }
    const len = [...r.name].length;
    if (len < 1 || len > 50) errors.push(`${line}: 이름은 1~50자여야 합니다.`);
    seen.add(r.student_no);
    if (!known) added.push(r);
    else if (known.name !== r.name || known.status !== r.status) changed.push({ student: known, row: r });
  });
  const unknown = current.filter((s) => OWES(s.status) && !seen.has(s.student_no));
  return { errors, added, changed, unknown };
}

/** Everybody's fee, from one reading of loadFeeData. */
export const feesOf = (d: FeeData): Map<number, StudentFee> =>
  studentFees(d.students, d.fees, d.payments, new Set(d.entries.map((e) => e.id)), countedRefunds(d.refunds, d.refundEntries));

// ---- 과거 납부 가져오기 (a legacy_payments request) ----

export interface LegacyRow {
  student_id: number;
  amount: number;
  basis: LegacyBasis;
}

export interface LegacyMismatch {
  student: Student;
  amount: number;
  due: number | null;
  diff: number | null; // amount - due (negative = short, positive = over), null when no cohort fee
}

/** The students in requests that are not decided yet: what those add is in nobody's paid amount. */
export const waitingLegacy = (requests: ChangeRequest[]): Set<number> =>
  new Set(
    requests
      .filter((r) => r.kind === "legacy_payments" && (r.status === "confirming" || r.status === "approving"))
      .flatMap((r) => (r.payload.rows as LegacyRow[]).map((x) => x.student_id)),
  );

/** Pasted 학번 + 금액 (blank = that cohort's fee) → request rows; any error blocks the request. */
export function previewLegacy(
  students: Student[],
  fees: CohortFee[],
  input: { student_no: string; amount: string }[],
  basis: LegacyBasis,
): { rows: LegacyRow[]; errors: string[]; mismatches: LegacyMismatch[] } {
  const errors: string[] = [];
  if (input.length === 0 || input.length > MAX_ROSTER_ROWS) errors.push(`과거 납부 목록은 1~${MAX_ROSTER_ROWS}명이어야 합니다.`);
  const byNo = new Map(students.map((s) => [s.student_no, s]));
  const feeOf = new Map(fees.map((f) => [f.cohort, f.amount]));
  const seen = new Set<number>();
  const rows: LegacyRow[] = [];
  const mismatches: LegacyMismatch[] = [];
  input.forEach((r, i) => {
    const line = `${i + 1}번째 줄`;
    const s = byNo.get(r.student_no);
    if (!s) return void errors.push(`${line}: 명단에 없는 학번입니다.`);
    if (seen.has(s.id)) return void errors.push(`${line}: 같은 학생이 앞줄에 있습니다.`);
    seen.add(s.id);
    const text = r.amount.replace(/[,\s원]/g, "");
    const due = feeOf.get(s.cohort) ?? null;
    const amount = text === "" ? due : /^-?\d+$/.test(text) ? Number(text) : NaN;
    if (amount == null) return void errors.push(`${line}: 금액이 비어 있고 ${cohortLabel(s.cohort)} 회비 기준도 없습니다.`);
    if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > MAX_AMOUNT) {
      return void errors.push(`${line}: 금액은 0이 아닌 정수(1억 원 이하)여야 합니다.`);
    }
    rows.push({ student_id: s.id, amount, basis });
    if (due == null || amount !== due) {
      mismatches.push({ student: s, amount, due, diff: due == null ? null : amount - due });
    }
  });
  return { rows, errors, mismatches };
}
