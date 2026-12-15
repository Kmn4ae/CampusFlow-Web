// Engine 20261217_bank_rows.sql and POST /api/v1/bank/parse-kb-pdf, 1:1.

/** One row the parser returns (oldest first); occurred_at is "YYYY-MM-DD HH:MM:SS" in Korean time as printed. */
export interface ParsedBankRow {
  occurred_at: string;
  type_label: string; // 적요
  counterparty: string; // 보낸분/받는분
  remit_memo: string; // 송금메모, '' when the bank printed "-"
  out_amount: number; // exactly one of out and in is above 0
  in_amount: number;
  balance: number; // after this row
}

/** A stored row (bank_rows). occurred_at is timestamptz as PostgREST prints it: convert with kstText. */
export interface BankRow extends ParsedBankRow {
  id: number;
  org_id: number;
  seq: number;
  transaction_id: number | null; // the ledger transaction it is paired with (one row per transaction)
  imported_by: string | null;
  imported_at: string;
}

export interface BankImportResult {
  added: number;
  skipped: number; // already stored
}
