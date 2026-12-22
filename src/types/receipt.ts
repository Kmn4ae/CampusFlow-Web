// 1:1 with CampusFlow-Engine api/schemas.py (Pydantic models). Keep field names in snake_case.

export interface LineItemOut {
  name: string;
  quantity: number; // 0 is valid; never coerce to 1
  unit_price: number | null;
  amount: number; // negative for discount lines (e.g. -500)
  barcode: string;
  raw_name: string; // OCR-time text
  confidence: number;
  raw_line: string;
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

export interface ReceiptOut {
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
  items: LineItemOut[];
  suggested_merchant_name: string;
  merchant_confidence: number | null;
  receipt_fingerprint: string;
  image_path: string;
  duplicate_of_id: number | null;
  duplicate_reason: string;
  validation: ReceiptValidationOut | null;
}
