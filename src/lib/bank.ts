import type { BankRow, ParsedBankRow } from "../types/bank";
import type { Transaction } from "../types/ledger";

const DAY = 86_400_000;
const KST = 9 * 3_600_000;
/** A bank row and its ledger transaction may be booked a few days apart. */
export const MATCH_DAYS = 3;

/** "2026-06-16 10:03" in Korean time for a stored timestamptz. */
export const kstText = (iso: string): string => new Date(Date.parse(iso) + KST).toISOString().slice(0, 16).replace("T", " ");
export const kstDate = (iso: string): string => kstText(iso).slice(0, 10);

/** [from, to) in Korean time covering the year's first to last day, for filtering bank rows. */
export function kstRange(startsOn: string, endsOn: string): { from: string; to: string } {
  const next = new Date(Date.parse(`${endsOn}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  return { from: `${startsOn}T00:00:00+09:00`, to: `${next}T00:00:00+09:00` };
}

/** What the parser's error code means for the user. Never shows file content. */
export function bankPdfMessage(code: string, line: number | null): string {
  const nth = line ? `위에서 ${line}번째 거래` : "거래";
  switch (code) {
    case "password_required":
      return "암호가 걸린 PDF입니다. 암호를 입력해 주세요.";
    case "password_wrong":
      return "암호가 맞지 않습니다. 다시 입력해 주세요.";
    case "too_many_pages":
      return "PDF가 너무 깁니다(최대 60쪽). 조회 기간을 나눠서 받아 주세요.";
    case "too_large":
      return "PDF 내용이 너무 많습니다. 조회 기간을 나눠서 받아 주세요.";
    case "too_many_rows":
      return "거래가 5000건을 넘습니다. 조회 기간을 나눠서 받아 주세요.";
    case "layout":
      return "표 모양을 읽지 못했습니다. KB국민은행 거래내역 PDF가 맞는지, 일부가 잘리지 않았는지 확인해 주세요.";
    case "no_rows":
      return "거래 내역을 찾지 못했습니다.";
    case "row":
      return `${nth}의 날짜나 금액을 읽지 못했습니다.`;
    case "chain":
      return `${nth}의 잔액이 앞뒤 거래와 이어지지 않습니다. 파일이 손상됐거나 거래가 빠졌을 수 있습니다.`;
    default:
      return "PDF를 읽지 못했습니다. KB국민은행에서 받은 거래내역 PDF인지 확인해 주세요.";
  }
}

export interface BankSummary {
  count: number;
  from: string; // dates, YYYY-MM-DD
  to: string;
  ins: number;
  inSum: number;
  outs: number;
  outSum: number;
  opening: number; // balance before the first row
  closing: number; // balance after the last row
}

/** Totals of a parsed file (oldest first, non-empty) for the preview before importing. */
export function summarize(rows: ParsedBankRow[]): BankSummary {
  const first = rows[0];
  const last = rows[rows.length - 1];
  const ins = rows.filter((r) => r.in_amount > 0);
  const outs = rows.filter((r) => r.out_amount > 0);
  return {
    count: rows.length,
    from: first.occurred_at.slice(0, 10),
    to: last.occurred_at.slice(0, 10),
    ins: ins.length,
    inSum: ins.reduce((s, r) => s + r.in_amount, 0),
    outs: outs.length,
    outSum: outs.reduce((s, r) => s + r.out_amount, 0),
    opening: first.balance - first.in_amount + first.out_amount,
    closing: last.balance,
  };
}

/** A withdrawal with no ledger transaction paired yet: it needs evidence before the year can be closed. */
export const needsEvidence = (r: Pick<BankRow, "out_amount" | "transaction_id">): boolean => r.out_amount > 0 && r.transaction_id == null;

const STATUSES: Transaction["status"][] = ["confirming", "approving", "approved"];

/**
 * Transactions a bank row may be paired with, nearest date first: same direction and amount, a submitted
 * record row (not a draft, void request or replaced one), within MATCH_DAYS, not paired with another row.
 * Only a suggestion: the DB checks the pairing again.
 */
export function suggestions(row: BankRow, txs: Transaction[], linked: ReadonlySet<number>): Transaction[] {
  const kind = row.out_amount > 0 ? "expense" : "income";
  const amount = row.out_amount > 0 ? row.out_amount : row.in_amount;
  const day = Date.parse(`${kstDate(row.occurred_at)}T00:00:00Z`);
  const apart = (t: Transaction) => Math.abs(Date.parse(`${t.occurred_on}T00:00:00Z`) - day) / DAY;
  return txs
    .filter((t) => t.kind === kind && t.amount === amount && t.action === "record" && STATUSES.includes(t.status) && !linked.has(t.id) && apart(t) <= MATCH_DAYS)
    .sort((a, b) => apart(a) - apart(b) || a.id - b.id);
}
