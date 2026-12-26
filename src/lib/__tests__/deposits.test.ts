import { beforeEach, describe, expect, it, vi } from "vitest";
import { linkBankRow } from "../db/bank";
import { createFromDeposit, PartialDepositError } from "../db/deposits";
import { cancelTransaction, saveDraft, setPaymentLinks, submitTransaction } from "../db/ledger";
import { UnansweredError } from "../unanswered";
import type { BankRow } from "../../types/bank";
import type { Student } from "../../types/ledger";

vi.mock("../db/bank");
vi.mock("../db/ledger", async (orig) => ({
  ...(await orig<typeof import("../db/ledger")>()),
  saveDraft: vi.fn(),
  setPaymentLinks: vi.fn(),
  submitTransaction: vi.fn(),
  cancelTransaction: vi.fn(),
}));

const row = { id: 4, in_amount: 30000, out_amount: 0, occurred_at: "2026-06-16T15:30:00+00:00" } as BankRow; // 2026-06-17 00:30 KST
const student = { id: 8 } as Student;
const make = () => createFromDeposit({ yearId: 2, feeCategoryId: 3, row, student });

beforeEach(() => {
  vi.mocked(saveDraft).mockReset().mockResolvedValue(77);
  vi.mocked(setPaymentLinks).mockReset().mockResolvedValue();
  vi.mocked(submitTransaction).mockReset().mockResolvedValue("confirming");
  vi.mocked(cancelTransaction).mockReset().mockResolvedValue();
  vi.mocked(linkBankRow).mockReset().mockResolvedValue();
});

describe("createFromDeposit", () => {
  it("초안 → 학생 연결 → 제출 → 은행 연결, 금액은 입금액, 날짜는 한국 날짜", async () => {
    expect(await make()).toBe(77);
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ id: null, fiscal_year_id: 2, kind: "income", category_id: 3, amount: 30000, occurred_on: "2026-06-17", summary: "학생회비 납부 (1명)", counterparty: "", memo: "", event_id: null }),
    );
    expect(setPaymentLinks).toHaveBeenCalledWith(77, [{ student_id: 8, amount: 30000 }]);
    expect(submitTransaction).toHaveBeenCalledWith(77);
    expect(linkBankRow).toHaveBeenCalledWith(4, 77);
    const order = [saveDraft, setPaymentLinks, submitTransaction, linkBankRow].map((f) => vi.mocked(f).mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("초안을 못 만들면 아무것도 하지 않는다", async () => {
    vi.mocked(saveDraft).mockRejectedValue(new Error("실패"));
    await expect(make()).rejects.toThrow("실패");
    expect(setPaymentLinks).not.toHaveBeenCalled();
    expect(cancelTransaction).not.toHaveBeenCalled();
  });

  it("학생 연결이나 제출이 실패하면 초안을 취소하고 은행 연결은 시도하지 않는다", async () => {
    vi.mocked(setPaymentLinks).mockRejectedValue(new Error("연결 실패"));
    await expect(make()).rejects.toThrow("연결 실패");
    expect(cancelTransaction).toHaveBeenCalledWith(77);
    expect(linkBankRow).not.toHaveBeenCalled();

    vi.mocked(cancelTransaction).mockClear();
    vi.mocked(setPaymentLinks).mockResolvedValue();
    vi.mocked(submitTransaction).mockRejectedValue(new Error("제출 실패"));
    await expect(make()).rejects.toThrow("제출 실패");
    expect(cancelTransaction).toHaveBeenCalledWith(77);
  });

  it("취소마저 실패해도 처음 오류를 돌려준다", async () => {
    vi.mocked(submitTransaction).mockRejectedValue(new Error("제출 실패"));
    vi.mocked(cancelTransaction).mockRejectedValue(new Error("취소 실패"));
    await expect(make()).rejects.toThrow("제출 실패");
  });

  it("제출의 답을 받지 못했으면 그렇다고 돌려준다: 화면이 다시 누르기 전에 확인하라고 말할 수 있게", async () => {
    vi.mocked(submitTransaction).mockRejectedValue(new UnansweredError("x"));
    await expect(make()).rejects.toBeInstanceOf(UnansweredError);
  });

  it("은행 연결만 실패하면 거래 번호를 알리고, 제출된 거래는 취소하지 않는다", async () => {
    vi.mocked(linkBankRow).mockRejectedValue(new Error("이미 다른 은행 내역과 연결된 거래입니다"));
    const err = await make().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PartialDepositError);
    expect(err).toMatchObject({ txId: 77, duplicate: false }); // the words are close, but here it is the transaction that is taken
    expect((err as Error).message).toContain("거래(#77)는 제출되었으나 은행 연결에 실패했습니다. '거래 찾기'에서 연결해 주세요.");
    expect((err as Error).message).toContain("이미 다른 은행 내역과 연결된 거래입니다");
    expect(cancelTransaction).not.toHaveBeenCalled();
  });

  it("그 사이 다른 거래와 연결된 입금이면 방금 제출한 거래가 중복이라 알리고 취소를 안내한다(스스로 취소하지는 않는다)", async () => {
    vi.mocked(linkBankRow).mockRejectedValue(new Error("이미 다른 거래와 연결된 은행 내역입니다")); // the text of link_bank_row, Engine 20261235
    const err = await make().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PartialDepositError);
    expect(err).toMatchObject({
      txId: 77,
      duplicate: true,
      message: "이 입금은 이미 다른 거래와 연결되어 있어, 방금 제출한 거래(#77)는 중복입니다. 승인되기 전에 거래를 열어 '작성 취소'를 눌러 주세요.",
    });
    expect(cancelTransaction).not.toHaveBeenCalled();
  });
});
