import { supabase } from "../supabase";
import { UnansweredError } from "../unanswered";
import { cached, clearDbCache } from "./cache";
import type { Profile } from "../../types/org";
import type {
  AuditLogEntry,
  Category,
  CategoryKind,
  ChangeRequest,
  ChangeRequestKind,
  ChangeRequestStatus,
  CohortFee,
  DraftInput,
  EvidenceInput,
  FeeData,
  LedgerEvent,
  PaymentLink,
  RefundEntry,
  RosterRow,
  Student,
  StudentPayment,
  StudentRefund,
  StudentStatus,
  RequestAction,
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
  // two approvals of the same new name racing each other
  ["categories_org_id_kind_name_key", "이미 같은 이름의 항목이 있습니다."],
  ["events_fiscal_year_id_name_key", "이미 같은 이름의 행사가 있습니다."],
  ["cohort_fees_org_id_cohort_key", "이 학번의 회비 기준이 방금 정해졌습니다. 목록을 다시 확인해 주세요."],
  ["student_payments_one_link", "같은 학생이 이 거래에 두 번 연결될 수 없습니다."],
  ["event_payments_transaction_id_participant_id_key", "같은 참가자가 이 거래에 두 번 연결될 수 없습니다."],
  ["organizations_slug_key", "이미 쓰고 있는 영문 식별자입니다."], // two additions at the same moment
  ["fiscal_year_closings_one_active", "이미 마감을 요청했거나 마감된 연도입니다. 화면을 새로 고쳐 주세요."],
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
export async function fetchAll<T>(page: (from: number, to: number) => Page): Promise<T[]> {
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
  const { data, error, status } = await supabase.rpc(fn, args);
  // Whatever the database or PostgREST says has a code. Without one nobody knows what became of it: no answer (0), or a gateway's
  if (error && !error.code && (status === 0 || status >= 500)) {
    clearDbCache(); // whoever looks next must see what was really stored
    throw new UnansweredError(ledgerErrorMessage(error));
  }
  if (error) throw new Error(ledgerErrorMessage(error));
  return data as T;
}

/** Fired on window after every successful write, so counts shown elsewhere (the inbox badge) refresh. */
export const LEDGER_CHANGED = "campusflow:ledger-changed";
export async function write<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const data = await rpc<T>(fn, args);
  clearDbCache(); // before anyone is told: what they read next must come from the database
  window.dispatchEvent(new Event(LEDGER_CHANGED));
  return data;
}

// transactions, signoffs and audit_log have no FK to profiles (PGRST200), so names come from a separate query.
export async function loadNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const ps = await supabase.from("profiles").select("*").in("user_id", unique);
  if (ps.error) throw new Error(LOAD_FAILED);
  for (const p of ps.data as Profile[]) names.set(p.user_id, p.full_name);
  return names;
}

/** Categories of an organization (hidden ones included, for old rows), kind then sort_order. */
export function listCategories(orgId: number): Promise<Category[]> {
  return cached(`categories:${orgId}`, async () => {
    const r = await supabase.from("categories").select("*").eq("org_id", orgId).order("kind").order("sort_order");
    if (r.error) throw new Error(LOAD_FAILED);
    return r.data as Category[];
  });
}

