// 1:1 with CampusFlow-Engine api/schemas.py (Pydantic models). Keep field names in snake_case.

export interface LineItemIn {
  name: string;
  quantity: number; // 0 is valid; never coerce to 1
  unit_price: number | null;
  amount: number; // negative for discount lines (e.g. -500)
  barcode: string;
  raw_name: string; // OCR-time text: alias learning compares it with the confirmed name
  confidence: number;
  raw_line: string;
}

export interface LineItemOut extends LineItemIn {
  suggested_name: string;
  match_score: number | null;
}

export type FormatStatus = "pass" | "review" | "reject" | "";

export interface ReceiptValidationOut {
  items_sum: number;
  expected_total: number | null;
  diff_amount: number;
  is_balanced: boolean;
  has_low_confidence: boolean;
  business_number_valid: boolean | null;
  tax_consistent: boolean | null;
  blur_score: number | null;
  warnings: string[];
  format_status: FormatStatus;
  format_message: string;
  format_reasons: string[];
  image_quality_poor: boolean;
}

interface ReceiptFields {
  merchant_name: string;
  raw_merchant_name: string;
  business_number: string;
  transaction_date: string;
  subtotal: number | null;
  tax: number | null;
  total_amount: number | null;
  discount_amount: number | null;
  representative: string;
  approval_number: string;
  file_hash: string;
}

export interface ReceiptIn extends ReceiptFields {
  items: LineItemIn[];
}

export interface ReceiptOut extends ReceiptFields {
  items: LineItemOut[];
  suggested_merchant_name: string;
  merchant_confidence: number | null;
  receipt_fingerprint: string;
  image_path: string;
  duplicate_of_id: number | null;
  duplicate_reason: string;
  validation: ReceiptValidationOut | null;
  ocr_token?: string; // signed by the server; send it back unchanged with /receipts/confirm
}

export interface ConfirmReceiptRequest {
  receipt: ReceiptIn;
  update_if_duplicate: boolean;
  learn_catalog_only: boolean;
  org_id?: number; // the org whose catalog learns this receipt; without it the server saves and learns nothing
  source_filename: string;
  ocr_token?: string;
  edit_reason?: string; // accepted by the server, not stored yet; no input for it
}

export interface SaveResultOut {
  receipt_id: number;
  is_duplicate: boolean;
  duplicate_reason: string;
  image_path: string;
  image_backfilled: boolean;
  updated_existing: boolean;
}

export interface ReceiptSummaryOut {
  id: number;
  source_filename: string;
  merchant_name: string;
  business_number: string;
  transaction_date: string;
  total_amount: number | null;
  is_balanced: boolean;
  image_path: string;
  created_at: string;
}

export interface ReceiptDetailItemOut {
  line_order: number;
  name: string;
  barcode: string;
  quantity: number;
  unit_price: number | null;
  amount: number;
  confidence: number;
  raw_line: string;
}

export interface ReceiptDetailOut extends ReceiptSummaryOut {
  file_hash: string;
  receipt_fingerprint: string;
  representative: string;
  approval_number: string;
  subtotal: number | null;
  tax: number | null;
  discount_amount: number | null;
  items_sum: number;
  business_number_valid: boolean | null;
  tax_consistent: boolean | null;
  blur_score: number | null;
  warnings: string[];
  updated_at: string;
  items: ReceiptDetailItemOut[];
}

export type BatchStatus = "ok" | "duplicate" | "skipped" | "error";

export interface BatchFileOutcome {
  filename: string;
  status: BatchStatus;
  receipt: ReceiptOut | null;
  receipt_id: number | null;
  duplicate_of_id: number | null;
  error: string | null;
}

export interface ImageUrlOut {
  url: string;
  expires_in: number;
}

/** The editable part of an OCR result, keeping every raw/OCR field the backend learns from. */
export function toReceiptIn(r: ReceiptOut | ReceiptIn): ReceiptIn {
  return {
    merchant_name: r.merchant_name,
    raw_merchant_name: r.raw_merchant_name,
    business_number: r.business_number,
    transaction_date: r.transaction_date,
    subtotal: r.subtotal,
    tax: r.tax,
    total_amount: r.total_amount,
    discount_amount: r.discount_amount,
    representative: r.representative,
    approval_number: r.approval_number,
    file_hash: r.file_hash,
    items: r.items.map((it) => ({
      name: it.name,
      quantity: it.quantity,
      unit_price: it.unit_price,
      amount: it.amount,
      barcode: it.barcode,
      raw_name: it.raw_name,
      confidence: it.confidence,
      raw_line: it.raw_line,
    })),
  };
}
