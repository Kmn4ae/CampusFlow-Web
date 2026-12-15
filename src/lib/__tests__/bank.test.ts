import { describe, expect, it } from "vitest";
import type { BankRow, ParsedBankRow } from "../../types/bank";
import type { Transaction } from "../../types/ledger";
import { bankPdfMessage, kstDate, kstRange, kstText, needsEvidence, suggestions, summarize } from "../bank";

const parsed = (when: string, out: number, inn: number, balance: number): ParsedBankRow => ({
  occurred_at: when, type_label: "", counterparty: "", remit_memo: "", out_amount: out, in_amount: inn, balance,
});
const bank = (over: Partial<BankRow>): BankRow =>
  ({ id: 1, org_id: 1, occurred_at: "2026-06-16T01:03:00+00:00", seq: 0, type_label: "", counterparty: "", remit_memo: "",
    out_amount: 5500, in_amount: 0, balance: 0, transaction_id: null, imported_by: null, imported_at: "", ...over }) as BankRow;
const tx = (id: number, over: Partial<Transaction>): Transaction =>
  ({ id, kind: "expense", amount: 5500, occurred_on: "2026-06-16", action: "record", status: "approved", ...over }) as Transaction;

describe("Korean time", () => {
  it("a stored UTC time is shown in Korean time, across midnight too", () => {
    expect(kstText("2026-06-16T01:03:00+00:00")).toBe("2026-06-16 10:03");
    expect(kstDate("2026-06-15T15:30:00+00:00")).toBe("2026-06-16");
  });
  it("a year's range runs from its first midnight to the midnight after its last day", () => {
    expect(kstRange("2026-03-01", "2027-02-28")).toEqual({ from: "2026-03-01T00:00:00+09:00", to: "2027-03-01T00:00:00+09:00" });
    expect(kstRange("2026-01-01", "2026-12-31").to).toBe("2027-01-01T00:00:00+09:00");
  });
});

describe("summarize", () => {
  it("counts, sums and the balances around the file", () => {
    const s = summarize([parsed("2026-06-16 10:00:00", 0, 300000, 1300000), parsed("2026-06-17 09:00:00", 5500, 0, 1294500)]);
    expect(s).toEqual({ count: 2, from: "2026-06-16", to: "2026-06-17", ins: 1, inSum: 300000, outs: 1, outSum: 5500, opening: 1000000, closing: 1294500 });
  });
});

describe("needsEvidence", () => {
  it("only an unpaired withdrawal", () => {
    expect(needsEvidence(bank({}))).toBe(true);
    expect(needsEvidence(bank({ transaction_id: 3 }))).toBe(false);
    expect(needsEvidence(bank({ out_amount: 0, in_amount: 100 }))).toBe(false);
  });
});

describe("suggestions", () => {
  const row = bank({});
  it("same direction, amount and nearby date, nearest first", () => {
    const list = suggestions(row, [tx(1, { occurred_on: "2026-06-19" }), tx(2, { occurred_on: "2026-06-16" }), tx(3, { occurred_on: "2026-06-14" })], new Set());
    expect(list.map((t) => t.id)).toEqual([2, 3, 1]);
  });
  it("leaves out what cannot be paired", () => {
    const list = suggestions(row, [
      tx(1, { occurred_on: "2026-06-20" }), // 4 days
      tx(2, { amount: 5000 }),
      tx(3, { kind: "income" }),
      tx(4, { status: "draft" }),
      tx(5, { status: "replaced" }),
      tx(6, { action: "void" }),
      tx(7, {}), // paired with another row
      tx(8, { status: "confirming" }),
    ], new Set([7]));
    expect(list.map((t) => t.id)).toEqual([8]);
  });
  it("a deposit looks for income", () => {
    const dep = bank({ out_amount: 0, in_amount: 30000 });
    expect(suggestions(dep, [tx(1, { kind: "income", amount: 30000 }), tx(2, { amount: 30000 })], new Set()).map((t) => t.id)).toEqual([1]);
  });
});

describe("bankPdfMessage", () => {
  it("names the row, never a value", () => {
    expect(bankPdfMessage("chain", 12)).toContain("위에서 12번째 거래");
    expect(bankPdfMessage("row", null)).toContain("거래의 날짜나 금액");
    expect(bankPdfMessage("password_required", null)).toContain("암호");
    expect(bankPdfMessage("anything else", null)).toContain("PDF를 읽지 못했습니다");
  });
});
