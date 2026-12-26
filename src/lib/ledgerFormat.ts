import type { FiscalYear, OrgRole } from "../types/org";
import { ENTRY_TYPE_LABELS, REFUND_REASON_LABELS, ratesText } from "./refund";
import type {
  AuditLogEntry,
  Category,
  ChangeRequest,
  ChangeRequestStatus,
  EntryType,
  EventFeeKind,
  FeePolicyBody,
  RefundReason,
  ParticipantKind,
  RequestAction,
  FieldChange,
  LedgerTotals,
  Transaction,
  TransactionAction,
  TransactionKind,
  TransactionStatus,
} from "../types/ledger";

export const MAX_AMOUNT = 100_000_000;

/** What a role may do, e.g. "확인 · 승인"; shown next to the role name. */
export function permissionLabel(r: OrgRole): string {
  const flags = [r.can_confirm && "확인", r.can_approve && "승인", r.can_proxy_approve && "대행"].filter(Boolean);
  return flags.length ? flags.join(" · ") : "권한 없음";
}

export const KIND_LABELS: Record<TransactionKind, string> = { income: "수입", expense: "지출", carryover: "이월금" };

export const STATUS_LABELS: Record<TransactionStatus, string> = {
  draft: "임시저장",
  confirming: "확인 대기",
  approving: "승인 대기",
  approved: "승인",
  rejected: "반려",
  cancelled: "취소",
  replaced: "수정됨",
  voided: "취소 승인됨",
};

export const ACTION_LABELS: Record<TransactionAction, string> = {
  edit: "수정",
  submit: "제출",
  cancel: "작성 취소",
  confirm: "확인",
  approve: "승인",
  audit: "감사 확인",
  reject: "반려",
  revise: "수정 요청",
  void: "취소 요청",
};

/** An ordinary expense with nothing attached. A refund has its own rule: the DB takes none without a document. */
export const lacksEvidence = (t: Pick<Transaction, "kind" | "action" | "category_id" | "evidence_path">, categories: Category[]): boolean =>
  t.kind === "expense" && t.action === "record" && t.evidence_path === "" && !categories.some((c) => c.id === t.category_id && c.student_refund);

/** Asked before such an expense goes to the approvers, on the form and on the detail page. */
export const noEvidenceQuestion = (t: Pick<Transaction, "occurred_on" | "amount" | "summary">) => ({
  title: "증빙 사진 없이 제출할까요?",
  message: `${t.occurred_on} · ${formatWon(t.amount)}\n${t.summary}\n\n승인자가 반려하거나 마감 점검에서 경고가 뜰 수 있습니다.`,
  confirmLabel: "증빙 없이 제출",
});

export const SIGNOFF_LABELS: Record<"confirm" | "approve" | "audit" | "reject", string> = {
  confirm: "확인",
  approve: "승인",
  audit: "감사 확인",
  reject: "반려",
};

const WON = new Intl.NumberFormat("ko-KR"); // built once: a table of thousands of rows calls formatWon for every cell

/** "1,234,000원" */
export function formatWon(n: number): string {
  return `${WON.format(n)}원`;
}

/** Totals of ledger_entries rows; anything else passed in is the caller's bug, so only kinds are read. */
export function ledgerTotals(entries: Pick<Transaction, "kind" | "amount">[]): LedgerTotals {
  const sum = (kind: TransactionKind) => entries.reduce((s, e) => (e.kind === kind ? s + e.amount : s), 0);
  const carryover = sum("carryover");
  const income = sum("income");
  const expense = sum("expense");
  return { carryover, income, expense, balance: carryover + income - expense };
}

/**
 * Amount typed by the user → whole won within the DB range, or a Korean error.
 * Decimals and other junk are reported, never silently rounded.
 */
export function parseAmount(text: string, kind: TransactionKind): { value: number | null; error: string | null } {
  const raw = text.replace(/,/g, "").trim();
  if (raw === "") return { value: null, error: "금액을 입력해 주세요." };
  if (!/^\d+$/.test(raw)) return { value: null, error: "금액은 원 단위 정수로 입력해 주세요." };
  const value = Number(raw);
  const min = kind === "carryover" ? 0 : 1;
  if (!Number.isSafeInteger(value) || value < min || value > MAX_AMOUNT) {
    return { value: null, error: `금액은 ${formatWon(min)}부터 ${formatWon(MAX_AMOUNT)}까지 입력할 수 있습니다.` };
  }
  return { value, error: null };
}

