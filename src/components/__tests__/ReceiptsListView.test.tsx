import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../lib/api";
import type { ReceiptDetailOut, ReceiptSummaryOut } from "../../types/receipt";
import { notify } from "../Toast";
import ReceiptsListView from "../ReceiptsListView";

vi.mock("../../lib/api");
vi.mock("../Toast");

const summary = (id: number, image_path = ""): ReceiptSummaryOut => ({
  id,
  source_filename: `file${id}.jpg`,
  merchant_name: `상점${id}`,
  business_number: "",
  transaction_date: "2026-01-0" + id,
  total_amount: id * 1000,
  is_balanced: id % 2 === 1,
  image_path,
  created_at: "",
});

const detail = (id: number, image_path: string): ReceiptDetailOut => ({
  ...summary(id, image_path),
  file_hash: "",
  receipt_fingerprint: "",
  representative: "",
  approval_number: "A1",
  subtotal: null,
  tax: null,
  discount_amount: null,
  items_sum: 1000,
  business_number_valid: null,
  tax_consistent: null,
  blur_score: null,
  warnings: [],
  updated_at: "",
  items: [],
});

beforeEach(() => {
  vi.mocked(api.listReceipts).mockResolvedValue([summary(1), summary(2), summary(3)]);
});

describe("ReceiptsListView", () => {
  it("exports the selected ids", async () => {
    const user = userEvent.setup();
    render(<ReceiptsListView />);
    await user.click(await screen.findByLabelText("상점1 선택"));
    await user.click(screen.getByLabelText("상점3 선택"));
    await user.click(screen.getByRole("button", { name: /엑셀 다운로드/ }));
    expect(api.exportExcel).toHaveBeenCalledWith([1, 3]);
  });

  it("deletes only after confirm", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getReceipt).mockResolvedValue(detail(2, ""));
    vi.mocked(api.deleteReceipt).mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ReceiptsListView />);

    await user.click(await screen.findByRole("button", { name: "상점2" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "삭제" }));
    expect(api.deleteReceipt).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    confirm.mockReturnValue(true);
    vi.mocked(api.listReceipts).mockResolvedValue([summary(1), summary(3)]);
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    expect(api.deleteReceipt).toHaveBeenCalledWith(2);
    expect(notify).toHaveBeenCalledWith("영수증이 삭제되었습니다.");
    await waitFor(() => expect(screen.queryByText("상점2")).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["scan.pdf", "iframe"],
    ["scan.JPG", "img"],
  ])("renders %s as <%s>", async (path, tag) => {
    const user = userEvent.setup();
    vi.mocked(api.getReceipt).mockResolvedValue(detail(1, path));
    vi.mocked(api.getImageUrl).mockResolvedValue({ url: "https://example.test/x", expires_in: 60 });
    render(<ReceiptsListView />);

    await user.click(await screen.findByRole("button", { name: "상점1" }));
    await user.click(await screen.findByRole("button", { name: "원본 보기" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(dialog.querySelector(tag)).not.toBeNull());
    expect(dialog.querySelector(tag === "img" ? "iframe" : "img")).toBeNull();
    if (tag === "iframe") expect(within(dialog).getByRole("link", { name: "새 탭에서 열기" })).toHaveAttribute("target", "_blank");
  });

  it("hides 원본 보기 without image_path", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getReceipt).mockResolvedValue(detail(1, ""));
    render(<ReceiptsListView />);
    await user.click(await screen.findByRole("button", { name: "상점1" }));
    await screen.findByText("승인번호");
    expect(screen.queryByRole("button", { name: "원본 보기" })).not.toBeInTheDocument();
  });

  it("pages with offset 50", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: 50 }, (_, i) => summary(i + 1));
    vi.mocked(api.listReceipts).mockResolvedValueOnce(full).mockResolvedValue([summary(51)]);
    render(<ReceiptsListView />);
    await screen.findByText("상점1");
    expect(api.listReceipts).toHaveBeenCalledWith(50, 0);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByText("상점51");
    expect(api.listReceipts).toHaveBeenLastCalledWith(50, 50);
    expect(screen.getByRole("button", { name: "다음" })).toBeDisabled();
  });

  it("keeps the current page and offset when the next page fails", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: 50 }, (_, i) => summary(i + 1));
    vi.mocked(api.listReceipts)
      .mockResolvedValueOnce(full)
      .mockRejectedValueOnce(new Error("서버 오류"))
      .mockResolvedValue([summary(51)]);
    render(<ReceiptsListView />);
    await screen.findByText("상점1");
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("서버 오류")).toBeInTheDocument();
    expect(screen.getByText("1 페이지")).toBeInTheDocument();
    expect(screen.getByText("상점1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByText("상점51");
    expect(api.listReceipts).toHaveBeenLastCalledWith(50, 50);
  });

  it("focuses the close button on open and restores focus on close", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getReceipt).mockResolvedValue(detail(1, ""));
    render(<ReceiptsListView />);
    const opener = await screen.findByRole("button", { name: "상점1" });
    await user.click(opener);
    expect(screen.getByRole("button", { name: "닫기" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("keeps Tab focus inside the dialog", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getReceipt).mockResolvedValue(detail(1, ""));
    render(<ReceiptsListView />);
    await user.click(await screen.findByRole("button", { name: "상점1" }));
    const del = await screen.findByRole("button", { name: "삭제" });
    const close = screen.getByRole("button", { name: "닫기" });
    del.focus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(del).toHaveFocus();
  });
});
