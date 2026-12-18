// 행사 참가비: which fee a participant owes, what they have paid and how a deposit is split. Pure functions; the DB
// checks everything again (add_event_participants, set_event_payments, the event_fee request).
import { MAX_AMOUNT } from "./ledgerFormat";
import type { StudentFee } from "./fees";
import type { EventFee, EventFeeKind, EventParticipant, EventPayment, Student } from "../types/ledger";

export const MAX_EVENT_LINKS = 100;

/**
 * Which student fee applies: 학생회비 paid in full (paid ≥ the cohort's fee) → student_paid, anything else →
 * student_unpaid: a partial payment, a cohort with no fee standard yet, and any 학적 status alike. Judged on the payments
 * as they are now, so a student who paid the unpaid fee and completed the 학생회비 later reads as paid.
 */
export function studentFeeKind(fee: StudentFee | undefined): "student_paid" | "student_unpaid" {
  return fee?.due != null && fee.paid >= fee.due ? "student_paid" : "student_unpaid";
}

/** Paid per participant: links of approved deposits (approvedIds), leaving out one transaction (the row a correction replaces). */
export function eventPaid(payments: EventPayment[], approvedIds: Set<number>, excludeTx: number | null = null): Map<number, number> {
  const paid = new Map<number, number>();
  for (const p of payments) {
    if (p.transaction_id !== excludeTx && approvedIds.has(p.transaction_id)) {
      paid.set(p.participant_id, (paid.get(p.participant_id) ?? 0) + p.amount);
    }
  }
  return paid;
}

export type EventPayState = "no_fee" | "waived" | "unpaid" | "partial" | "paid" | "diff";
export const EVENT_PAY_STATE_LABELS: Record<EventPayState, string> = {
  no_fee: "참가비 기준 없음",
  waived: "면제",
  unpaid: "미납",
  partial: "부분 납부",
  paid: "완납",
  // Paid more than the standard now in force (e.g. the unpaid fee, then the 학생회비 completed). Event fees are not refunded.
  diff: "완납(차액 발생)",
};

export interface ParticipantView {
  participant: EventParticipant;
  label: string; // "학번 이름" for a student, the name otherwise
  feeKind: EventFeeKind;
  noCohortFee: boolean; // a student whose 학번 has no 학생회비 standard: treated as unpaid, flagged on screen
  due: number | null; // the standard of feeKind, null = none set for this event
  paid: number;
  state: EventPayState;
}

export function payState(due: number | null, paid: number): EventPayState {
  if (due == null) return "no_fee";
  if (paid > due) return "diff";
  if (paid === due) return due === 0 ? "waived" : "paid";
  return paid > 0 ? "partial" : "unpaid";
}

/** Each participant of an event with the fee that applies to them and where they stand. */
export function participantViews(
  participants: EventParticipant[],
  students: Map<number, Student>,
  studentFees: Map<number, StudentFee>,
  eventFees: EventFee[],
  paid: Map<number, number>,
): ParticipantView[] {
  const standard = new Map(eventFees.map((f) => [`${f.event_id}:${f.participant_kind}`, f.amount]));
  return participants.map((p) => {
    const student = p.student_id == null ? undefined : students.get(p.student_id);
    const fee = p.student_id == null ? undefined : studentFees.get(p.student_id);
    const feeKind: EventFeeKind = p.kind === "student" ? studentFeeKind(fee) : p.kind;
    const due = standard.get(`${p.event_id}:${feeKind}`) ?? null;
    const amount = paid.get(p.id) ?? 0;
    return {
      participant: p,
      label: p.kind === "student" ? (student ? `${student.student_no} ${student.name}` : `학생 #${p.student_id}`) : (p.name ?? ""),
      feeKind,
      noCohortFee: p.kind === "student" && fee?.due == null,
      due,
      paid: amount,
      state: payState(due, amount),
    };
  });
}

export interface EventSummary {
  count: number;
  due: number; // 받을 금액: the standards of those that have one
  paid: number;
  outstanding: number; // 미납액: what is still short, never negative
  unpaidCount: number; // 미납 or 부분 납부
}

/** Totals for one event. There is no refund figure: event fees are not given back, a surplus is only shown per person. */
export function eventSummary(views: ParticipantView[]): EventSummary {
  const sum: EventSummary = { count: views.length, due: 0, paid: 0, outstanding: 0, unpaidCount: 0 };
  for (const v of views) {
    sum.paid += v.paid;
    if (v.due != null) {
      sum.due += v.due;
      sum.outstanding += Math.max(v.due - v.paid, 0);
    }
    if (v.state === "unpaid" || v.state === "partial") sum.unpaidCount++;
  }
  return sum;
}

export interface EventPaymentCheck {
  status: "no_fee" | "match" | "short" | "over";
  due: number | null;
  after: number;
  diff: number; // positive shortage for "short", positive surplus for "over"
}

/** A deposit amount against the standard, on top of what the participant has paid already. */
export function checkEventPayment(due: number | null, paid: number, add: number): EventPaymentCheck {
  const after = paid + add;
  if (due == null) return { status: "no_fee", due, after, diff: 0 };
  if (after === due) return { status: "match", due, after, diff: 0 };
  return after < due ? { status: "short", due, after, diff: due - after } : { status: "over", due, after, diff: after - due };
}

/** One participant link in the form; the amount stays the typed text until saved. */
export interface EventLinkDraft {
  participant_id: number;
  amount: string;
}

/** The links as set_event_payments takes them, or a Korean message when an amount, the count or the sum is wrong. */
export function checkEventLinks(links: EventLinkDraft[], txAmount: number | null): { error: string | null; sum: number } {
  let sum = 0;
  for (const l of links) {
    const n = /^\d+$/.test(l.amount) ? Number(l.amount) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > MAX_AMOUNT) return { error: "참가자별 금액은 1원 이상 1억 원 이하의 정수로 적어 주세요.", sum };
    sum += n;
  }
  if (links.length > MAX_EVENT_LINKS) return { error: `연결할 참가자는 ${MAX_EVENT_LINKS}명까지입니다.`, sum };
  if (txAmount != null && sum > txAmount) return { error: "연결한 금액의 합이 거래 금액보다 큽니다.", sum };
  return { error: null, sum };
}

/** A fee typed in the standards table: a whole number of won, 0 (면제) allowed. */
export function parseFeeAmount(text: string): { value: number | null; error: string | null } {
  const t = text.replace(/[,\s원]/g, "");
  if (!/^\d{1,9}$/.test(t) || Number(t) > MAX_AMOUNT) return { value: null, error: "참가비는 0원 이상 1억 원 이하의 정수로 적어 주세요." };
  return { value: Number(t), error: null };
}

export const MAX_PARTICIPANT_NAME = 50;