/** True when a reason is empty or only whitespace (the DB refuses spaces, tabs and line breaks too). */
export function isBlankReason(reason: string): boolean {
  return reason.trim() === "";
}

/** Carryover may be written by the year's 총무 while no earlier year of the org is closed (first year). */
export function canWriteCarryover(myRoles: OrgRole[], years: FiscalYear[], year: FiscalYear): boolean {
  return myRoles.some((r) => r.can_confirm) && !years.some((y) => y.year < year.year && y.status === "closed");
}

/** 전년도 정정 is possible only when the year right before is closed; returns that year for date limits. */
export function priorYearForCorrection(years: FiscalYear[], year: FiscalYear): FiscalYear | null {
  return years.find((y) => y.year === year.year - 1 && y.status === "closed") ?? null;
}

/** What the 상대방 field means for each kind: a refund or a bank fee is paid to someone who is not a shop. */
export function counterpartyLabel(kind: TransactionKind): string {
  return kind === "expense" ? "지급처" : kind === "income" ? "입금자·기관명" : "상대방";
}

const FIELD_LABELS: Record<string, string> = {
  kind: "종류",
  category_id: "항목",
  event_id: "행사",
  occurred_on: "날짜",
  amount: "금액",
  summary: "적요",
  counterparty: "상대방",
  memo: "메모",
  prior_year_correction: "전년도 정정",
  status: "상태",
  rejected_reason: "반려 사유",
  evidence_path: "증빙",
  duplicate_suspect: "중복 의심",
};

function show(field: string, value: unknown, categoryNames: Map<number, string>, eventNames: Map<number, string>): string {
  if (value === null || value === undefined || value === "") return "";
  switch (field) {
    case "kind":
      return KIND_LABELS[value as TransactionKind] ?? String(value);
    case "status":
      return STATUS_LABELS[value as TransactionStatus] ?? String(value);
    case "amount":
      return formatWon(Number(value));
    case "category_id":
      return categoryNames.get(Number(value)) ?? `#${value}`;
    case "event_id":
      return eventNames.get(Number(value)) ?? `#${value}`;
    case "prior_year_correction":
      return value ? "예" : "아니오";
    case "evidence_path":
      return String(value).split("/").pop() ?? ""; // the file name tells two attached files apart
    case "duplicate_suspect":
      return value ? "예" : ""; // only being marked and cleared are worth a line
    default:
      return String(value);
  }
}

/** Field-by-field "before → after" for one audit_log entry; INSERT lists the filled fields with before ''. */
export function auditChanges(
  entry: Pick<AuditLogEntry, "op" | "old_row" | "new_row">,
  categoryNames: Map<number, string>,
  eventNames: Map<number, string> = new Map(),
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [field, label] of Object.entries(FIELD_LABELS)) {
    const before = show(field, entry.old_row?.[field], categoryNames, eventNames);
    const after = show(field, entry.new_row?.[field], categoryNames, eventNames);
    if (before !== after && (entry.op === "UPDATE" || after !== "")) {
      const kind = (entry.new_row ?? entry.old_row)?.kind as TransactionKind;
      changes.push({ field, label: field === "counterparty" ? counterpartyLabel(kind) : label, before, after });
    }
  }
  return changes;
}

const COMPARED = ["category_id", "event_id", "occurred_on", "amount", "summary", "counterparty", "memo"];

/** What a correction says differently from its original, a row of the same kind and year. Evidence and links are not compared. */
export function correctionChanges(original: Transaction, tx: Transaction, categoryNames: Map<number, string>, eventNames: Map<number, string>): FieldChange[] {
  return auditChanges({ op: "UPDATE", old_row: { ...original }, new_row: { ...tx } }, categoryNames, eventNames).filter((c) => COMPARED.includes(c.field));
}

/**
 * One line for an audit_log entry of a refund link (student_refunds) or an extra document (transaction_evidences).
 * The log never keeps a document's label or an adjustment's reason, so neither can be shown; a link that is
 * rewritten on every save appears as a removal and an addition.
 */
export function describeLinkAudit(e: Pick<AuditLogEntry, "table_name" | "op" | "old_row" | "new_row">): string | null {
  const row = e.new_row ?? e.old_row;
  if (!row) return null;
  const verb = e.op === "DELETE" ? "떼어 냄" : "붙임";
  if (e.table_name === "student_refunds") {
    const reason = REFUND_REASON_LABELS[row.reason as RefundReason] ?? String(row.reason);
    return `환불 연결 ${verb}: ${reason} · 환불율 ${Math.round(Number(row.applied_rate) * 1000) / 10}% · 계산 금액 ${formatWon(Number(row.calculated_amount))}`;
  }
  if (e.table_name === "transaction_evidences") return `추가 증빙 ${verb}: ${String(row.path ?? "").split("/").pop() ?? ""}`;
  return null;
}

