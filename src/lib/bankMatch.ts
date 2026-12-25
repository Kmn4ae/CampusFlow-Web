// 입금 → 학생: which student a bank deposit most likely belongs to. Pure; nothing is stored. The DB checks every
// step again (set_payment_links, submit_transaction, link_bank_row), this only decides what the screen proposes.
import { kstDate, suggestions } from "./bank";
import { PAY_STATE_LABELS, STUDENT_STATUS_LABELS, countedRefunds, studentFees, type StudentFee } from "./fees";
import { formatWon } from "./ledgerFormat";
import type { BankRow } from "../types/bank";
import type { FeeData, Student, Transaction } from "../types/ledger";

export interface DepositCandidate {
  student: Student;
  due: number | null; // the cohort's fee
  /** Submitted transactions of this very student and amount that no bank row is paired with yet (for example after
   * a failed pairing): nothing may be created again for this student, the row is paired with one of them instead. */
  existing: Transaction[];
}

export interface DepositMatch {
  row: BankRow;
  /** sure: one student by name + 학번, the amount is exactly the fee, nothing paid yet. Everything else is review. */
  kind: "sure" | "review";
  candidates: DepositCandidate[]; // one for sure; for review the students to choose from
  reason: string; // why it needs a look, '' for sure
  /** The candidates are different people who paid in one deposit: it is never made for one of them. */
  combined: boolean;
}

const COMBINED = "여러 학생의 합산 입금으로 보입니다. '거래 작성'에서 학생별로 나누어 연결해 주세요.";

const squash = (s: string) => s.replace(/\s+/g, "");

/** A student with the squashed name and the last three digits worked out once, not once per deposit. */
interface Prepared {
  s: Student;
  name: string;
  tail: string;
}

/** `name` directly followed by `digits` (spaces anywhere are ignored by squash), with no further digit and no letter before the name ("김민수001" is not 민수). */
function hasNameDigits(text: string, name: string, digits: string): boolean {
  const key = name + digits;
  for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
    if (!/\d/.test(text[i + key.length] ?? "") && !/[가-힣a-zA-Z]/.test(text[i - 1] ?? "")) return true;
  }
  return false;
}

/** The whole 학번 written on its own, with no digit on either side. */
function hasNumber(text: string, no: string): boolean {
  for (let i = text.indexOf(no); i >= 0; i = text.indexOf(no, i + 1)) {
    if (!/\d/.test(text[i - 1] ?? "") && !/\d/.test(text[i + no.length] ?? "")) return true;
  }
  return false;
}

/** shortcut: 이름이 다른 낱말 안에 들어 있어도 일치로 본다(이름만 일치는 항상 확인 필요라 해가 없음), 오탐이 많으면 낱말 경계를 본다. */
function matchStudents(texts: string[], students: Prepared[]): { exact: Student[]; byName: Student[] } {
  const exact: Student[] = [];
  const byName: Student[] = [];
  for (const { s, name, tail } of students) {
    if (texts.some((t) => hasNumber(t, s.student_no) || (name.length >= 2 && (hasNameDigits(t, name, s.student_no) || hasNameDigits(t, name, tail))))) exact.push(s);
    else if (name.length < 2) continue;
    else if (texts.some((t) => t.includes(name))) byName.push(s);
  }
  return { exact, byName };
}

/** Which of these names the texts hold on their own: one that only stands inside a longer one ("김민" in "김민수") is not there. */
function separateNames(texts: string[], students: Student[]): Set<string> {
  const names = [...new Set(students.map((s) => squash(s.name)))].filter((n) => n.length >= 2).sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  let rest = texts;
  for (const name of names) {
    if (!rest.some((t) => t.includes(name))) continue;
    found.add(name);
    rest = rest.map((t) => t.split(name).join(" "));
  }
  return found;
}

/**
 * Deposits of the year (inside starts_on..ends_on) that no transaction is paired with yet, sorted oldest first.
 * Deposits that mention no student are left out: they are not 학생회비 (interest, grants, donations) and go through
 * the normal income flow plus 거래 찾기.
 */
