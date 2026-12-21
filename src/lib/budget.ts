import type { Budget, BudgetExecution, BudgetLine, BudgetLineInput, EditLine, ExecutionLine } from "../types/budget";
import type { Category, LedgerEvent } from "../types/ledger";

// Limits the DB enforces again (upsert_budget_draft); here they only explain before the call.
export const TITLE_MAX = 100;
export const NOTE_MAX = 1000;
export const RATIONALE_MAX = 500;
export const LINES_MAX = 500;
export const PLANNED_MAX = 100_000_000_000;

export const STATUS_LABELS = { draft: "임시", approved: "승인", superseded: "대체됨" } as const;

export type Level = "ok" | "warn" | "over";

/** 주의 from 80% of the plan confirmed, 초과 above 100%. By amounts, not the rounded percent: 100.04% is over, and a line
 * planned at 0 is over as soon as anything is confirmed (its rate is null). */
export function level(planned: number, confirmed: number): Level {
  if (confirmed > planned) return "over";
  if (planned > 0 && confirmed * 100 >= planned * 80) return "warn";
  return "ok";
}

/** In flight money tips a line over although the confirmed part does not: shown beside the badge, not as a badge. */
export function overWithPending(l: Pick<ExecutionLine, "planned_krw" | "confirmed_krw" | "pending_krw">): boolean {
  return level(l.planned_krw, l.confirmed_krw) !== "over" && l.confirmed_krw + l.pending_krw > l.planned_krw;
}

export const lineLabel = (l: Pick<ExecutionLine, "category_name" | "event_name">) =>
  l.event_name ? `${l.category_name} · ${l.event_name}` : l.category_name;

export const percentText = (rate: number | null) => (rate == null ? "-" : `${rate.toFixed(1)}%`);

/** The line that takes an expense, as the DB assigns it: its own (category, event) line first, else the category's line
 * with no event. null = no line takes it (an unbudgeted expense). */
export function matchLine<T extends { category_id: number; event_id: number | null }>(
  lines: T[],
  categoryId: number,
  eventId: number | null,
): T | null {
  if (eventId != null) {
    const own = lines.find((l) => l.category_id === categoryId && l.event_id === eventId);
    if (own) return own;
  }
  return lines.find((l) => l.category_id === categoryId && l.event_id == null) ?? null;
}

export type ExpenseWarning =
  | { kind: "unbudgeted"; version: number }
  | { kind: "over"; line: ExecutionLine; remaining: number; extra: number; excess: number };

export interface ExpenseOriginal {
  categoryId: number | null;
  eventId: number | null;
  amount: number;
}

/** The Soft Warning of the expense form. `extra` is the money the row adds to its line once submitted: its amount, less the
 * original it replaces when that sits on the same line (the DB takes the original's amount off the line, so counting both
 * would warn twice). Nothing is refused; null = nothing to say. */
export function expenseWarning(
  exec: BudgetExecution | null | undefined,
  input: { categoryId: number | null; eventId: number | null; amount: number | null; original?: ExpenseOriginal | null },
): ExpenseWarning | null {
  if (!exec || input.categoryId == null || input.amount == null || input.amount <= 0) return null;
  const line = matchLine(exec.lines, input.categoryId, input.eventId);
  if (!line) return { kind: "unbudgeted", version: exec.budget.version_no };
  const o = input.original;
  const originalLine = o && o.categoryId != null ? matchLine(exec.lines, o.categoryId, o.eventId) : null;
  const extra = input.amount - (originalLine?.id === line.id ? o!.amount : 0);
  if (extra <= line.remaining_krw) return null;
  return { kind: "over", line, remaining: line.remaining_krw, extra, excess: extra - line.remaining_krw };
}

/** The lines worth a badge on the dashboard: over or near the plan, or over once the in flight money lands. */
export function attentionLines(exec: BudgetExecution): { line: ExecutionLine; level: Level; pending: boolean }[] {
  return exec.lines
    .map((line) => ({ line, level: level(line.planned_krw, line.confirmed_krw), pending: overWithPending(line) }))
    .filter((x) => x.level !== "ok" || x.pending);
}

// ---- Comparing two versions ----

export interface DiffRow {
  category_id: number;
  event_id: number | null;
  before: number | null; // null = no such line in that version
  after: number | null;
  delta: number;
  change: "added" | "removed" | "changed" | "same";
}