/** The four fee standards of an event; students are told apart by whether they have paid the 학생회비. */
export const EVENT_FEE_KIND_LABELS: Record<EventFeeKind, string> = {
  student_paid: "학생(학생회비 납부)",
  student_unpaid: "학생(학생회비 미납)",
  faculty: "교수",
  external: "외부",
};

export const PARTICIPANT_KIND_LABELS: Record<ParticipantKind, string> = { student: "학생", faculty: "교수", external: "외부" };

export const REQUEST_STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  confirming: "확인 대기",
  approving: "승인 대기",
  approved: "승인(반영됨)",
  rejected: "반려",
  cancelled: "취소",
};

export const REQUEST_ACTION_LABELS: Record<RequestAction, string> = {
  confirm: "확인",
  approve: "승인",
  reject: "반려",
  cancel: "요청 취소",
};

/** One line for a request, e.g. "항목 추가: 지출 · 회의비". Names come from the org's categories and the year's events. */
export function describeRequest(
  req: Pick<ChangeRequest, "kind" | "payload">,
  categoryNames: Map<number, string>,
  eventNames: Map<number, string>,
  studentNames: Map<number, string> = new Map(), // "이름(학번)"; empty for whoever cannot read the roster
): string {
  const p = req.payload;
  const name = String(p.name ?? "");
  const cat = categoryNames.get(Number(p.id)) ?? `#${p.id}`;
  const ev = eventNames.get(Number(p.id)) ?? `#${p.id}`;
  switch (req.kind) {
    case "category_add":
      return `항목 추가: ${KIND_LABELS[p.kind as TransactionKind] ?? ""} · ${name}`;
    case "category_hide":
      return `항목 숨김: ${cat}`;
    case "category_show":
      return `항목 다시 보이기: ${cat}`;
    case "event_add":
      return `행사 추가: ${name}`;
    case "event_hide":
      return `행사 숨김: ${ev}`;
    case "event_show":
      return `행사 다시 보이기: ${ev}`;
    case "org_name":
      return `조직 이름 변경: ${name}`;
    case "overdue_days":
      return `지연 기준 일수 변경: ${p.days}일`;
    case "cabinet_name":
      return `집행부 이름 변경: ${name || "(없음)"}`;
    case "cohort_fee":
      return `회비 기준: ${p.cohort}년도 · ${formatWon(Number(p.amount))}`;
    case "student_cohort":
      return `회비 기준 연도 변경: ${studentNames.get(Number(p.student_id)) ?? `학생 #${p.student_id}`} → ${p.cohort}년도`;
    case "legacy_payments": {
      const rows = Array.isArray(p.rows) ? (p.rows as { amount?: unknown }[]) : [];
      const sum = rows.reduce((a, r) => a + Number(r.amount ?? 0), 0);
      return `과거 납부: ${rows.length}명 · 합계 ${formatWon(sum)}`;
    }
    case "student_entry_type":
      return `입학 구분 변경: ${studentNames.get(Number(p.student_id)) ?? `학생 #${p.student_id}`} → ${ENTRY_TYPE_LABELS[p.entry_type as EntryType] ?? String(p.entry_type)}`;
    case "fee_policy": {
      const pol = p.policy as Partial<FeePolicyBody> | undefined;
      const items = (pol?.personal_items ?? []).map((i) => `${i.name} ${formatWon(i.unit_cost)}`).join(", ");
      return (
        `환불 세칙 변경: 일반 ${ratesText(pol?.regular?.rates ?? [])} · 편입 ${ratesText(pol?.transfer?.rates ?? [])}` +
        ` · 신청 기한 ${pol?.early_days ?? "?"}일 · ${formatWon(pol?.rounding_unit ?? 0)} 단위 내림 · 개인 물품 ${items || "없음"}`
      );
    }
    case "event_fee": {
      const event = eventNames.get(Number(p.event_id)) ?? `#${p.event_id}`;
      const amount = Number(p.amount);
      return `행사 참가비 기준: ${event} · ${EVENT_FEE_KIND_LABELS[p.kind as EventFeeKind] ?? String(p.kind)} · ${
        amount === 0 ? "면제(0원)" : formatWon(amount)
      }`;
    }
  }
}
