// 1:1 with CampusFlow-Engine supabase/migrations/20261212_ledger_approval.sql, 20261213_change_requests.sql
// 20261215_evidence.sql, 20261216_students_fees.sql, 20261218_event_fees.sql and 20261219_refund_engine.sql.
// snake_case = DB columns.
// timestamptz columns stay the raw strings PostgREST returns: sign/reject must send updated_at back unchanged.

export type CategoryKind = "income" | "expense";
export type TransactionKind = CategoryKind | "carryover";
export type TransactionStatus =
  | "draft" // 임시저장, author only
  | "confirming" // 확인 대기
  | "approving" // 승인 대기
  | "approved"
  | "rejected" // back to the author with rejected_reason
  | "cancelled"
  | "replaced" // an approved correction took its place
  | "voided"; // an approved void request removed it

/** What allowed_actions(p_id) may return for the caller; the screen shows exactly these buttons. */
export type TransactionAction =
  | "edit"
  | "submit"
  | "cancel"
  | "confirm"
  | "approve"
  | "audit" // overdue: 총무·부학회장 each sign instead of the 학회장
  | "reject"
  | "revise" // start a correction (/ledger/new?replaces=:id)
  | "void"; // request removal (reason required)

export interface Category {
  id: number;
  org_id: number;
  kind: CategoryKind;
  name: string;
  sort_order: number;
  hidden: boolean;
  created_at: string;
  student_fee: boolean; // the one income category '학생회비' whose rows may be linked to students; it cannot be hidden
  event_fee: boolean; // the one income category '행사 참가비' whose rows may be linked to event participants; it cannot be hidden
  student_refund: boolean; // the one expense category '환불' whose rows are linked to the student paid back; it cannot be hidden
}

export interface Transaction {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  kind: TransactionKind;
  category_id: number | null; // null only for carryover
  occurred_on: string; // YYYY-MM-DD
  amount: number; // whole won: carryover 0..100,000,000, others 1..100,000,000
  summary: string;
  counterparty: string;
  memo: string;
  prior_year_correction: boolean;
  replaces_id: number | null; // set on a correction or void request: the approved row it replaces
  action: "record" | "void";
  status: TransactionStatus;
  author_id: string;
  rejected_reason: string;
  stage_entered_at: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string; // raw string; pass unchanged as p_expected_updated_at
  event_id: number | null; // optional event of the same year
  // One evidence file (receipt photo, transfer slip, PDF) in Storage receipt-images: '' = none
  evidence_path: string; // <uid>/evidence/<uuid>.<ext>
  evidence_hash: string; // SHA-256 of the file
  evidence_fingerprint: string; // OCR fingerprint, '' when the receipt was not fully read
  evidence_total: number | null; // OCR total, for the amount mismatch warning
  duplicate_suspect: boolean; // attached despite a duplicate warning: blocks the final approval until the author clears it
}

/** What attach_evidence takes for a new file; an inherited original's values are copied by the DB instead. */
export interface EvidenceInput {
  path: string;
  hash: string;
  fingerprint: string;
  total: number | null;
}

/** Events belong to one fiscal year (2026 MT and 2027 MT are separate rows). */
export interface LedgerEvent {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  name: string;
  hidden: boolean;
  created_at: string;
}

/** Change requests go through the transaction approval flow; the final approval applies them. */
export type ChangeRequestKind =
  | "category_add" // payload { kind: "income" | "expense", name }
  | "category_hide" // payload { id }
  | "category_show" // payload { id }
  | "event_add" // payload { name }, in the request's year
  | "event_hide" // payload { id }
  | "event_show" // payload { id }
  | "org_name" // payload { name }
  | "overdue_days" // payload { days: 1..14 }
  | "cabinet_name" // payload { name } ('' clears), the request's year
  // Student requests: the DB accepts exactly these keys (past officers of the year could read them before 3계단)
  | "cohort_fee" // payload { cohort: 2000..2100, amount: 1..100,000,000 }
  | "student_cohort" // payload { student_id, cohort }
  | "legacy_payments" // payload { rows: [{ student_id, amount (nonzero, ±1억), basis }] (1..5000), note?: string (≤200) }
  | "event_fee" // payload { event_id, kind: EventFeeKind, amount: 0..100,000,000 } (0 = 면제), an event of the request's year
  | "student_entry_type" // payload { student_id, entry_type } (roster readers only)
  | "fee_policy"; // payload { policy: FeePolicyBody } exactly (the request's year gets the next version)

