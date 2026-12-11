// 1:1 with CampusFlow-Engine supabase/migrations/20261212_ledger_approval.sql, 20261213_change_requests.sql
// and 20261215_evidence.sql.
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
  | "cabinet_name"; // payload { name } ('' clears), the request's year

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
  op: "INSERT" | "UPDATE";
  old_row: Record<string, unknown> | null; // null on INSERT
  new_row: Record<string, unknown> | null;
  actor: string | null; // null = operator (service_role)
  created_at: string;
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