/** Line by line: a (category, event) pair is the identity of a line, whatever its id. */
export function diffBudgets(before: BudgetLine[], after: BudgetLine[]): DiffRow[] {
  const key = (l: { category_id: number; event_id: number | null }) => `${l.category_id}:${l.event_id ?? ""}`;
  const a = new Map(before.map((l) => [key(l), l]));
  const b = new Map(after.map((l) => [key(l), l]));
  const rows: DiffRow[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k);
    const y = b.get(k);
    const ref = (y ?? x)!;
    const bv = x ? x.planned_amount_krw : null;
    const av = y ? y.planned_amount_krw : null;
    rows.push({
      category_id: ref.category_id,
      event_id: ref.event_id,
      before: bv,
      after: av,
      delta: (av ?? 0) - (bv ?? 0),
      change: bv == null ? "added" : av == null ? "removed" : av === bv ? "same" : "changed",
    });
  }
  return rows.sort((p, q) => p.category_id - q.category_id || (p.event_id ?? 0) - (q.event_id ?? 0));
}

// ---- The editor ----

let seq = 0;
export const newKey = () => `l${++seq}`;
export const blankLine = (): EditLine => ({ key: newKey(), category_id: "", event_id: "", amount: "", rationale: "" });

export const linesFromBudget = (lines: Pick<BudgetLine, "category_id" | "event_id" | "planned_amount_krw" | "rationale">[]): EditLine[] =>
  lines.map((l) => ({
    key: newKey(),
    category_id: String(l.category_id),
    event_id: l.event_id == null ? "" : String(l.event_id),
    amount: String(l.planned_amount_krw),
    rationale: l.rationale,
  }));

export function parsePlanned(text: string): { value: number | null; error: string | null } {
  const t = text.replace(/[,\s]/g, "");
  if (!/^\d+$/.test(t)) return { value: null, error: "금액은 0 이상의 정수로 적어 주세요." };
  const value = Number(t);
  if (value > PLANNED_MAX) return { value: null, error: "금액은 1000억원까지입니다." };
  return { value, error: null };
}

export interface DraftErrors {
  title: string | null;
  note: string | null;
  general: string | null;
  lines: (string | null)[]; // one per line, in order
  ok: boolean;
}

/** Everything the DB would refuse, said before the call. Hidden categories and events are refused for new lines, so a
 * line copied from an older version that points at one is flagged here instead of failing the whole save. */
export function draftErrors(
  d: { title: string; note: string; lines: EditLine[] },
  categories: Category[],
  events: LedgerEvent[],
): DraftErrors {
  const cats = new Map(categories.map((c) => [String(c.id), c]));
  const evs = new Map(events.map((e) => [String(e.id), e]));
  const title = d.title.trim() === "" || d.title.trim().length > TITLE_MAX ? `예산 제목은 1~${TITLE_MAX}자로 적어 주세요.` : null;
  const note = d.note.length > NOTE_MAX ? `메모는 ${NOTE_MAX}자까지 적을 수 있습니다.` : null;
  const general = d.lines.length > LINES_MAX ? `예산 항목은 ${LINES_MAX}개까지 넣을 수 있습니다.` : null;
  const seen = new Set<string>();
  const lines = d.lines.map((l) => {
    const c = cats.get(l.category_id);
    if (l.category_id === "" || !c) return "항목을 고르세요.";
    if (c.kind !== "expense") return "지출 항목만 예산에 넣을 수 있습니다.";
    if (c.hidden) return "숨긴 항목입니다. 줄을 지우거나 다른 항목으로 바꿔 주세요.";
    if (l.event_id !== "") {
      const e = evs.get(l.event_id);
      if (!e) return "이 연도의 행사가 아닙니다. 행사를 다시 고르세요.";
      if (e.hidden) return "숨긴 행사입니다. 줄을 지우거나 다른 행사로 바꿔 주세요.";
    }
    const amount = parsePlanned(l.amount);
    if (amount.error) return amount.error;
    if (l.rationale.length > RATIONALE_MAX) return `산출 근거는 ${RATIONALE_MAX}자까지입니다.`;
    const k = `${l.category_id}:${l.event_id}`;
    if (seen.has(k)) return "같은 항목·행사가 이미 있습니다.";
    seen.add(k);
    return null;
  });
  return { title, note, general, lines, ok: !title && !note && !general && lines.every((e) => e == null) };
}

/** The RPC argument: a row without an event or a rationale leaves the key out (null is refused for rationale). */
export function toInputs(lines: EditLine[]): BudgetLineInput[] {
  return lines.map((l) => {
    const out: BudgetLineInput = { category_id: Number(l.category_id), planned_amount_krw: Number(l.amount.replace(/[,\s]/g, "")) };
    if (l.event_id !== "") out.event_id = Number(l.event_id);
    if (l.rationale !== "") out.rationale = l.rationale;
    return out;
  });
}

/** Unsaved work shows when this differs from the same text of the saved draft. Keys are not part of it. */
export const draftSignature = (d: { title: string; note: string; lines: EditLine[] }) =>
  JSON.stringify([d.title, d.note, d.lines.map((l) => [l.category_id, l.event_id, l.amount.replace(/[,\s]/g, ""), l.rationale])]);

export const versionLabel = (b: Pick<Budget, "version_no" | "title">) => `v${b.version_no} ${b.title}`;
