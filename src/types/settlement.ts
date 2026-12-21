/** Settlement screen (6-0): the period report, the evidence sheet and the bank reconciliation, built in the browser from the ledger. */

export type SettlementMode = "public" | "internal";

export type PdfDocType = "report" | "handover" | "bank" | "evidence";

/** Body of POST /api/v1/settlement/export-pdf (Engine api/settlement_pdf.py). Left-out fields take the server's defaults:
 * the whole year, 공개용, no names, nothing excluded. A handover has no period. */
export interface SettlementPdfRequest {
  doc_type: PdfDocType;
  fiscal_year_id: number;
  date_from?: string;
  date_to?: string;
  mode?: SettlementMode; // report only
  with_counterparty?: boolean; // bank only
  exclude_ids?: number[]; // evidence only: transaction ids, up to 200
}

/** A period inside one fiscal year, both ends inclusive, YYYY-MM-DD. */
export interface SettlementPeriod {
  from: string;
  to: string;
}

/** One approved income or expense of the period, newest last, with the running balance after it. */
export interface SettlementRow {
  id: number;
  occurred_on: string;
  kind: "income" | "expense";
  category: string;
  event: string; // '' = none
  counterparty: string; // blank for income and for student money: see buildReport
  summary: string; // the category name instead of the typed text for student money
  income: number; // 0 for an expense
  expense: number; // 0 for an income
  balance: number;
  prior_year_correction: boolean;
}

/** Totals of one category or event; count = number of rows. */
export interface SettlementSum {
  name: string;
  income: number;
  expense: number;
  count: number;
}

export interface SettlementReport {
  orgName: string;
  year: number;
  cabinetName: string; // '' = none
  period: SettlementPeriod;
  opening: number; // balance before the period (carryover + earlier rows)
  periodIncome: number;
  periodExpense: number;
  closing: number; // opening + periodIncome - periodExpense
  rows: SettlementRow[];
  categories: SettlementSum[]; // income categories first, then expense; inside each, largest total first, then by name
  events: SettlementSum[]; // rows with an event only, by name
}

/** An approved expense with its one evidence file. */
export interface EvidenceItem {
  id: number;
  occurred_on: string;
  summary: string;
  amount: number;
  path: string; // Storage path; '' = no evidence
}

/** What the 4-up sheet prints: photos in order, PDFs and missing evidence listed, student money left out. */
export interface EvidenceSheetData {
  images: EvidenceItem[]; // jpg / jpeg / png / webp
  pdfs: EvidenceItem[]; // cannot be drawn as an image: listed on the last page
  missing: EvidenceItem[]; // approved expenses without evidence
  studentMoneyOmitted: number; // rows left out because their category is student money (학생회비·환불·행사 참가비)
}

/** The bank rows of the period against the ledger. */
export interface BankRecon {
  rows: ReconRow[]; // period order
  linked: number; // rows paired with a transaction
  needEvidence: number; // withdrawals without a pair
  unlinkedIn: number; // deposits without a pair
  bankOpening: number | null; // balance before the first row; null = no rows
  bankClosing: number | null; // balance after the last row; null = no rows
  ledgerClosing: number; // the period's closing balance in the ledger
  difference: number | null; // bankClosing - ledgerClosing; null = no rows
}

export type ReconStatus = "linked" | "need_evidence" | "unlinked_in";

export interface ReconRow {
  id: number;
  occurred_at: string; // YYYY-MM-DD HH:MM in Korea time
  type_label: string; // 적요
  counterparty: string; // 보낸분/받는분: printed only when the sheet is asked to
  in_amount: number;
  out_amount: number;
  balance: number;
  status: ReconStatus;
  transaction_id: number | null;
}