export function matchDeposits(
  rows: BankRow[],
  txs: Transaction[],
  data: FeeData,
  year: { starts_on: string; ends_on: string },
): DepositMatch[] {
  const approved = new Set(data.entries.map((e) => e.id));
  const fees = studentFees(data.students, data.fees, data.payments, approved, countedRefunds(data.refunds, data.refundEntries));
  const status = new Map(txs.map((t) => [t.id, t.status]));
  // Students with a submitted but not yet approved payment: not counted as paid, but a second deposit is suspicious
  const waiting = new Set(
    data.payments
      .filter((p) => p.source === "ledger" && p.transaction_id != null && ["confirming", "approving"].includes(status.get(p.transaction_id) ?? ""))
      .map((p) => p.student_id),
  );
  const linkedTx = new Set(rows.flatMap((r) => (r.transaction_id == null ? [] : [r.transaction_id])));
  // One pass over the payments and the transactions; the per-deposit work below only looks things up
  const linksByTx = new Map<number, Set<number>>();
  for (const p of data.payments) {
    if (p.transaction_id == null) continue;
    const set = linksByTx.get(p.transaction_id) ?? new Set<number>();
    set.add(p.student_id);
    linksByTx.set(p.transaction_id, set);
  }
  const incomeByAmount = new Map<number, Transaction[]>(); // deposits are income: only same-amount ones can match
  for (const t of txs) {
    if (t.kind !== "income") continue;
    const list = incomeByAmount.get(t.amount);
    if (list) list.push(t);
    else incomeByAmount.set(t.amount, [t]);
  }
  const prepared: Prepared[] = data.students.map((s) => ({ s, name: squash(s.name), tail: s.student_no.slice(-3) }));

  const open = rows
    .filter((r) => r.in_amount > 0 && r.out_amount === 0 && r.transaction_id == null)
    .filter((r) => {
      const d = kstDate(r.occurred_at);
      return d >= year.starts_on && d <= year.ends_on;
    })
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || a.id - b.id);

  const sureFor = new Set<number>(); // a student already proposed once in this list
  const out: DepositMatch[] = [];
  for (const row of open) {
    const texts = [squash(row.counterparty), squash(row.remit_memo)];
    const { exact, byName } = matchStudents(texts, prepared);
    if (exact.length + byName.length === 0) continue;
    // Different names are different people; one name twice is a choice between namesakes
    const own = new Set(exact.map((s) => squash(s.name)));
    const written = separateNames(texts, [...exact, ...byName]);
    const people = [...exact, ...byName.filter((s) => !own.has(squash(s.name)) && written.has(squash(s.name)))];
    const due = exact.length > 0 ? (fees.get(exact[0].id)?.due ?? null) : null;
    const combined =
      new Set(people.map((s) => squash(s.name))).size > 1 &&
      // One student by 학번 and another by name alone: that may only be whose account it is, unless it is more than one fee
      (own.size !== 1 || (due != null && row.in_amount > due));
    const found = combined ? people : exact.length > 0 ? exact : byName;
    const close = suggestions(row, incomeByAmount.get(row.in_amount) ?? [], linkedTx);
    const candidates = found.map((student) => ({
      student,
      due: fees.get(student.id)?.due ?? null,
      existing: close.filter((t) => linksByTx.get(t.id)?.has(student.id)),
    }));

    let reason = "";
    if (combined) reason = COMBINED;
    else if (exact.length === 0) reason = "학번 숫자 없이 이름만 같습니다. 학생을 확인해 주세요.";
    else if (exact.length > 1) reason = "이름과 학번 뒤 3자리가 같은 학생이 여럿입니다. 학생을 골라 주세요.";
    else reason = whyNotSure(exact[0], fees.get(exact[0].id), row.in_amount);
    if (!reason && waiting.has(exact[0].id)) reason = "승인 대기 중인 납부가 이미 있습니다.";
    if (!reason && sureFor.has(exact[0].id)) reason = "같은 학생의 입금이 여러 건입니다.";
    if (!reason) sureFor.add(exact[0].id);
    out.push({ row, kind: reason ? "review" : "sure", candidates, reason, combined });
  }
  return out;
}

function whyNotSure(s: Student, fee: StudentFee | undefined, amount: number): string {
  if (!fee || fee.due == null) return "이 학번의 회비 기준이 없습니다.";
  if (s.status !== "enrolled" && s.status !== "leave") return `학적이 '${STUDENT_STATUS_LABELS[s.status]}'입니다.`;
  // A refunded student reads as unpaid again, but the deposit may be the very one that was refunded: a person decides
  if (fee.refunded > 0) return "환불 이력이 있는 학생입니다. 이 입금이 새 납부인지 확인해 주세요.";
  if (fee.state !== "unpaid") return `이미 '${PAY_STATE_LABELS[fee.state]}' 상태인 학생입니다.`;
  if (amount !== fee.due) return `입금액이 기준 회비 ${formatWon(fee.due)}과 다릅니다.`;
  return "";
}
