import { supabase } from "../supabase";
import { fetchAll, write } from "./ledger";
import type { AuditLogEntry, FeePolicy, RefundLinkInput, StudentRefund, TransactionEvidence } from "../../types/ledger";

// 5-2 학생회비 환불과 추가 증빙. Policies are read by every officer; a refund link and the extra documents only by roster
// readers (RLS), so nothing of them is requested without that access. The single-row readers THROW on failure: a form
// that could not read what a row holds must never save over it (an empty result alone means "none").

const LOAD_FAILED = "환불 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

/** Every version of every year's refund rules of the organization. */
export function listFeePolicies(orgId: number): Promise<FeePolicy[]> {
  return fetchAll<FeePolicy>((from, to) =>
    supabase.from("fee_policies").select("*", { count: "exact" }).eq("org_id", orgId).order("id").range(from, to),
  );
}

/** The refund linked to one transaction, or null when it has none. */
export async function getRefundLink(transactionId: number): Promise<StudentRefund | null> {
  const r = await supabase.from("student_refunds").select("*").eq("transaction_id", transactionId).limit(1);
  if (r.error) throw new Error(LOAD_FAILED);
  return (r.data as StudentRefund[])[0] ?? null;
}

/**
 * Link (or, with null, unlink) the student a refund is paid to; the transaction is an own draft/rejected 환불 expense.
 * Never call it without roster access: null would remove a link the caller cannot even see.
 */
export async function setRefundLink(transactionId: number, link: RefundLinkInput | null): Promise<void> {
  await write<null>("set_refund_link", { p_transaction_id: transactionId, p_link: link });
}

/** The extra documents of one transaction, oldest first. */
export async function listTransactionEvidences(transactionId: number): Promise<TransactionEvidence[]> {
  const r = await supabase.from("transaction_evidences").select("*").eq("transaction_id", transactionId).order("id");
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as TransactionEvidence[];
}

/** Attach a file already in the caller's evidence folder (or a document of the row being corrected, with its own hash). */
export function addTransactionEvidence(transactionId: number, path: string, hash: string, label: string): Promise<number> {
  return write<number>("add_transaction_evidence", { p_transaction_id: transactionId, p_path: path, p_hash: hash, p_label: label });
}

export async function removeTransactionEvidence(id: number): Promise<void> {
  await write<null>("remove_transaction_evidence", { p_id: id });
}

/** Audit entries of a transaction's refund link and extra documents (their row_id is their own id, so they are found by transaction_id). */
export async function listLinkHistory(transactionId: number): Promise<AuditLogEntry[]> {
  const r = await supabase
    .from("audit_log")
    .select("*")
    .in("table_name", ["student_refunds", "transaction_evidences"])
    .or(`new_row->>transaction_id.eq.${transactionId},old_row->>transaction_id.eq.${transactionId}`)
    .order("id");
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data as AuditLogEntry[];
}