export type ChangeRequestStatus = "confirming" | "approving" | "approved" | "rejected" | "cancelled";

/** What request_actions(p_id) may return for the caller. */
export type RequestAction = "confirm" | "approve" | "reject" | "cancel";

export interface ChangeRequest {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  kind: ChangeRequestKind;
  payload: Record<string, unknown>;
  status: ChangeRequestStatus;
  author_id: string;
  rejected_reason: string;
  stage_entered_at: string;
  decided_at: string | null;
  created_at: string;
  updated_at: string; // raw string; pass unchanged as p_expected_updated_at
}

export interface Signoff {
  id: number;
  transaction_id: number;
  step: "confirm" | "approve" | "audit" | "reject";
  user_id: string;
  reason: string; // reject only
  created_at: string;
}

export interface OfficerWarning {
  id: number;
  membership_id: number;
  transaction_id: number;
  created_at: string;
}

export interface AuditLogEntry {
  id: number;
  table_name: string;
  row_id: number;
  op: "INSERT" | "UPDATE" | "DELETE"; // DELETE: a draft's student link removed (student_payments)
  old_row: Record<string, unknown> | null; // null on INSERT
  new_row: Record<string, unknown> | null;
  actor: string | null; // null = operator (service_role)
  created_at: string;
}

// ---- 3계단 학생 명단·학생회비 (organization-wide; RLS: officers of an open or pending year only) ----

export type StudentStatus = "enrolled" | "leave" | "graduated" | "withdrawn" | "transferred_out" | "unknown"; // unknown = 상태 확인 필요
export type EntryType = "regular" | "transfer"; // 일반 입학 / 편입: picks the refund rate table

export interface Student {
  id: number; // the internal number requests and links use; 학번 may change
  org_id: number;
  student_no: string; // 학번, 4..15 digits
  name: string;
  status: StudentStatus;
  cohort: number; // 회비 기준 연도, read from the 학번 on import; changes only by a student_cohort request
  entry_type: EntryType; // changes only by a student_entry_type request
  created_at: string;
  updated_at: string; // raw string; pass unchanged as p_expected_updated_at
}

export interface CohortFee {
  id: number;
  org_id: number;
  cohort: number;
  amount: number;
  created_at: string;
  updated_at: string;
}

export type LegacyBasis = "excel" | "bank" | "none"; // 기존 엑셀 / 통장 내역 / 근거 없음(초기 조정)

/** ledger: part of a 학생회비 income row (counts once that row is approved); legacy: paid before the app (no ledger row). */
export interface StudentPayment {
  id: number;
  org_id: number;
  student_id: number;
  source: "ledger" | "legacy";
  transaction_id: number | null; // ledger only
  amount: number; // ledger > 0; legacy nonzero (negative = adjustment)
  basis: LegacyBasis | null; // legacy only
  request_id: number | null; // legacy only: the approved request that added it
  created_at: string;
}

/** One row of import_roster's p_rows; nothing else from the department's file is sent. */
export interface RosterRow {
  student_no: string;
  name: string;
  status: StudentStatus;
}

/** loadFeeData: the roster, fees, every payment row, the approved 학생회비 deposits and the refunds (approved ones count). */
export interface FeeData {
  students: Student[];
  fees: CohortFee[];
  payments: StudentPayment[];
  entries: Pick<Transaction, "id" | "amount">[];
  refunds: StudentRefund[]; // every refund row the caller can read
  refundEntries: Pick<Transaction, "id" | "amount">[]; // approved 환불 expenses of all years: only their refunds count as paid back
  openRefunds: RefundEntry[]; // the ones not in the ledger: undecided or rejected. Never counted, only warned of (lib/fees.ts openRefundWarning)
}

export type RefundEntry = Pick<Transaction, "id" | "amount" | "status" | "replaces_id">;

export interface PaymentLink {
  student_id: number;
  amount: number;
}

// ---- UI contract (src/lib/db/ledger.ts, src/lib/ledgerFormat.ts → pages) ----

/** save_draft arguments. id null = new row; replaces_id = correction of that approved row. */
export interface DraftInput {
  id: number | null;
  fiscal_year_id: number;
  replaces_id: number | null;
  kind: TransactionKind;
  category_id: number | null;
  occurred_on: string; // the DB pins carryover to the year's starts_on
  amount: number;
  summary: string;
  counterparty: string;
  memo: string;
  prior_year_correction: boolean;
  event_id: number | null; // carryover never has one (the DB clears it)
}

