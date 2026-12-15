import { kstDate } from "../bank";
import type { BankRow } from "../../types/bank";
import type { Student } from "../../types/ledger";
import { linkBankRow } from "./bank";
import { cancelTransaction, ledgerErrorMessage, saveDraft, setPaymentLinks, submitTransaction } from "./ledger";

/** The transaction was submitted but pairing it with the bank row failed. Doing the whole thing again would make a
 * second transaction: the screen shows this message and the row is paired by hand (거래 찾기) instead. */
export class PartialDepositError extends Error {
  constructor(
    public txId: number,
    cause: unknown,
  ) {
    super(`거래 #${txId}는 제출되었으나 은행 연결에 실패했습니다. '거래 연결'에서 연결해 주세요. (${ledgerErrorMessage(cause as Error)})`);
  }
}

/**
 * One deposit → one 학생회비 income transaction for one student, submitted and paired with the bank row. The amount
 * is the deposit itself. Returns the transaction id. Steps: save draft, link student, submit, pair.
 * Before submit a failure cancels the draft (only its author can see it); after submit it never repeats anything.
 */
export async function createFromDeposit(p: { yearId: number; feeCategoryId: number; row: BankRow; student: Student }): Promise<number> {
  const amount = p.row.in_amount;
  const id = await saveDraft({
    id: null,
    fiscal_year_id: p.yearId,
    replaces_id: null,
    kind: "income",
    category_id: p.feeCategoryId,
    occurred_on: kstDate(p.row.occurred_at),
    amount,
    summary: "학생회비 납부 (1명)",
    counterparty: "",
    memo: "",
    prior_year_correction: false,
    event_id: null,
  });
  try {
    await setPaymentLinks(id, [{ student_id: p.student.id, amount }]);
    await submitTransaction(id);
  } catch (e) {
    await cancelTransaction(id).catch(() => undefined); // best effort: a draft nobody else sees
    throw e;
  }
  try {
    await linkBankRow(p.row.id, id);
  } catch (e) {
    throw new PartialDepositError(id, e);
  }
  return id;
}
