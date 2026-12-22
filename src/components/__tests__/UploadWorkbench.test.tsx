import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UploadWorkbench from "../UploadWorkbench";
import { batchReceipts, confirmReceipt, heicToJpeg, ocrReceipt } from "../../lib/api";
import type { BatchFileOutcome, ReceiptOut } from "../../types/receipt";

vi.mock("../../lib/api", () => ({
  MAX_BATCH_FILES: 20,
  ALLOWED_EXTENSIONS: [".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"],
  fileError: (f: File) => (/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(f.name) ? null : "지원하지 않는 형식입니다."),
  isHeic: (f: File) => /\.(heic|heif)$/i.test(f.name),
  heicToJpeg: vi.fn(),
  ocrReceipt: vi.fn(),
  batchReceipts: vi.fn(),
  confirmReceipt: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const receipt = (name: string): ReceiptOut => ({
  merchant_name: name, raw_merchant_name: name, business_number: "", transaction_date: "", subtotal: null, tax: null,
  total_amount: 0, discount_amount: null, representative: "", approval_number: "", file_hash: "h", items: [],
  suggested_merchant_name: "", merchant_confidence: null, receipt_fingerprint: "", image_path: "",
  duplicate_of_id: null, duplicate_reason: "", validation: null,
});
const outcome = (o: Partial<BatchFileOutcome>): BatchFileOutcome => ({
  filename: "", status: "ok", receipt: null, receipt_id: null, duplicate_of_id: null, error: null, ...o,
});
const png = (n: string) => new File(["x"], n, { type: "image/png" });
const pick = (...files: File[]) => fireEvent.change(screen.getByLabelText("영수증 파일"), { target: { files } });

// editors of non-selected items stay mounted but hidden
const merchantInput = () => screen.getAllByLabelText("상호").find((el) => !el.closest("[hidden]"))!;

beforeEach(() => {
  vi.mocked(heicToJpeg).mockReset();
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:mock");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

describe("UploadWorkbench: 아이폰 사진(HEIC)", () => {
  const heic = () => new File(["h"], "IMG_1.HEIC");

  it("미리보기는 서버가 만든 JPEG로, 인식은 원본 그대로 보낸다", async () => {
    const jpeg = new File(["j"], "IMG_1.jpg", { type: "image/jpeg" });
    vi.mocked(heicToJpeg).mockResolvedValue(jpeg);
    vi.mocked(ocrReceipt).mockResolvedValue(receipt("한가게"));
    const original = heic();
    render(<UploadWorkbench />);
    pick(original);
    expect(await screen.findByAltText("IMG_1.HEIC 미리보기")).toBeInTheDocument();
    expect(heicToJpeg).toHaveBeenCalledWith(original);
    expect(URL.createObjectURL).toHaveBeenCalledWith(jpeg); // the frame shows the JPEG
    await userEvent.click(screen.getByRole("button", { name: /인식 시작/ }));
    await waitFor(() => expect(ocrReceipt).toHaveBeenCalledWith(original, undefined)); // the server reads the HEIC itself
  });

  it("미리보기를 못 만들어도 인식은 막지 않는다", async () => {
    vi.mocked(heicToJpeg).mockRejectedValue(new Error("x"));
    vi.mocked(ocrReceipt).mockResolvedValue(receipt("한가게"));
    render(<UploadWorkbench />);
    pick(heic());
    expect(await screen.findByText(/미리보기를 만들 수 없습니다/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /인식 시작/ }));
    await waitFor(() => expect(ocrReceipt).toHaveBeenCalledTimes(1));
  });

  it("일반 사진은 서버에 변환을 부탁하지 않는다", async () => {
    render(<UploadWorkbench />);
    pick(png("a.png"));
    expect(await screen.findByAltText("a.png 미리보기")).toBeInTheDocument();
    expect(heicToJpeg).not.toHaveBeenCalled();
  });
});

describe("UploadWorkbench", () => {
  it("1 file uses ocrReceipt and shows the editor", async () => {
    vi.mocked(ocrReceipt).mockResolvedValue(receipt("한가게"));
    render(<UploadWorkbench />);
    pick(png("a.png"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    expect(await screen.findByLabelText("상호")).toHaveValue("한가게");
    expect(ocrReceipt).toHaveBeenCalledTimes(1);
    expect(batchReceipts).not.toHaveBeenCalled();
    expect(screen.getByText("완료")).toBeInTheDocument();
  });

  it("2 files use batchReceipts with autoSave; skipped outcome is selectable and editable", async () => {
    vi.mocked(batchReceipts).mockResolvedValue([
      outcome({ status: "skipped", receipt: receipt("건너뜀가게") }),
      outcome({ status: "error", error: "깨진 파일" }),
    ]);
    render(<UploadWorkbench />);
    pick(png("a.png"), png("b.png"));
    await userEvent.click(screen.getByLabelText("자동 저장"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    await waitFor(() => expect(batchReceipts).toHaveBeenCalledTimes(1));
    expect(vi.mocked(batchReceipts).mock.calls[0][1]).toBe(true);
    expect(vi.mocked(batchReceipts).mock.calls[0][0].map((f) => f.name)).toEqual(["a.png", "b.png"]);
    expect(await screen.findByText("건너뜀")).toBeInTheDocument();
    expect(screen.getByText("오류")).toBeInTheDocument();
    expect(ocrReceipt).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "a.png" }));
    const merchant = await screen.findByLabelText("상호");
    await userEvent.clear(merchant);
    await userEvent.type(merchant, "수정");
    expect(merchant).toHaveValue("수정");
  });

  it("keeps unsaved edits when switching between queue items", async () => {
    vi.mocked(batchReceipts).mockResolvedValue([
      outcome({ receipt: receipt("A가게") }),
      outcome({ receipt: receipt("B가게") }),
    ]);
    render(<UploadWorkbench />);
    pick(png("a.png"), png("b.png"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    await screen.findAllByText("완료");
    await userEvent.click(screen.getByRole("button", { name: "a.png" }));
    await userEvent.type(merchantInput(), "수정");
    await userEvent.click(screen.getByRole("button", { name: "b.png" }));
    expect(merchantInput()).toHaveValue("B가게");
    await userEvent.click(screen.getByRole("button", { name: "a.png" }));
    expect(merchantInput()).toHaveValue("A가게수정");
  });

  it("keeps edits of other items after removing the selected one", async () => {
    vi.mocked(batchReceipts).mockResolvedValue([
      outcome({ receipt: receipt("A가게") }),
      outcome({ receipt: receipt("B가게") }),
    ]);
    render(<UploadWorkbench />);
    pick(png("a.png"), png("b.png"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    await screen.findAllByText("완료");
    await userEvent.click(screen.getByRole("button", { name: "b.png" }));
    await userEvent.type(merchantInput(), "수정");
    await userEvent.click(screen.getByRole("button", { name: "a.png" }));
    await userEvent.click(screen.getByRole("button", { name: "a.png 제거" }));
    await userEvent.click(screen.getByRole("button", { name: "b.png" }));
    expect(merchantInput()).toHaveValue("B가게수정");
  });

  const save = async () => {
    await userEvent.click(screen.getAllByRole("button", { name: "확정 저장" }).find((el) => !el.closest("[hidden]"))!);
    return vi.mocked(confirmReceipt).mock.calls.at(-1)![0];
  };
  const visible = (label: string) => screen.getAllByLabelText(label).find((el) => !el.closest("[hidden]"))!;

  it("sends the ocr_token from OCR with confirm, unchanged after editing amount, merchant and date", async () => {
    vi.mocked(confirmReceipt).mockResolvedValue(null);
    vi.mocked(ocrReceipt).mockResolvedValue({ ...receipt("한가게"), ocr_token: "payload.sig" });
    render(<UploadWorkbench />);
    pick(png("a.png"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    for (const [label, value] of [["상호", "고친가게"], ["총액", "999"], ["거래일", "2026-05-01"]]) {
      const input = await screen.findByLabelText(label);
      await userEvent.clear(input);
      await userEvent.type(input, value);
    }
    const sent = await save();
    expect(sent.ocr_token).toBe("payload.sig");
    expect(sent.receipt).toMatchObject({ merchant_name: "고친가게", total_amount: 999, transaction_date: "2026-05-01" });
    expect(sent.receipt).not.toHaveProperty("ocr_token"); // top level only, where the server reads it
  });

  it("each batch result sends its own ocr_token", async () => {
    vi.mocked(confirmReceipt).mockResolvedValue(null);
    vi.mocked(batchReceipts).mockResolvedValue([
      outcome({ receipt: { ...receipt("A가게"), ocr_token: "token-a" } }),
      outcome({ status: "duplicate", receipt: { ...receipt("B가게"), ocr_token: "token-b", duplicate_of_id: 3 } }),
    ]);
    render(<UploadWorkbench />);
    pick(png("a.png"), png("b.png"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    await screen.findByText("중복");
    await userEvent.click(screen.getByRole("button", { name: "b.png" }));
    expect(visible("상호")).toHaveValue("B가게");
    expect((await save()).ocr_token).toBe("token-b");
    await userEvent.click(screen.getByRole("button", { name: "a.png" }));
    expect((await save()).ocr_token).toBe("token-a");
  });

  it("1 file with auto-save uses batchReceipts", async () => {
    vi.mocked(batchReceipts).mockResolvedValue([outcome({ receipt: receipt("A"), receipt_id: 5 })]);
    render(<UploadWorkbench />);
    pick(png("a.png"));
    await userEvent.click(screen.getByLabelText("자동 저장"));
    await userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
    expect(await screen.findByText("저장됨")).toBeInTheDocument();
    expect(ocrReceipt).not.toHaveBeenCalled();
    expect(vi.mocked(batchReceipts).mock.calls[0][1]).toBe(true);
  });

  it("rejects a bad extension with an error and does not queue it", () => {
    render(<UploadWorkbench />);
    pick(new File(["x"], "a.txt", { type: "text/plain" }));
    expect(screen.getByRole("alert")).toHaveTextContent("a.txt: 지원하지 않는 형식입니다.");
    expect(screen.queryByText("대기")).not.toBeInTheDocument();
  });

  it("revokes the object URL when the file is removed", async () => {
    render(<UploadWorkbench />);
    pick(png("a.png"));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(screen.getByAltText("a.png 미리보기")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "a.png 제거" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    expect(within(document.body).queryByText("a.png")).not.toBeInTheDocument();
  });
});

describe("UploadWorkbench: 조직(org_id)", () => {
  const A = 1;
  const B = 2;
  const start = () => userEvent.click(screen.getByRole("button", { name: "인식 시작" }));
  const show = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  const save = async () => {
    await userEvent.click(screen.getAllByRole("button", { name: "확정 저장" }).find((el) => !el.closest("[hidden]"))!);
    return vi.mocked(confirmReceipt).mock.calls.at(-1)![0];
  };

  beforeEach(() => {
    vi.mocked(ocrReceipt).mockReset().mockResolvedValue(receipt("한가게"));
    vi.mocked(batchReceipts).mockReset();
    vi.mocked(confirmReceipt).mockReset().mockResolvedValue(null);
  });

  it("인식한 조직의 org_id를 보내고, 인식 뒤 조직을 바꿔도 저장은 그 조직으로 간다", async () => {
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"));
    await start();
    await screen.findByLabelText("상호");
    expect(vi.mocked(ocrReceipt).mock.calls[0][1]).toBe(A);
    rerender(<UploadWorkbench orgId={B} />);
    expect((await save()).org_id).toBe(A);
  });

  it("올린 뒤 조직을 바꾸고 인식하면 인식을 시작한 조직이다", async () => {
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"));
    rerender(<UploadWorkbench orgId={B} />);
    await start();
    await screen.findByLabelText("상호");
    expect(vi.mocked(ocrReceipt).mock.calls[0][1]).toBe(B);
    expect((await save()).org_id).toBe(B);
  });

  it("인식 중에 조직을 바꿔도 그 영수증은 시작한 조직이다", async () => {
    let finish!: (r: ReceiptOut) => void;
    vi.mocked(ocrReceipt).mockReturnValue(new Promise<ReceiptOut>((resolve) => (finish = resolve)));
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"));
    await start();
    rerender(<UploadWorkbench orgId={B} />);
    finish(receipt("늦은가게"));
    await screen.findByLabelText("상호");
    expect((await save()).org_id).toBe(A);
  });

  it("실패한 파일을 다른 조직에서 다시 인식하면 새 조직이다", async () => {
    vi.mocked(ocrReceipt).mockRejectedValueOnce(new Error("서버 오류"));
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"));
    await start();
    await screen.findByText("오류");
    rerender(<UploadWorkbench orgId={B} />);
    await start();
    await screen.findByLabelText("상호");
    expect((await save()).org_id).toBe(B);
  });

  it("대기열에 두 조직의 영수증이 있으면 각자 자기 조직으로 저장한다", async () => {
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"));
    await start();
    await screen.findByLabelText("상호");
    rerender(<UploadWorkbench orgId={B} />);
    pick(png("b.png"));
    await start();
    await waitFor(() => expect(screen.getAllByLabelText("상호")).toHaveLength(2));
    await show("b.png");
    expect((await save()).org_id).toBe(B);
    await show("a.png");
    expect((await save()).org_id).toBe(A);
  });

  it("일괄 인식(자동 저장 포함)도 그 조직의 org_id를 보내고, 건너뛴 건의 저장도 같다", async () => {
    vi.mocked(batchReceipts).mockResolvedValue([outcome({ status: "skipped", receipt: receipt("A가게") }), outcome({ receipt_id: 3 })]);
    const { rerender } = render(<UploadWorkbench orgId={A} />);
    pick(png("a.png"), png("b.png"));
    await userEvent.click(screen.getByLabelText("자동 저장"));
    await start();
    await screen.findByText("건너뜀");
    expect(vi.mocked(batchReceipts).mock.calls[0].slice(1)).toEqual([true, A]);
    rerender(<UploadWorkbench orgId={B} />);
    expect((await save()).org_id).toBe(A);
  });

  it("조직이 없으면 org_id를 보내지 않는다", async () => {
    render(<UploadWorkbench />);
    pick(png("a.png"));
    await start();
    await screen.findByLabelText("상호");
    expect(vi.mocked(ocrReceipt).mock.calls[0][1]).toBeUndefined();
    expect((await save()).org_id).toBeUndefined();
  });
});