/** Events of a year (hidden ones included, for old rows), oldest first. */
export function listEvents(yearId: number): Promise<LedgerEvent[]> {
  return fetchAll<LedgerEvent>((from, to) =>
    supabase.from("events").select("*", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
  );
}

/** Every row of a year the caller can see (RLS: own drafts, everything submitted), newest date first. */
export function listTransactions(yearId: number): Promise<Transaction[]> {
  return cached(`transactions:${yearId}`, () =>
    fetchAll<Transaction>((from, to) =>
      supabase
        .from("transactions")
        .select("*", { count: "exact" })
        .eq("fiscal_year_id", yearId)
        .order("occurred_on", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
  );
}

/** Rows that count in the balance: the ledger_entries view (approved record rows only). */
export function listLedgerEntries(yearId: number): Promise<Transaction[]> {
  return fetchAll<Transaction>((from, to) =>
    supabase.from("ledger_entries").select("*", { count: "exact" }).eq("fiscal_year_id", yearId).order("id").range(from, to),
  );
}

/** Rows waiting for the caller's signature in a year (my_inbox), oldest wait first. */
export function myInbox(yearId: number): Promise<Transaction[]> {
  return cached(`my_inbox:${yearId}`, () => rpc<Transaction[]>("my_inbox", { p_fiscal_year_id: yearId }));
}

/** The ids of my rows of a year that were rejected: they stay so until I submit them again or cancel them. */
export function listMyRejected(yearId: number, userId: string): Promise<number[]> {
  return cached(`my_rejected:${yearId}:${userId}`, async () => {
    const rows = await fetchAll<{ id: number }>((from, to) =>
      supabase
        .from("transactions")
        .select("id", { count: "exact" })
        .eq("fiscal_year_id", yearId)
        .eq("author_id", userId)
        .eq("status", "rejected")
        .order("id")
        .range(from, to),
    );
    return rows.map((r) => r.id);
  });
}

/** One row with everything the detail screen shows; null when the row is missing or not readable. */
export async function loadTransactionDetail(id: number): Promise<TransactionDetail | null> {
  const [tx, actions, signoffs, history, revisions, session] = await Promise.all([
    supabase.from("transactions").select("*").eq("id", id).maybeSingle(),
    supabase.rpc("allowed_actions", { p_id: id }),
    supabase.from("transaction_signoffs").select("*").eq("transaction_id", id).order("id"),
    supabase.from("audit_log").select("*").eq("table_name", "transactions").eq("row_id", id).order("id"),
    supabase.from("transactions").select("*").eq("replaces_id", id).order("id", { ascending: false }),
    supabase.auth.getSession(),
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
    isAuthor: session.data.session?.user.id === row.author_id,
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
  return write<number>("save_draft", {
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
    p_event_id: d.event_id,
  });
}

export function submitTransaction(id: number): Promise<TransactionStatus> {
  return write<TransactionStatus>("submit_transaction", { p_id: id });
}

/** Confirm, approve or audit, whichever the caller holds. tx.updated_at goes back exactly as loaded. */
export function signTransaction(tx: Pick<Transaction, "id" | "updated_at">): Promise<TransactionStatus> {
  return write<TransactionStatus>("sign_transaction", { p_id: tx.id, p_expected_updated_at: tx.updated_at });
}

export async function rejectTransaction(tx: Pick<Transaction, "id" | "updated_at">, reason: string): Promise<void> {
  await write<null>("reject_transaction", { p_id: tx.id, p_reason: reason, p_expected_updated_at: tx.updated_at });
}

export async function cancelTransaction(id: number): Promise<void> {
  await write<null>("cancel_transaction", { p_id: id });
}

/** Ask to remove an approved row; the void request is submitted at once. Returns the request's id. */
export function requestVoid(originalId: number, reason: string): Promise<number> {
  return write<number>("request_void", { p_original: originalId, p_reason: reason });
}

// ---- change requests (categories, events, organization settings) ----

/** Requests of a year, newest first, with author names. */
export async function listRequests(yearId: number): Promise<{ requests: ChangeRequest[]; names: Map<string, string> }> {
  const requests = await fetchAll<ChangeRequest>((from, to) =>
    supabase
      .from("change_requests")
      .select("*", { count: "exact" })
      .eq("fiscal_year_id", yearId)
      .order("id", { ascending: false })
      .range(from, to),
  );
  return { requests, names: await loadNames(requests.map((x) => x.author_id)) };
}

/** Requests in a year waiting for the caller's signature (my_request_inbox), oldest wait first. */
export function myRequestInbox(yearId: number): Promise<ChangeRequest[]> {
  return cached(`my_request_inbox:${yearId}`, () => rpc<ChangeRequest[]>("my_request_inbox", { p_fiscal_year_id: yearId }));
}

/** Buttons the caller may use on a request now (the RPCs check again). */
export async function requestActions(id: number): Promise<RequestAction[]> {
  return ((await rpc<RequestAction[] | null>("request_actions", { p_id: id })) ?? []) as RequestAction[];
}

/** Make a request in a writable year; it is submitted at once. Returns its id. */
export function requestChange(yearId: number, kind: ChangeRequestKind, payload: Record<string, unknown>): Promise<number> {
  return write<number>("request_change", { p_fiscal_year_id: yearId, p_kind: kind, p_payload: payload });
}

/** Confirm or approve; "approved" means the change is applied (reload the org context). */
export function signRequest(req: Pick<ChangeRequest, "id" | "updated_at">): Promise<ChangeRequestStatus> {
  return write<ChangeRequestStatus>("sign_request", { p_id: req.id, p_expected_updated_at: req.updated_at });
}

export async function rejectRequest(req: Pick<ChangeRequest, "id" | "updated_at">, reason: string): Promise<void> {
  await write<null>("reject_request", { p_id: req.id, p_reason: reason, p_expected_updated_at: req.updated_at });
}

export async function cancelRequest(id: number): Promise<void> {
  await write<null>("cancel_request", { p_id: id });
}

/** ids: every category of that kind in the organization (hidden ones too), in the new order. No approval step. */
export async function reorderCategories(yearId: number, kind: CategoryKind, ids: number[]): Promise<void> {
  await write<null>("reorder_categories", { p_fiscal_year_id: yearId, p_kind: kind, p_ids: ids });
}

// ---- evidence (one file per transaction, Storage bucket receipt-images) ----

const BUCKET = "receipt-images";
/** attach_evidence's refusal when the org's ledger already has this file; retry with allowDuplicate after asking. */
export const DUPLICATE_EVIDENCE = "이미 장부에 같은 증빙이 있습니다";
const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};
const extOf = (name: string) => name.toLowerCase().split(".").pop() ?? "";
export const isPdf = (path: string) => extOf(path) === "pdf";

/** Hex SHA-256 of the file, the same value the engine stores as file_hash. */
export async function fileSha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The signed-in user's id, or null. */
export async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/**
 * Upload to <uid>/evidence/<uuid>.<ext> (never overwrites); returns the path. Check fileError(file) first.
 * expectedUid: the account the save started with; another account signed in meanwhile must not receive the file.
 */
export async function uploadEvidence(file: File, expectedUid: string | null): Promise<string> {
  const uid = await currentUserId();
  if (!uid) throw new Error("로그인이 필요합니다.");
  if (uid !== expectedUid) throw new Error("저장 중에 로그인한 계정이 바뀌었습니다. 화면을 새로고침한 뒤 다시 저장해 주세요.");
  const ext = extOf(file.name);
  if (!MIME[ext]) throw new Error("이 형식은 증빙으로 올릴 수 없습니다. 사진은 JPEG로 변환해 주세요."); // HEIC is converted before it gets here
  const path = `${uid}/evidence/${crypto.randomUUID()}.${ext}`;
  const r = await supabase.storage.from(BUCKET).upload(path, file, { contentType: MIME[ext], upsert: false });
  if (r.error) throw new Error("증빙 파일을 올리지 못했습니다. 잠시 후 다시 시도해 주세요.");
  return path;
}

/**
 * Attach evidence to an own draft/rejected row, or remove it (null). To keep a correction's inherited original,
 * pass its path with empty hash and fingerprint: the DB copies the original's values. Returns 중복 의심.
 */
export function attachEvidence(id: number, ev: EvidenceInput | null, allowDuplicate = false): Promise<boolean> {
  return write<boolean>("attach_evidence", {
    p_id: id,
    p_path: ev?.path ?? "",
    p_hash: ev?.hash ?? "",
    p_fingerprint: ev?.fingerprint ?? "",
    p_total: ev?.total ?? null,
    p_allow_duplicate: allowDuplicate,
  });
}

/** The author's "중복이 아님을 확인합니다". tx.updated_at goes back exactly as loaded. */
export async function clearDuplicate(tx: Pick<Transaction, "id" | "updated_at">): Promise<void> {
  await write<null>("clear_duplicate", { p_id: tx.id, p_expected_updated_at: tx.updated_at });
}

/** Short-lived link to view an evidence file (Storage RLS: officers who can read the row). */
export async function evidenceUrl(path: string): Promise<string> {
  const r = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (r.error || !r.data) throw new Error("증빙을 불러오지 못했습니다.");
  return r.data.signedUrl;
}

/** Signed URLs (10 minutes) of many evidence files in one call; a path Storage cannot sign is left out of the map. */
export async function evidenceUrls(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const r = await supabase.storage.from(BUCKET).createSignedUrls(paths, 600);
  if (r.error || !r.data) throw new Error("증빙을 불러오지 못했습니다.");
  for (const x of r.data) if (x.path && x.signedUrl && !x.error) out.set(x.path, x.signedUrl);
  return out;
}

// ---- 3계단 학생 명단·학생회비 (organization-wide; RLS returns rows only to officers of an open or pending year) ----

/** The whole roster of an organization, 학번 order. */
export function listStudents(orgId: number): Promise<Student[]> {
  return fetchAll<Student>((from, to) =>
    supabase.from("students").select("*", { count: "exact" }).eq("org_id", orgId).order("student_no").order("id").range(from, to),
  );
}

/** Students by internal id (a transaction's links, a request's student). */
export async function studentsByIds(ids: number[]): Promise<Student[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const r = await supabase.from("students").select("*").in("id", unique);
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as Student[];
}

export function listCohortFees(orgId: number): Promise<CohortFee[]> {
  return fetchAll<CohortFee>((from, to) =>
    supabase.from("cohort_fees").select("*", { count: "exact" }).eq("org_id", orgId).order("cohort").range(from, to),
  );
}

/** Every payment row of an organization: legacy ones and the links of transactions the caller can read. */
export function listStudentPayments(orgId: number): Promise<StudentPayment[]> {
  return fetchAll<StudentPayment>((from, to) =>
    supabase.from("student_payments").select("*", { count: "exact" }).eq("org_id", orgId).order("id").range(from, to),
  );
}

/** Student links of one transaction. */
export async function listPaymentLinks(transactionId: number): Promise<StudentPayment[]> {
  const r = await supabase.from("student_payments").select("*").eq("transaction_id", transactionId).order("id");
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as StudentPayment[];
}

/**
 * Approved 학생회비 deposits of every year (a student pays once, at entry: a 2025 payment still counts in 2026).
 * Only their links count as paid.
 */
export function listFeeEntries(orgId: number, feeCategoryId: number): Promise<Pick<Transaction, "id" | "amount">[]> {
  return fetchAll<Pick<Transaction, "id" | "amount">>((from, to) =>
    supabase
      .from("ledger_entries")
      .select("id, amount", { count: "exact" })
      .eq("org_id", orgId)
      .eq("kind", "income")
      .eq("category_id", feeCategoryId)
      .order("id")
      .range(from, to),
  );
}

/** Every refund row of an organization the caller can read (roster readers; those of other officers' drafts are hidden by RLS). */
export function listStudentRefunds(orgId: number): Promise<StudentRefund[]> {
  return fetchAll<StudentRefund>((from, to) =>
    supabase.from("student_refunds").select("*", { count: "exact" }).eq("org_id", orgId).order("id").range(from, to),
  );
}

/** 환불 expenses of every year (the student paid in some earlier year): the approved ones, those still to be decided and the rejected ones. */
export function listRefundEntries(orgId: number, refundCategoryId: number): Promise<RefundEntry[]> {
  return fetchAll<RefundEntry>((from, to) =>
    supabase
      .from("transactions")
      .select("id, amount, status, replaces_id", { count: "exact" })
      .eq("org_id", orgId)
      .eq("kind", "expense")
      .eq("category_id", refundCategoryId)
      .eq("action", "record")
      .in("status", ["draft", "confirming", "approving", "rejected", "approved"])
      .order("id")
      .range(from, to),
  );
}

/** Merge the department's roster by 학번 (officers of the open year). cohortDigits: how many leading digits give the year. */
export function importRoster(
  orgId: number,
  rows: RosterRow[],
  cohortDigits: 2 | 4,
): Promise<{ added: number; updated: number; unknown: number }> {
  return write("import_roster", { p_org: orgId, p_rows: rows, p_cohort_digits: cohortDigits });
}

/** Name and status of one student. s.updated_at goes back exactly as loaded. */
export async function updateStudent(s: Pick<Student, "id" | "updated_at">, name: string, status: StudentStatus): Promise<void> {
  await write<null>("update_student", { p_id: s.id, p_name: name, p_status: status, p_expected_updated_at: s.updated_at });
}

/** Replace the student links of an own draft/rejected 학생회비 income row; [] removes them all. */
export async function setPaymentLinks(transactionId: number, links: PaymentLink[]): Promise<void> {
  await write<null>("set_payment_links", {
    p_id: transactionId,
    p_links: links.map((l) => ({ student_id: l.student_id, amount: l.amount })),
  });
}

/** Everything the payment states need; empty rows for whoever cannot read the roster (RLS). */
export function loadFeeData(orgId: number): Promise<FeeData> {
  return cached(`fee_data:${orgId}`, () => loadFeeDataUncached(orgId));
}

async function loadFeeDataUncached(orgId: number): Promise<FeeData> {
  const categories = await listCategories(orgId);
  const fee = categories.find((c) => c.student_fee);
  const refund = categories.find((c) => c.student_refund);
  const [students, fees, payments, entries, refunds, refundRows] = await Promise.all([
    listStudents(orgId),
    listCohortFees(orgId),
    listStudentPayments(orgId),
    fee ? listFeeEntries(orgId, fee.id) : [],
    listStudentRefunds(orgId),
    refund ? listRefundEntries(orgId, refund.id) : [],
  ]);
  return {
    students,
    fees,
    payments,
    entries,
    refunds,
    refundEntries: refundRows.filter((t) => t.status === "approved"),
    openRefunds: refundRows.filter((t) => t.status !== "approved"),
  };
}

/** "이름(학번)" of the students named in student_cohort and legacy_payments requests; empty when there are none. */
export async function requestStudentNames(requests: ChangeRequest[]): Promise<Map<number, string>> {
  const ids: number[] = [];
  for (const r of requests) {
    if (r.kind === "student_cohort" || r.kind === "student_entry_type") {
      ids.push(Number(r.payload.student_id));
    } else if (r.kind === "legacy_payments" && Array.isArray(r.payload.rows)) {
      for (const row of r.payload.rows as { student_id?: unknown }[]) {
        if (row.student_id != null) ids.push(Number(row.student_id));
      }
    }
  }
  if (ids.length === 0) return new Map();
  // The paged roster, not studentsByIds: a legacy list of thousands of ids would overflow the request URL
  const wanted = new Set(ids);
  const students = (await listStudents(requests[0].org_id)).filter((s) => wanted.has(s.id));
  return new Map(students.map((s) => [s.id, `${s.name}(${s.student_no})`]));
}