export interface TransactionDetail {
  tx: Transaction;
  actions: TransactionAction[]; // allowed_actions for the caller, fetched with tx
  signoffs: Signoff[]; // oldest first
  history: AuditLogEntry[]; // audit_log of this row, oldest first
  revisions: Transaction[]; // visible rows whose replaces_id is this row, newest first
  names: Map<string, string>; // user_id → profiles.full_name for author, signers and actors
  isAuthor: boolean; // the signed-in user wrote this row (only the author may clear 중복 의심)
}

/** Sums of ledger_entries (approved record rows only). balance = carryover + income - expense. */
export interface LedgerTotals {
  carryover: number;
  income: number;
  expense: number;
  balance: number;
}

/** One field that changed in an audit_log entry, already formatted for display. */
export interface FieldChange {
  field: string;
  label: string;
  before: string; // '' on INSERT
  after: string;
}

// ---- 5-1 행사 참가비 (Engine 20261218_event_fees.sql) ----

/** Fee standard kinds of an event. Students are split by whether they have paid the 학생회비 (decided here, not stored). */
export type EventFeeKind = "student_paid" | "student_unpaid" | "faculty" | "external";
/** Who a participant is; a student is picked from the roster, the others are known by name only. */
export type ParticipantKind = "student" | "faculty" | "external";

/** The fee of one participant kind at one event; 0 = waived, no row = no standard yet. Readable by every officer. */
export interface EventFee {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  event_id: number;
  participant_kind: EventFeeKind;
  amount: number;
  created_at: string;
  updated_at: string;
}

/** Roster readers only (can_read_roster). A student has student_id and no name; faculty and outsiders have a name. */
export interface EventParticipant {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  event_id: number;
  kind: ParticipantKind;
  student_id: number | null;
  name: string | null;
  created_at: string;
}

/** The part of a 행사 참가비 income row that pays for one participant; counts once that row is approved. */
export interface EventPayment {
  id: number;
  org_id: number;
  participant_id: number;
  transaction_id: number;
  amount: number; // 1..100,000,000; the sum over a transaction never exceeds its amount
  created_at: string;
}

/** One entry of add_event_participants' p_rows. */
export type ParticipantInput = { kind: "student"; student_id: number } | { kind: "faculty" | "external"; name: string };

export interface EventLink {
  participant_id: number;
  amount: number;
}

// ---- 5-2 학생회비 환불 + 추가 증빙 (Engine 20261219_refund_engine.sql) ----

/** The rate table of one entry type: the rate by semesters used (index n; the last entry applies to that many or more). */
export interface RateTable {
  rates: number[];
}
export interface PersonalItem {
  name: string;
  unit_cost: number;
}
/** fee_policy payload's `policy`: exactly these keys (check_fee_policy). */
export interface FeePolicyBody {
  regular: RateTable;
  transfer: RateTable;
  early_days: number;
  rounding_unit: number;
  personal_items: PersonalItem[];
}

/** One version of a year's refund rules; the newest version of the latest year up to the refund's year is in force. Read by every officer. */
export interface FeePolicy {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  version: number;
  policy: FeePolicyBody;
  request_id: number | null;
  created_at: string;
}

export type RefundReason = "withdrawn" | "transferred_out" | "admission_canceled" | "overpayment";

export interface DeductedItem {
  name: string;
  qty: number; // 1..100
  unit_cost: number;
}

/** The refund a transaction pays to a student (roster readers only). It counts while its transaction is approved. */
export interface StudentRefund {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  student_id: number;
  transaction_id: number;
  policy_id: number | null;
  reason: RefundReason;
  consumed_semesters: number;
  deducted_items: DeductedItem[];
  applied_rate: number; // 0..1, 3 decimals (the DB returns a number)
  calculated_amount: number;
  applied_rule_snapshot: Record<string, unknown>; // flat; `reason` here is the adjustment's reason, not the refund's
  created_at: string;
}

/** set_refund_link's p_link. policy_id left out when no policy is in force. */
export interface RefundLinkInput {
  student_id: number;
  policy_id?: number;
  reason: RefundReason;
  consumed_semesters: number;
  deducted_items: DeductedItem[];
  applied_rate: number;
  calculated_amount: number;
  applied_rule_snapshot: Record<string, number | boolean | number[] | string>;
}

/** One more document of a transaction (roster readers only); the receipt of transactions.evidence_path is separate. */
export interface TransactionEvidence {
  id: number;
  org_id: number;
  transaction_id: number;
  label: string; // ≤ 50
  path: string;
  file_hash: string;
  created_at: string;
}
