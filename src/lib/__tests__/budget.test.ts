import { describe, expect, it } from "vitest";
import type { BudgetExecution, BudgetLine, EditLine, ExecutionLine } from "../../types/budget";
import type { Category, LedgerEvent } from "../../types/ledger";
import {
  attentionLines,
  diffBudgets,
  draftErrors,
  draftSignature,
  expenseWarning,
  level,
  linesFromBudget,
  matchLine,
  overWithPending,
  toInputs,
} from "../budget";

const eline = (id: number, category_id: number, event_id: number | null, planned: number, confirmed = 0, pending = 0): ExecutionLine => ({
  id, category_id, category_name: `항목${category_id}`, event_id, event_name: event_id ? `행사${event_id}` : null,
  planned_krw: planned, rationale: "", confirmed_krw: confirmed, pending_krw: pending,
  remaining_krw: planned - confirmed - pending, execution_rate_pct: planned ? Math.round((confirmed * 1000) / planned) / 10 : null,
});
const exec = (lines: ExecutionLine[]): BudgetExecution => ({
  budget: { id: 1, version_no: 2, title: "추경", note: "", approved_at: "" },
  lines,
  summary: { planned_krw: 0, confirmed_krw: 0, pending_krw: 0, remaining_krw: 0, execution_rate_pct: null, unbudgeted_confirmed_krw: 0, unbudgeted_pending_krw: 0 },
});

describe("level", () => {
  it("80% 미만 ok, 80% 이상 100% 이하 주의, 100% 초과 초과", () => {
    expect(level(1000, 799)).toBe("ok");
    expect(level(1000, 800)).toBe("warn");
    expect(level(1000, 1000)).toBe("warn");
    expect(level(1000, 1001)).toBe("over");
  });
  it("반올림된 비율이 아니라 금액으로 판정한다(100.04%는 초과)", () => {
    expect(level(100000, 100040)).toBe("over");
  });
  it("예산 0원 줄은 확정이 생기면 초과, 0이면 ok", () => {
    expect(level(0, 0)).toBe("ok");
    expect(level(0, 1)).toBe("over");
  });
  it("결재 진행까지 넘으면 배지 대신 따로 표시한다", () => {
    expect(overWithPending(eline(1, 1, null, 1000, 500, 600))).toBe(true);
    expect(overWithPending(eline(1, 1, null, 1000, 500, 500))).toBe(false);
    expect(overWithPending(eline(1, 1, null, 1000, 1200, 0))).toBe(false); // already over: the badge says it
  });
});

describe("matchLine", () => {
  const lines = [eline(1, 5, null, 1000), eline(2, 5, 9, 500)];
  it("행사 전용 줄이 먼저, 없으면 항목의 행사 없음 줄", () => {
    expect(matchLine(lines, 5, 9)?.id).toBe(2);
    expect(matchLine(lines, 5, 8)?.id).toBe(1);
    expect(matchLine(lines, 5, null)?.id).toBe(1);
  });
  it("항목이 다르면 null", () => {
    expect(matchLine(lines, 6, 9)).toBeNull();
    expect(matchLine([eline(3, 5, 9, 1)], 5, null)).toBeNull();
  });
});

describe("expenseWarning", () => {
  const e = exec([eline(1, 5, null, 1000, 300, 200)]); // remaining 500
  const base = { categoryId: 5, eventId: null, amount: 500 };
  it("잔여 이하면 경고 없음, 초과하면 넘는 금액과 함께", () => {
    expect(expenseWarning(e, base)).toBeNull();
    expect(expenseWarning(e, { ...base, amount: 501 })).toMatchObject({ kind: "over", remaining: 500, extra: 501, excess: 1 });
  });
  it("승인된 예산이 없거나 항목·금액이 아직 없으면 아무 말도 안 한다", () => {
    expect(expenseWarning(null, base)).toBeNull();
    expect(expenseWarning(e, { ...base, categoryId: null })).toBeNull();
    expect(expenseWarning(e, { ...base, amount: null })).toBeNull();
    expect(expenseWarning(e, { ...base, amount: 0 })).toBeNull();
  });
  it("맞는 줄이 없으면 예산 외 집행 안내", () => {
    expect(expenseWarning(e, { ...base, categoryId: 6 })).toEqual({ kind: "unbudgeted", version: 2 });
  });
  it("같은 줄의 수정본은 원본 금액만큼 빼고 비교한다(이중 경고 방지)", () => {
    // original 400 is approved (in confirmed); revising to 800 adds only 400 to the line
    const w = exec([eline(1, 5, null, 1000, 400, 0)]); // remaining 600
    const original = { categoryId: 5, eventId: null, amount: 400 };
    expect(expenseWarning(w, { ...base, amount: 800, original })).toBeNull();
    expect(expenseWarning(w, { ...base, amount: 1100, original })).toMatchObject({ extra: 700, excess: 100 });
    expect(expenseWarning(w, { ...base, amount: 800 })).toMatchObject({ extra: 800, excess: 200 }); // no original: full amount
  });
  it("다른 줄로 옮기는 수정본은 새 금액 전체를 비교한다", () => {
    const w = exec([eline(1, 5, null, 1000, 0, 0), eline(2, 6, null, 300, 0, 0)]);
    const original = { categoryId: 5, eventId: null, amount: 400 };
    expect(expenseWarning(w, { categoryId: 6, eventId: null, amount: 350, original })).toMatchObject({ extra: 350, excess: 50 });
  });
});

