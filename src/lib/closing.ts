import type { ClosingReadiness, FiscalYearClosing, HandoverAck } from "../types/closing";
import type { FiscalYear, FiscalYearStatus, Officer, OrgRole } from "../types/org";

/** The phrase typed before the two steps that cannot be undone (closing for good, opening the next year). UI only. */
export const CONFIRM_PHRASE = "확인했습니다";
export const phraseOk = (text: string) => text.trim() === CONFIRM_PHRASE;

export const NOTE_MAX = 500;
const MAX_REPORTED = 1_000_000_000_000; // a bigint column; far above any real balance, keeps the number exact in JS

export const CLOSING_LABELS = { requested: "마감 요청 중", closed: "마감 확정", cancelled: "철회됨" } as const;

/** What the organization calls its three seats: each chooses its own titles (20261236), so a text that names a seat asks here.
 * What a seat may do never depends on its title. No particle that changes with the last letter (이/가, 와/과) after one. */
export const seatTitles = (roles: OrgRole[]) => ({
  approve: roles.find((r) => r.can_approve)?.name ?? "학회장",
  proxy: roles.find((r) => r.can_proxy_approve)?.name ?? "부학회장",
  confirm: roles.find((r) => r.can_confirm)?.name ?? "총무",
});

/** Holder of a seat in the year, as the DB reads it: 총무 = can_confirm, 학회장 = can_approve, else the 대행 role. */
export function seatHolders(officers: Officer[]): { confirm: Officer | null; approve: Officer | null } {
  const active = officers.filter((o) => o.membership.status === "active");
  const confirm = active.find((o) => o.role.can_confirm) ?? null;
  const approve = active.find((o) => o.role.can_approve) ?? active.find((o) => o.role.can_proxy_approve) ?? null;
  return { confirm, approve };
}

/** The close that counts for a year: the one in the flow or the confirmed one (at most one, by the DB index). */
export function activeClosing(closings: FiscalYearClosing[]): FiscalYearClosing | null {
  return closings.find((c) => c.status === "requested" || c.status === "closed") ?? null;
}

/** Who the screen offers the buttons to. The DB checks every one of these again. */
export function closingActors(userId: string, officers: Officer[], closing: FiscalYearClosing | null) {
  const { confirm, approve } = seatHolders(officers);
  const isConfirmSeat = confirm?.membership.user_id === userId;
  const isApproveSeat = approve?.membership.user_id === userId;
  const requesterActive =
    !!closing && officers.some((o) => o.membership.status === "active" && o.membership.user_id === closing.requested_by);
  return {
    canRequest: isConfirmSeat,
    canApprove: isApproveSeat && !!closing && closing.requested_by !== userId,
    canCancel: !!closing && ((closing.requested_by === userId && requesterActive) || isApproveSeat),
    isRequester: !!closing && closing.requested_by === userId,
  };
}

/** The year after this one, when the caller can read it (a current officer usually cannot: use prepare_next_fiscal_year). */
export function nextYearOf(years: FiscalYear[], year: FiscalYear): FiscalYear | null {
  return years.find((y) => y.org_id === year.org_id && y.year === year.year + 1) ?? null;
}

/** The closed year right before this one: the one its officers take over. */
export function priorClosedYearOf(years: FiscalYear[], year: FiscalYear): FiscalYear | null {
  return years.find((y) => y.org_id === year.org_id && y.year === year.year - 1 && y.status === "closed") ?? null;
}

export const HANDOVER_NOTE_MAX = 300;
/** Characters as the DB's char_length counts them (an emoji is one), of the trimmed note that is sent. */
export const handoverNoteLength = (note: string): number => [...note.trim()].length;

export interface HandoverRow {
  userId: string;
  fullName: string | null; // null: not in the officer list, look the name up with the confirmations
  roles: string[];
  active: boolean; // false: confirmed, then left the year
  ack: HandoverAck | null;
}

/** One row per person (the DB takes one confirmation per person, whatever number of seats they hold): the active officers,
 * then those who confirmed and left. `confirmed` and `total` count the active ones only, so it never reads 4/3. */
export function handoverProgress(officers: Officer[], acks: HandoverAck[]): { rows: HandoverRow[]; confirmed: number; total: number } {
  const row = (userId: string, active: boolean): HandoverRow => {
    const seats = officers.filter((o) => o.membership.user_id === userId && (o.membership.status === "active") === active);
    return {
      userId,
      fullName: seats[0]?.fullName ?? null,
      roles: [...new Set(seats.map((o) => o.role.name))],
      active,
      ack: acks.find((a) => a.user_id === userId) ?? null,
    };
  };
  const activeIds = [...new Set(officers.filter((o) => o.membership.status === "active").map((o) => o.membership.user_id))];
  const current = activeIds.map((id) => row(id, true));
  const left = acks.filter((a) => !activeIds.includes(a.user_id)).map((a) => row(a.user_id, false));
  return { rows: [...current, ...left], confirmed: current.filter((r) => r.ack).length, total: current.length };
}

