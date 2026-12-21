// 1:1 with CampusFlow-Engine supabase/migrations/20261224_settlement_public_view.sql. snake_case = DB / jsonb keys.

/** A row of public_settlement_snapshots without the two json bodies (never read for the list: they can be large). */
export interface SnapshotMeta {
  id: string; // uuid
  org_id: number;
  fiscal_year_id: number;
  share_slug: string; // 32 hex: whoever knows it can read the snapshot without logging in
  title: string;
  period_starts_on: string; // YYYY-MM-DD
  period_ends_on: string;
  published_by: string;
  published_at: string; // timestamptz, original string
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

export type SnapshotStatus = "active" | "expired" | "revoked";

/** What publish_settlement_snapshot answers. */
export interface PublishResult {
  id: string;
  share_slug: string;
  published_at: string;
  expires_at: string | null;
}

export interface PublicCategorySum {
  kind: "income" | "expense";
  name: string;
  count: number;
  total: number;
}

export interface PublicEventSum {
  name: string;
  income: number;
  expense: number;
  net: number;
  count: number;
}

export interface PublicSummary {
  org_name: string;
  year: number;
  cabinet_name: string; // '' = none
  period_starts_on: string;
  period_ends_on: string;
  opening_balance: number;
  period_income: number;
  period_expense: number;
  closing_balance: number;
  categories: PublicCategorySum[]; // income first, then expense; inside each largest first
  events: PublicEventSum[];
}

/** One masked ledger row: no database id (`no` is the order in the period). */
export interface PublicLedgerRow {
  no: number;
  date: string; // YYYY-MM-DD
  kind: "income" | "expense";
  prior_year_correction: boolean;
  category: string;
  event: string; // '' = none
  counterparty: string; // '' for income and for student money
  summary: string; // the category name for student money
  income: number; // 0 for an expense
  expense: number; // 0 for an income
  balance: number; // running balance of the whole period
}

/** What get_public_settlement answers; the function answers NULL (never an error) for an unknown, withdrawn or expired slug. */
export interface PublicSettlement {
  title: string;
  period_starts_on: string;
  period_ends_on: string;
  published_at: string;
  expires_at: string | null;
  summary: PublicSummary;
  ledger: PublicLedgerRow[];
}
