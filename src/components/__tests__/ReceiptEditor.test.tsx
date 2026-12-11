import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ReceiptEditor from "../ReceiptEditor";
import { confirmReceipt } from "../../lib/api";
import { notify } from "../Toast";

vi.mock("../Toast");
import type { LineItemOut, ReceiptOut } from "../../types/receipt";

vi.mock("../../lib/api", () => ({
  confirmReceipt: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const item = (o: Partial<LineItemOut>): LineItemOut => ({
  name: "콜라",
  quantity: 1,
  unit_price: 1500,
  amount: 1500,
  barcode: "880",
  raw_name: "COLA",
  confidence: 0.9,
  raw_line: "COLA 1 1500",
  suggested_name: "",
  match_score: null,
  ...o,
});

const make = (o: Partial<ReceiptOut> = {}): ReceiptOut => ({
  merchant_name: "가게",
  raw_merchant_name: "GAGE",
  business_number: "123-45-67890",
  transaction_date: "2026-01-02",
  subtotal: null,
  tax: null,
  total_amount: 1500,
  discount_amount: null,
  representative: "",
  approval_number: "",
  file_hash: "hash1",
  items: [item({})],
  suggested_merchant_name: "",
  merchant_confidence: null,
  receipt_fingerprint: "fp",
  image_path: "",
  duplicate_of_id: null,
  duplicate_reason: "",
  validation: null,
  ...o,
});

const saved = { receipt_id: 7, is_duplicate: false, duplicate_reason: "", image_path: "", image_backfilled: false, updated_existing: false };
const lastPayload = () => vi.mocked(confirmReceipt).mock.calls.at(-1)![0];

describe("ReceiptEditor", () => {
  it("editing an item amount flips the balance badge", async () => {
    const user = userEvent.setup();
    render(<ReceiptEditor receipt={make()} file={null} onSaved={() => {}} />);
    expect(screen.getByTestId("balance-badge")).toHaveTextContent("일치");
    const amount = screen.getByLabelText("품목 1 금액");
    await user.clear(amount);
    await user.type(amount, "1000");
    expect(screen.getByTestId("balance-badge")).toHaveTextContent("불일치 (차액 500원)");
    await user.clear(amount);
    await user.type(amount, "1500");
    expect(screen.getByTestId("balance-badge")).toHaveTextContent("일치");
  });

  it("shows 합계 없음 when there is no total or subtotal", () => {
    render(<ReceiptEditor receipt={make({ total_amount: null })} file={null} onSaved={() => {}} />);
    expect(screen.getByTestId("balance-badge")).toHaveTextContent("합계 없음");
  });

  it("keeps a negative discount row, quantity 0, and raw fields in the confirm payload", async () => {
    const user = userEvent.setup();
    vi.mocked(confirmReceipt).mockResolvedValue(saved);
    const onSaved = vi.fn();
    const file = new File(["x"], "r.png", { type: "image/png" });
    render(<ReceiptEditor receipt={make({ total_amount: 1000 })} file={file} onSaved={onSaved} />);
    await user.click(screen.getByText("품목 추가"));
    await user.type(screen.getByLabelText("품목 2 이름"), "할인");
    const amount2 = screen.getByLabelText("품목 2 금액");
    await user.clear(amount2);
    await user.type(amount2, "-500");
    const qty1 = screen.getByLabelText("품목 1 수량");
    await user.clear(qty1);
    await user.type(qty1, "0");
    expect(screen.getByTestId("balance-badge")).toHaveTextContent("일치");

    await user.click(screen.getByRole("button", { name: "확정 저장" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    const req = lastPayload();
    expect(req.source_filename).toBe("r.png");
    expect(req.learn_catalog_only).toBe(false);
    expect(req.receipt.file_hash).toBe("hash1");
    expect(req.receipt.raw_merchant_name).toBe("GAGE");
    expect(req.receipt.items[0]).toMatchObject({ raw_name: "COLA", raw_line: "COLA 1 1500", barcode: "880", confidence: 0.9, quantity: 0 });
    expect(req.receipt.items[1]).toMatchObject({ name: "할인", amount: -500 });
    expect(vi.mocked(confirmReceipt).mock.calls.at(-1)![1]).toBe(file);
    expect(screen.getByRole("status")).toHaveTextContent("저장 완료 #7");
    expect(notify).toHaveBeenCalledWith("영수증이 저장되었습니다.");
  });

  it("keeps decimal text visible and blocks saving (the API fields are whole won)", async () => {
    const user = userEvent.setup();
    render(<ReceiptEditor receipt={make()} file={null} onSaved={() => {}} />);
    const amount = screen.getByLabelText("품목 1 금액");
    await user.clear(amount);
    await user.type(amount, "12.5");
    expect(amount).toHaveValue("12.5"); // never silently turned into 125
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(amount).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByRole("button", { name: "확정 저장" })).toBeDisabled();
    expect(screen.getByText("금액·수량은 원 단위 정수로 입력해야 저장할 수 있습니다.")).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, "-500");
    expect(screen.getByRole("button", { name: "확정 저장" })).toBeEnabled();
  });

  it("blocks saving while a number is half-typed, then allows it", async () => {
    const user = userEvent.setup();
    render(<ReceiptEditor receipt={make()} file={null} onSaved={() => {}} />);
    const amount = screen.getByLabelText("품목 1 금액");
    await user.clear(amount);
    await user.type(amount, "-");
    expect(screen.getByRole("button", { name: "확정 저장" })).toBeDisabled();
    await user.type(amount, "5");
    expect(screen.getByRole("button", { name: "확정 저장" })).toBeEnabled();
  });

  it("empty nullable header amount becomes null", async () => {
    const user = userEvent.setup();
    vi.mocked(confirmReceipt).mockResolvedValue(null);
    render(<ReceiptEditor receipt={make({ tax: 100 })} file={null} onSaved={() => {}} />);
    await user.clear(screen.getByLabelText("세액"));
    await user.click(screen.getByRole("button", { name: "확정 저장" }));
    await waitFor(() => expect(lastPayload().receipt.tax).toBeNull());
    expect(lastPayload().source_filename).toBe("");
  });

  it("suggestion chips apply the suggested names", async () => {
    const user = userEvent.setup();
    render(
      <ReceiptEditor
        receipt={make({ suggested_merchant_name: "진짜가게", items: [item({ suggested_name: "코카콜라" })] })}
        file={null}
        onSaved={() => {}}
      />,
    );
    await user.click(screen.getByText("추천: 진짜가게"));
    expect(screen.getByLabelText("상호")).toHaveValue("진짜가게");
    expect(screen.queryByText("추천: 진짜가게")).not.toBeInTheDocument();
    await user.click(screen.getByText("추천: 코카콜라"));
    expect(screen.getByLabelText("품목 1 이름")).toHaveValue("코카콜라");
  });

  it("duplicate warning with update_if_duplicate checkbox sent in payload", async () => {
    const user = userEvent.setup();
    vi.mocked(confirmReceipt).mockResolvedValue({ ...saved, is_duplicate: true, updated_existing: true });
    render(<ReceiptEditor receipt={make({ duplicate_of_id: 3 })} file={null} onSaved={() => {}} />);
    expect(screen.getByText(/#3/)).toBeInTheDocument();
    const box = screen.getByRole("checkbox");
    expect(box).not.toBeChecked();
    await user.click(box);
    await user.click(screen.getByRole("button", { name: "확정 저장" }));
    await waitFor(() => expect(lastPayload().update_if_duplicate).toBe(true));
    expect(await screen.findByRole("status")).toHaveTextContent("기존 영수증 갱신됨");
  });

  it("shows reject reasons and the API error message on failure", async () => {
    vi.mocked(confirmReceipt).mockRejectedValue(new Error("형식 거부: 영수증이 아님"));
    const validation = {
      items_sum: 0, expected_total: null, diff_amount: 0, is_balanced: false, has_low_confidence: false,
      business_number_valid: null, tax_consistent: null, blur_score: null, warnings: [],
      format_status: "reject" as const, format_message: "", format_reasons: ["사업자번호 없음"], image_quality_poor: false,
    };
    render(<ReceiptEditor receipt={make({ validation })} file={null} onSaved={() => {}} />);
    expect(screen.getByText("사업자번호 없음")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "확정 저장" }));
    expect(await screen.findByText("형식 거부: 영수증이 아님")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "확정 저장" })).toBeEnabled();
  });
});