/** Whether to offer the confirmation. A freeze of the caller's own year does not matter (the DB allows it too). */
export function canAcknowledgeHandover(yearStatus: FiscalYearStatus, officers: Officer[], acks: HandoverAck[], userId: string): boolean {
  return (
    yearStatus !== "closed" &&
    officers.some((o) => o.membership.status === "active" && o.membership.user_id === userId) &&
    !acks.some((a) => a.user_id === userId)
  );
}

export interface CheckRow {
  code: string;
  kind: "hard" | "soft";
  label: string;
  ok: boolean;
  detail: string;
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
/** "1,230,000원, 차액 -4,000원 (은행 − 장부)": the same sign as on the bank reconciliation sheet. It subtracts the two
 *  balances itself, because balance_diff_krw has the opposite sign until Engine 20261231 is applied. */
export function bankBalanceText(bank: number, ledger: number): string {
  const diff = bank - ledger;
  return `${won(bank)}, ${diff === 0 ? "장부와 일치" : `차액 ${diff > 0 ? "+" : ""}${won(diff)} (은행 − 장부)`}`;
}

/** The readiness as screen rows: the hard blocks first, then the warnings that need a note. */
export function checkRows(r: ClosingReadiness): CheckRow[] {
  const rows: CheckRow[] = [
    {
      code: "CHK-01", kind: "hard", label: "진행 중인 거래",
      ok: r.chk01_open_transactions === 0,
      detail: r.chk01_open_transactions === 0 ? "없음" : `${r.chk01_open_transactions}건 (임시저장·확인 중·승인 중·반려)을 처리해야 합니다`,
    },
    {
      code: "CHK-02", kind: "hard", label: "진행 중인 변경 요청",
      ok: r.chk02_open_requests === 0,
      detail: r.chk02_open_requests === 0 ? "없음" : `${r.chk02_open_requests}건을 처리해야 합니다`,
    },
    {
      code: "CHK-06", kind: "hard", label: "이월할 잔액",
      ok: r.chk06_balance_ok,
      detail: r.chk06_balance_ok
        ? `${won(r.closing_balance_krw)} (0원 이상 1억원 이하)`
        : `${won(r.closing_balance_krw)}: 0원 이상 1억원 이하여야 이월할 수 있습니다`,
    },
    {
      code: "CHK-03", kind: "soft", label: "증빙이 없는 승인 지출",
      ok: r.chk03_missing_evidence === 0,
      detail: r.chk03_missing_evidence === 0 ? "없음" : `${r.chk03_missing_evidence}건`,
    },
    {
      code: "CHK-04", kind: "soft", label: "중복 의심 거래",
      ok: r.chk04_duplicate_suspects === 0,
      detail: r.chk04_duplicate_suspects === 0 ? "없음" : `${r.chk04_duplicate_suspects}건`,
    },
    {
      code: "CHK-04", kind: "soft", label: "거래와 연결되지 않은 은행 행",
      ok: r.chk04_unlinked_bank_rows === 0,
      detail: r.chk04_unlinked_bank_rows === 0 ? "없음" : `${r.chk04_unlinked_bank_rows}건`,
    },
  ];
  if (r.bank_row_count === 0 || r.bank_ending_balance_krw == null || r.balance_diff_krw == null) {
    rows.push({ code: "CHK-05", kind: "soft", label: "장부와 은행 잔액", ok: true, detail: "은행 원장 없음 (비교하지 않습니다)" });
  } else {
    rows.push({
      code: "CHK-05", kind: "soft", label: "장부와 은행 잔액", ok: r.balance_diff_krw === 0,
      detail:
        r.balance_diff_krw === 0
          ? `일치 (${won(r.bank_ending_balance_krw)})`
          : `은행 ${bankBalanceText(r.bank_ending_balance_krw, r.closing_balance_krw)}`,
    });
  }
  return rows;
}

/** Empty = not reported (null); otherwise a whole number of won, 0 or more. */
export function parseReported(text: string): { value: number | null; error: string | null } {
  const t = text.replace(/,/g, "").trim();
  if (t === "") return { value: null, error: null };
  if (!/^\d+$/.test(t)) return { value: null, error: "통장 잔액은 0원 이상의 정수로 입력해 주세요." };
  const n = Number(t);
  if (!Number.isSafeInteger(n) || n > MAX_REPORTED) return { value: null, error: "통장 잔액이 너무 큽니다." };
  return { value: n, error: null };
}

/** Why the request button stays off (empty = may send). The DB checks the same things at the moment of the request. */
export function requestProblems(r: ClosingReadiness, note: string, reportedError: string | null): string[] {
  const problems: string[] = [];
  if (r.blocked) problems.push("먼저 처리해야 하는 항목이 남아 있습니다.");
  const trimmed = note.trim();
  if (r.note_required && trimmed === "") problems.push("경고 항목이나 은행 잔액 차액이 있어 마감 메모(소명)를 적어야 합니다.");
  if (trimmed.length > NOTE_MAX) problems.push(`마감 메모는 ${NOTE_MAX}자까지 적을 수 있습니다.`);
  if (reportedError) problems.push(reportedError);
  return problems;
}
