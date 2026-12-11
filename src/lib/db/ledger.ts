import { supabase } from "../supabase";
import type { Profile } from "../../types/org";
import type {
  AuditLogEntry,
  Category,
  DraftInput,
  Signoff,
  Transaction,
  TransactionAction,
  TransactionDetail,
  TransactionStatus,
} from "../../types/ledger";

const LOAD_FAILED = "장부를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

// Constraint names the live DB reports in English; RPC exceptions raised by our functions are Korean already.
const CONSTRAINT_MESSAGES: [string, string][] = [
  ["transactions_amount_range", "금액은 1원(이월금은 0원)부터 1억 원까지 입력할 수 있습니다."],
  ["transactions_one_open_revision", "이 거래에는 이미 진행 중인 수정·취소 요청이 있습니다."],
  ["transactions_one_carryover_per_year", "이 연도에는 이미 이월금이 입력되어 있습니다."],
];

/** Korean message for a failed write: the DB's own Korean text, a known constraint, or a generic notice. */
export function ledgerErrorMessage(error: { message?: string } | null | undefined): string {
  const message = error?.message ?? "";
  if (/[가-힣]/.test(message)) return message;
  const known = CONSTRAINT_MESSAGES.find(([name]) => message.includes(name));
  return known ? known[1] : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

// PostgREST caps every response (max rows, 1000 by default) without an error, so a year's rows are read
// page by page in a stable order until the exact count is reached; a short cap only means more pages.
const PAGE = 1000;
type Page = PromiseLike<{ data: unknown; error: unknown; count: number | null }>;
async function fetchAll<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const r = await page(rows.length, rows.length + PAGE - 1);
    if (r.error) throw new Error(LOAD_FAILED);
    const batch = (r.data ?? []) as T[];
    rows.push(...batch);
    if (batch.length === 0 || rows.length >= (r.count ?? 0)) return rows;
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(ledgerErrorMessage(error));
  return data as T;
}

// transactions, signoffs and audit_log have no FK to profiles (PGRST200), so names come from a separate query.
async function loadNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const ps = await supabase.from("profiles").select("*").in("user_id", unique);
  if (ps.error) throw new Error(LOAD_FAILED);
  for (const p of ps.data as Profile[]) names.set(p.user_id, p.full_name);
  return names;
}

/** Categories of an organization (hidden ones included, for old rows), kind then sort_order. */
export async function listCategories(orgId: number): Promise<Category[]> {
  const r = await supabase.from("categories").select("*").eq("org_id", orgId).order("kind").order("sort_order");
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as Category[];
}

/** Every row of a year the caller can see (RLS: own drafts, everything submitted), newest date first. */
export function listTransactions(yearId: number): Promise<Transaction[]> {
  return fetchAll<Transaction>((from, to) =>
    supabase
      .from("transactions")
      .select("*", { count: "exact" })
      .eq("fiscal_year_id", yearId)
      .order("occurred_on", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
}

/** Rows that count in the balance: the ledger_entries view (approved record rows only). */
export function listLedgerEntries(yearId: number): Promise<Transaction[]> {
  return fetchAll<Transaction>((from, to) =>
    supabase.from("ledger_entries").select("*", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
  );
}

/** Rows waiting for the caller's signature in a year (my_inbox), oldest wait first. */
export async function myInbox(yearId: number): Promise<Transaction[]> {
  return rpc<Transaction[]>("my_inbox", { p_fiscal_year_id: yearId });
}

/** One row with everything the detail screen shows; null when the row is missing or not readable. */
export async function loadTransactionDetail(id: number): Promise<TransactionDetail | null> {
  const [tx, actions, signoffs, history, revisions] = await Promise.all([
    supabase.from("transactions").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("allowed_actions", { p_id: id }),
    supabase.from("transaction_signoffs").select("*").eq("transaction_id", id).order("id"),
    supabase.from("audit_log").select("*").eq("table_name", "transactions").eq("row_id", id).order("id"),
    supabase.from("transactions").select("*").eq("replaces_id", id).order("id", { ascending: false }),
  ]);
  if (tx.error || actions.error || signoffs.error || history.error || revisions.error) throw new Error(LOAD_FAILED);
  if (!tx.data) return null;
  const row = tx.data as Transaction;
  const s = signoffs.data as Signoff[];
  const h = history.data as AuditLogEntry[];
  return {
    tx: row,
    actions: (actions.data ?? []) as TransactionAction[],
    signoffs: s,
    history: h,
    revisions: revisions.data as Transaction[],
    names: await loadNames([row.author_id, ...s.map((x) => x.user_id), ...h.map((x) => x.actor)]),
  };
}

/** Warning count per membership id (officer_warnings rows the caller can see). */
export async function loadWarningCounts(membershipIds: number[]): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  if (membershipIds.length === 0) return counts;
  const rows = await fetchAll<{ membership_id: number }>((from, to) =>
    supabase.from("officer_warnings").select("*", { count: "exact" }).in("membership_id", membershipIds).order("id").range(from, to),
  );
  for (const w of rows) counts.set(w.membership_id, (counts.get(w.membership_id) ?? 0) + 1);
  return counts;
}

/** Create (id null) or edit an own draft/rejected row; returns its id. */
export function saveDraft(d: DraftInput): Promise<number> {
  return rpc<number>("save_draft", {
    p_id: d.id,
    p_fiscal_year_id: d.fiscal_year_id,
    p_replaces_id: d.replaces_id,
    p_kind: d.kind,
    p_category_id: d.category_id,
    p_occurred_on: d.occurred_on,
    p_amount: d.amount,
    p_summary: d.summary,
    p_counterparty: d.counterparty,
    p_memo: d.memo,
    p_prior_year_correction: d.prior_year_correction,
  });
}

export function submitTransaction(id: number): Promise<TransactionStatus> {
  return rpc<TransactionStatus>("submit_transaction", { p_id: id });
}

/** Confirm, approve or audit, whichever the caller holds. tx.updated_at goes back exactly as loaded. */
export function signTransaction(tx: Pick<Transaction, "id" | "updated_at">): Promise<TransactionStatus> {
  return rpc<TransactionStatus>("sign_transaction", { p_id: tx.id, p_expected_updated_at: tx.updated_at });
}

export async function rejectTransaction(tx: Pick<Transaction, "id" | "updated_at">, reason: string): Promise<void> {
  await rpc<null>("reject_transaction", { p_id: tx.id, p_reason: reason, p_expected_updated_at: tx.updated_at });
}

export async function cancelTransaction(id: number): Promise<void> {
  await rpc<null>("cancel_transaction", { p_id: id });
}

/** Ask to remove an approved row; the void request is submitted at once. Returns the request's id. */
export function requestVoid(originalId: number, reason: string): Promise<number> {
  return rpc<number>("request_void", { p_original: originalId, p_reason: reason });
}