describe("attentionLines", () => {
  it("주의·초과·결재 진행 포함 초과만 고른다", () => {
    const e = exec([eline(1, 1, null, 1000, 100), eline(2, 2, null, 1000, 900), eline(3, 3, null, 1000, 500, 600), eline(4, 4, null, 1000, 1500)]);
    expect(attentionLines(e).map((x) => [x.line.id, x.level, x.pending])).toEqual([
      [2, "warn", false],
      [3, "ok", true],
      [4, "over", false],
    ]);
  });
});

const bl = (category_id: number, event_id: number | null, planned_amount_krw: number): BudgetLine => ({
  id: category_id * 100 + (event_id ?? 0), org_id: 1, fiscal_year_id: 1, budget_id: 1, category_id, event_id, planned_amount_krw, rationale: "",
});

describe("diffBudgets", () => {
  it("추가·삭제·변경·같음을 (항목, 행사)로 맞춘다", () => {
    const rows = diffBudgets([bl(1, null, 100), bl(2, null, 200), bl(3, 7, 50)], [bl(1, null, 100), bl(2, null, 250), bl(4, null, 30)]);
    const by = (c: number) => rows.find((r) => r.category_id === c)!;
    expect(by(1)).toMatchObject({ change: "same", delta: 0 });
    expect(by(2)).toMatchObject({ change: "changed", before: 200, after: 250, delta: 50 });
    expect(by(3)).toMatchObject({ change: "removed", before: 50, after: null, delta: -50 });
    expect(by(4)).toMatchObject({ change: "added", before: null, after: 30, delta: 30 });
  });
  it("같은 항목이라도 행사가 다르면 다른 줄", () => {
    const rows = diffBudgets([bl(1, null, 100)], [bl(1, 7, 100)]);
    expect(rows.map((r) => r.change).sort()).toEqual(["added", "removed"]);
  });
});

const cat = (id: number, over: Partial<Category> = {}) => ({ id, kind: "expense", name: `c${id}`, hidden: false, ...over }) as Category;
const ev = (id: number, over: Partial<LedgerEvent> = {}) => ({ id, name: `e${id}`, hidden: false, ...over }) as LedgerEvent;
const edit = (category_id: string, event_id: string, amount: string, rationale = ""): EditLine => ({ key: `${category_id}-${event_id}`, category_id, event_id, amount, rationale });

describe("draftErrors", () => {
  const cats = [cat(1), cat(2, { hidden: true }), cat(3, { kind: "income" })];
  const evs = [ev(10), ev(11, { hidden: true })];
  const run = (lines: EditLine[], title = "본예산", note = "") => draftErrors({ title, note, lines }, cats, evs);
  it("빈 초안도 제목만 있으면 저장 가능", () => {
    expect(run([]).ok).toBe(true);
    expect(run([], "  ").title).toMatch(/제목/);
  });
  it("줄마다 DB가 거부할 것을 미리 알린다", () => {
    const r = run([
      edit("", "", "100"), edit("3", "", "100"), edit("2", "", "100"), edit("1", "11", "100"), edit("1", "99", "100"),
      edit("1", "", "1.5"), edit("1", "", "abc"), edit("1", "10", "100000000001"), edit("1", "", "10", "x".repeat(501)),
    ]);
    expect(r.lines.every((m) => m != null)).toBe(true);
    expect(r.lines[2]).toMatch(/숨긴 항목/);
    expect(r.lines[3]).toMatch(/숨긴 행사/);
    expect(r.ok).toBe(false);
  });
  it("같은 (항목, 행사)는 두 번째 줄만 오류, 행사가 다르면 허용, 0원 허용", () => {
    const r = run([edit("1", "", "0"), edit("1", "", "5"), edit("1", "10", "5")]);
    expect(r.lines).toEqual([null, expect.stringMatching(/이미 있습니다/), null]);
  });
  it("쉼표·공백이 든 금액은 받는다", () => {
    expect(run([edit("1", "", "1,000 ")]).ok).toBe(true);
  });
  it("500줄 초과", () => {
    const many = Array.from({ length: 501 }, (_, i) => edit("1", String(i), "1"));
    expect(run(many).general).toMatch(/500/);
  });
});

describe("toInputs", () => {
  it("금액은 숫자, 행사·근거가 비면 키를 뺀다(null 금지)", () => {
    expect(toInputs([edit("1", "", "1,500"), edit("2", "10", "7", "근거")])).toEqual([
      { category_id: 1, planned_amount_krw: 1500 },
      { category_id: 2, event_id: 10, planned_amount_krw: 7, rationale: "근거" },
    ]);
    const first = toInputs([edit("1", "", "5")])[0];
    expect("event_id" in first).toBe(false);
    expect("rationale" in first).toBe(false);
  });
});

describe("draftSignature", () => {
  it("키·금액 쉼표는 무시하고 내용이 바뀌면 달라진다", () => {
    const a = draftSignature({ title: "t", note: "", lines: linesFromBudget([bl(1, null, 1000)]) });
    const b = draftSignature({ title: "t", note: "", lines: [edit("1", "", "1,000")] });
    expect(a).toBe(b);
    expect(a).not.toBe(draftSignature({ title: "t", note: "", lines: [edit("1", "", "1001")] }));
  });
});
