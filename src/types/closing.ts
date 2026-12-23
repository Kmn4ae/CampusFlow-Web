// 1:1 with CampusFlow-Engine supabase/migrations/20261223_fiscal_year_close_and_handover.sql (snake_case = DB columns).

export type ClosingStatus = "requested" | "closed" | "cancelled";

/** public.fiscal_year_closings: one row per close attempt of a year (cancelled attempts stay). */
export interface FiscalYearClosing {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  status: ClosingStatus;
  closing_balance_krw: number; // carried into the next year
  closing_note: string;
  missing_evidence_count: number; // CHK-03 at request time
  duplicate_suspect_count: number; // CHK-04
  unlinked_bank_row_count: number; // CHK-04
  bank_ending_balance_krw: number | null; // CHK-05; null when the organization has no bank rows
  balance_diff_krw: number | null; // bank minus ledger (the opposite before Engine 20261231); null together with the balance above
  reported_bank_balance_krw: number | null;
  requested_by: string;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
}

/** Result of check_fiscal_year_close_readiness: counts only (the DB never returns other people's rows). */
export interface ClosingReadiness {
  year_id: number;
  closing_balance_krw: number;
  chk01_open_transactions: number; // hard: draft, confirming, approving, rejected
  chk02_open_requests: number; // hard: change requests in the flow
  chk06_balance_ok: boolean; // hard: 0..100,000,000
  chk03_missing_evidence: number; // soft
  chk04_duplicate_suspects: number; // soft
  chk04_unlinked_bank_rows: number; // soft
  bank_row_count: number;
  bank_ending_balance_krw: number | null;
  balance_diff_krw: number | null; // soft when not 0
  blocked: boolean;
  note_required: boolean;
}

/** public.handover_acknowledgements (20261230): an officer of the next year confirmed, once, that they took over a closed
 * year. Never changed or deleted. */
export interface HandoverAcknowledgement {
  id: number;
  org_id: number;
  closing_id: number;
  closing_fiscal_year_id: number;
  next_fiscal_year_id: number;
  user_id: string;
  note: string;
  acknowledged_at: string;
}

/** The columns the screens read. */
export type HandoverAck = Pick<HandoverAcknowledgement, "id" | "user_id" | "note" | "acknowledged_at">;
