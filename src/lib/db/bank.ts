import type { BankImportResult, BankRow, ParsedBankRow } from "../../types/bank";
import { kstRange } from "../bank";
import { supabase } from "../supabase";
import { cached } from "./cache";
import { fetchAll, write } from "./ledger";

/** The DB message for a file that neither overlaps nor continues the stored rows (retry with allowGap). */
export const NOT_CONTINUOUS = "이미 있는 내역과 이어지지 않습니다";
/** The DB message for pairing a bank row that has another transaction already. */
export const ROW_ALREADY_PAIRED = "이미 다른 거래와 연결된 은행 내역입니다";
const LOAD_FAILED = "은행 거래내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

/** Stored rows of a year's dates (Korean time), oldest first. Readable by whoever can read the roster. */
export function listBankRows(orgId: number, startsOn: string, endsOn: string): Promise<BankRow[]> {
  const { from, to } = kstRange(startsOn, endsOn);
  return cached(`bank_rows:${orgId}:${from}:${to}`, () =>
    fetchAll<BankRow>((a, b) =>
      supabase
        .from("bank_rows")
        .select("*", { count: "exact" })
        .eq("org_id", orgId)
        .gte("occurred_at", from)
        .lt("occurred_at", to)
        .order("occurred_at")
        .order("id")
        .range(a, b),
    ),
  );
}

/** The newest stored row of the department, whatever year is on the screen. null = nothing is stored yet. */
export async function newestBankRow(orgId: number): Promise<Pick<BankRow, "occurred_at" | "balance"> | null> {
  const r = await supabase
    .from("bank_rows")
    .select("occurred_at, balance")
    .eq("org_id", orgId)
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (r.error) throw new Error(LOAD_FAILED);
  return r.data[0] ?? null;
}

/** Withdrawals of the year with no ledger transaction paired: the 증빙 필요 count. */
export function countEvidenceNeeded(orgId: number, startsOn: string, endsOn: string): Promise<number> {
  const { from, to } = kstRange(startsOn, endsOn);
  return cached(`evidence_needed:${orgId}:${from}:${to}`, async () => {
    const r = await supabase
      .from("bank_rows")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gt("out_amount", 0)
      .is("transaction_id", null)
      .gte("occurred_at", from)
      .lt("occurred_at", to);
    if (r.error || r.count == null) throw new Error(LOAD_FAILED);
    return r.count;
  });
}

/** Store a parsed file (oldest first). Refused when it neither overlaps nor continues the stored rows, unless allowGap. */
export function importBankRows(orgId: number, rows: ParsedBankRow[], allowGap: boolean): Promise<BankImportResult> {
  const p_rows = rows.map((r) => ({
    occurred_at: r.occurred_at,
    type_label: r.type_label,
    counterparty: r.counterparty,
    remit_memo: r.remit_memo,
    out_amount: r.out_amount,
    in_amount: r.in_amount,
    balance: r.balance,
  }));
  return write<BankImportResult>("import_bank_rows", { p_org: orgId, p_rows, p_allow_gap: allowGap });
}

export async function linkBankRow(rowId: number, txId: number): Promise<void> {
  await write<null>("link_bank_row", { p_row: rowId, p_tx: txId });
}

export async function unlinkBankRow(rowId: number): Promise<void> {
  await write<null>("unlink_bank_row", { p_row: rowId });
}
