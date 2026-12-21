// Engine 20261225_budgets.sql, 1:1. Timestamps stay the strings PostgREST sends: updated_at goes back to
// approve_budget unchanged (a Date would cut the microseconds and the DB would call the draft changed).

export type BudgetStatus = "draft" | "approved" | "superseded";

export interface Budget {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  version_no: number;
  title: string;
  status: BudgetStatus;
  note: string;
  created_by: string;
  updated_by: string;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetLine {
  id: number;
  org_id: number;
  fiscal_year_id: number;
  budget_id: number;
  category_id: number;
  event_id: number | null;
  planned_amount_krw: number;
  rationale: string;
}

/** What upsert_budget_draft takes per line. rationale: a string or absent, never null; event_id: a number or absent. */
export interface BudgetLineInput {
  category_id: number;
  event_id?: number;
  planned_amount_krw: number;
  rationale?: string;
}

export interface ExecutionLine {
  id: number;
  category_id: number;
  category_name: string;
  event_id: number | null;
  event_name: string | null;
  planned_krw: number;
  rationale: string;
  confirmed_krw: number; // approved expense records
  pending_krw: number; // in flight; a revision counts only its difference, so it can be negative
  remaining_krw: number; // planned - confirmed - pending
  execution_rate_pct: number | null; // confirmed / planned, one decimal; null when planned is 0
}

export interface BudgetExecution {
  budget: { id: number; version_no: number; title: string; note: string; approved_at: string };
  lines: ExecutionLine[];
  summary: {
    planned_krw: number;
    confirmed_krw: number;
    pending_krw: number;
    remaining_krw: number;
    execution_rate_pct: number | null;
    unbudgeted_confirmed_krw: number; // spending no line of the budget takes
    unbudgeted_pending_krw: number;
  };
}

/** One line in the editor: every field is the text of its input. */
export interface EditLine {
  key: string;
  category_id: string;
  event_id: string;
  amount: string;
  rationale: string;
}
