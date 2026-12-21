import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import LevelBadge from "../components/LevelBadge";
import { notify } from "../components/Toast";
import { useFrozenYear } from "../hooks/useFrozenYear";
import {
  LINES_MAX,
  STATUS_LABELS,
  blankLine,
  diffBudgets,
  draftErrors,
  draftSignature,
  lineLabel,
  linesFromBudget,
  overWithPending,
  percentText,
  toInputs,
} from "../lib/budget";
import { seatHolders } from "../lib/closing";
import { approveBudget, getBudgetExecution, listBudgetLines, listBudgets, upsertBudgetDraft, type BudgetList } from "../lib/db/budget";
import { listCategories, listEvents } from "../lib/db/ledger";
import { listYearOfficers } from "../lib/db/org";
import { formatWon } from "../lib/ledgerFormat";
import type { Budget, BudgetExecution, BudgetLine, EditLine } from "../types/budget";
import type { Category, LedgerEvent } from "../types/ledger";
import type { Officer, OrgContextValue } from "../types/org";

const field = "mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm";
const button = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const th = "border border-slate-200 bg-slate-50 px-2 py-1.5 text-left font-medium whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1.5";
const num = `${td} text-right whitespace-nowrap`;

const signed = (n: number) => `${n > 0 ? "+" : ""}${formatWon(n)}`;

interface Loaded {
  yearId: number;
  list: BudgetList;
  exec: BudgetExecution | null;
  categories: Category[];
  events: LedgerEvent[];
  officers: Officer[];
  draftLines: BudgetLine[]; // the lines of the draft, when there is one
}

export default function BudgetPage({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const frozen = useFrozenYear(ctx, tick);

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setLoaded(null);
    setError(null);
    (async () => {
      const [list, exec, categories, events, officers] = await Promise.all([
        listBudgets(yearId),
        getBudgetExecution(yearId),
        listCategories(orgId),
        listEvents(yearId),
        listYearOfficers(yearId, ctx.roles),
      ]);
      const draft = list.budgets.find((b) => b.status === "draft");
      const draftLines = draft ? await listBudgetLines(draft.id) : [];
      return { yearId, list, exec, categories, events, officers, draftLines } satisfies Loaded;
    })().then(
      (l) => !stale && setLoaded(l),
      () => !stale && setError("예산 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."),
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ctx.roles follows the organization
  }, [yearId, orgId, tick]);

  if (!year || !organization) return <p className="text-slate-500">선택된 학과 또는 회계연도가 없습니다.</p>;
  // Kept with the year it was read for: another year never shows this one's budget, not even for a render
  const data = loaded && loaded.yearId === year.id ? loaded : null;
  const reload = () => setTick((t) => t + 1);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold text-slate-900">예산</h2>
        <Link to="/ledger" className="text-sm text-slate-700 underline">← 장부</Link>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}{" "}
          <button type="button" className="underline" onClick={reload}>다시 불러오기</button>
        </p>
      )}
      {!data && !error && <p className="text-slate-500">불러오는 중…</p>}
      {data && (
        <>
          <ExecutionSection exec={data.exec} hasDraft={data.list.budgets.some((b) => b.status === "draft")} />
          <EditorSection ctx={ctx} data={data} frozen={frozen != null} onChanged={reload} />
          <VersionsSection data={data} />
        </>
      )}
    </div>
  );
}

// ---- 집행률 ----

function ExecutionSection({ exec, hasDraft }: { exec: BudgetExecution | null; hasDraft: boolean }) {
  if (!exec) {
    return (
      <section aria-label="집행률 현황">
        <h3 className="font-medium text-slate-900">집행률 현황</h3>
        <p className="mt-1 text-sm text-slate-500">
          승인된 예산이 없습니다.{hasDraft ? " 임시 예산이 승인되면 집행률이 계산됩니다." : ""}
        </p>
      </section>
    );
  }
  const s = exec.summary;
  const cards: [string, string][] = [
    ["총 예산", formatWon(s.planned_krw)],
    ["확정 집행", formatWon(s.confirmed_krw)],
    ["결재 진행", formatWon(s.pending_krw)],
    ["잔여 예산", formatWon(s.remaining_krw)],
    ["확정 집행률", percentText(s.execution_rate_pct)],
  ];
  return (
    <section aria-label="집행률 현황" className="space-y-3">
      <h3 className="font-medium text-slate-900">
        집행률 현황 <span className="text-sm font-normal text-slate-500">v{exec.budget.version_no} {exec.budget.title}</span>
      </h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded border border-slate-200 p-3">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="mt-1 font-semibold text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {["항목·행사", "예산", "확정 집행", "결재 진행", "잔여", "확정 집행률"].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {exec.lines.map((l) => (
              <tr key={l.id}>
                <td className={td} title={l.rationale || undefined}>{lineLabel(l)}</td>
                <td className={num}>{formatWon(l.planned_krw)}</td>
                <td className={num}>{formatWon(l.confirmed_krw)}</td>
                <td className={num}>{formatWon(l.pending_krw)}</td>
                <td className={num}>{formatWon(l.remaining_krw)}</td>
                <td className={num}>
                  {percentText(l.execution_rate_pct)}
                  <LevelBadge planned={l.planned_krw} confirmed={l.confirmed_krw} />
                  {overWithPending(l) && <span className="ml-2 text-xs text-red-700">결재 진행 포함 시 초과</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-slate-700">
        예산 외 집행: 확정 {formatWon(s.unbudgeted_confirmed_krw)} · 결재 진행 {formatWon(s.unbudgeted_pending_krw)}
        <span className="text-slate-500"> (승인된 예산에 해당 항목·행사의 줄이 없는 지출)</span>
      </p>
    </section>
  );
}

// ---- 편성 ----

function EditorSection({ ctx, data, frozen, onChanged }: { ctx: OrgContextValue; data: Loaded; frozen: boolean; onChanged: () => void }) {
  const draft = data.list.budgets.find((b) => b.status === "draft") ?? null;
  const approved = data.list.budgets.find((b) => b.status === "approved") ?? null;
  const mayEdit = ctx.myRoles.some((r) => r.can_confirm || r.can_approve || r.can_proxy_approve);
  const maySign = seatHolders(data.officers).approve?.membership.user_id === ctx.userId;
  const [copy, setCopy] = useState<{ title: string; lines: EditLine[] } | null>(null);

  if (!mayEdit) return null;
  if (ctx.readOnlyReason || frozen) {
    return (
      <section aria-label="예산 편성">
        <h3 className="font-medium text-slate-900">예산 편성</h3>
        <p className="mt-1 text-sm text-slate-500">
          {frozen ? "연도 마감 요청 중이라 예산을 편성하거나 승인할 수 없습니다. 철회하면 다시 편성할 수 있습니다." : "열려 있는 회계연도에서만 예산을 편성할 수 있습니다."}
        </p>
      </section>
    );
  }
  // A copy of the approved version fills the editor of a year without a draft; once the draft is saved it is the draft
  const seed = draft ? null : copy;
  return (
    <section aria-label="예산 편성" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-slate-900">{approved ? "추경 편성" : "본예산 편성"}</h3>
        {approved && !draft && !copy && (
          <button
            type="button"
            className={button}
            onClick={() =>
              setCopy({
                title: `${approved.title} 추경`.slice(0, 100),
                lines: linesFromBudget(
                  (data.exec?.lines ?? []).map((l) => ({ category_id: l.category_id, event_id: l.event_id, planned_amount_krw: l.planned_krw, rationale: l.rationale })),
                ),
              })
            }
          >
            현재 승인본을 복사해 추경 초안 만들기
          </button>
        )}
      </div>
      {seed && <p role="status" className="text-sm text-amber-700">승인본을 복사해 채웠습니다. 저장하기 전에는 초안이 만들어지지 않습니다.</p>}
      {!draft && !seed && <p className="text-sm text-slate-500">임시 예산이 없습니다. 아래에서 제목과 항목을 적고 저장하면 초안이 만들어집니다.</p>}
      <Editor
        key={`${draft?.id ?? (seed ? "copy" : "new")}:${draft?.updated_at ?? ""}`}
        ctx={ctx}
        data={data}
        draft={draft}
        seed={seed}
        maySign={maySign}
        onCancelCopy={() => setCopy(null)}
        onChanged={() => {
          setCopy(null);
          onChanged();
        }}
      />
    </section>
  );
}

function Editor(props: {
  ctx: OrgContextValue;
  data: Loaded;
  draft: Budget | null;
  seed: { title: string; lines: EditLine[] } | null;
  maySign: boolean;
  onCancelCopy: () => void;
  onChanged: () => void;
}) {
  const { data, draft, seed, maySign } = props;
  const yearId = data.yearId;
  const base = useMemo(
    () => ({ title: draft?.title ?? "", note: draft?.note ?? "", lines: draft ? linesFromBudget(data.draftLines) : [] }),
    [draft, data.draftLines],
  );
  const [title, setTitle] = useState(seed?.title ?? base.title);
  const [note, setNote] = useState(base.note);
  const [lines, setLines] = useState<EditLine[]>(seed?.lines ?? base.lines);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expense = useMemo(() => data.categories.filter((c) => c.kind === "expense"), [data.categories]);
  const errors = draftErrors({ title, note, lines }, data.categories, data.events);
  const dirty = draftSignature({ title, note, lines }) !== draftSignature(base);
  const canSave = errors.ok && (dirty || !draft);
  const catName = (id: string) => data.categories.find((c) => String(c.id) === id)?.name ?? "";

  const patch = (key: string, p: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      props.onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "요청을 처리하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    run(async () => {
      await upsertBudgetDraft(yearId, title.trim(), note, toInputs(lines));
      notify("예산 초안을 저장했습니다.");
    });
  const approve = () => {
    if (!draft) return;
    if (!window.confirm(`'${draft.title}'을(를) 예산으로 승인합니다. 이전 승인본은 대체되고, 승인된 예산은 고칠 수 없습니다(바꾸려면 추경). 승인할까요?`)) return;
    return run(async () => {
      // the updated_at as read: the DB refuses it when the draft was saved again since this screen loaded
      await approveBudget(draft.id, draft.updated_at);
      notify("예산을 승인했습니다.");
    });
  };
  const approveBlock = !draft ? null : dirty ? "저장하지 않은 변경이 있어 승인할 수 없습니다. 먼저 저장하세요." : data.draftLines.length === 0 ? "항목이 1개 이상 있어야 승인할 수 있습니다." : null;

  return (
    <div className="space-y-3">
      <label className="block text-sm">
        제목
        <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {errors.title && title !== "" && <p role="alert" className="text-sm text-red-600">{errors.title}</p>}
      <label className="block text-sm">
        메모
        <textarea className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {errors.note && <p role="alert" className="text-sm text-red-600">{errors.note}</p>}
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={l.key} className="rounded border border-slate-200 p-2">
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_9rem]">
              <label className="block text-xs text-slate-600">
                항목
                <select aria-label={`항목 ${i + 1}`} className={field} value={l.category_id} onChange={(e) => patch(l.key, { category_id: e.target.value })}>
                  <option value="">선택</option>
                  {expense.filter((c) => !c.hidden || String(c.id) === l.category_id).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}{c.hidden ? " (숨김)" : ""}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-slate-600">
                행사
                <select aria-label={`행사 ${i + 1}`} className={field} value={l.event_id} onChange={(e) => patch(l.key, { event_id: e.target.value })}>
                  <option value="">없음(항목 공통)</option>
                  {data.events.filter((ev) => !ev.hidden || String(ev.id) === l.event_id).map((ev) => (
                    <option key={ev.id} value={ev.id}>{ev.name}{ev.hidden ? " (숨김)" : ""}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-slate-600">
                예산 금액
                <input aria-label={`금액 ${i + 1}`} inputMode="numeric" className={`${field} text-right`} value={l.amount} onChange={(e) => patch(l.key, { amount: e.target.value })} />
              </label>
            </div>
            <label className="mt-2 block text-xs text-slate-600">
              산출 근거
              <input aria-label={`근거 ${i + 1}`} className={field} value={l.rationale} onChange={(e) => patch(l.key, { rationale: e.target.value })} />
            </label>
            <div className="mt-1 flex items-center justify-between">
              {errors.lines[i] ? <p role="alert" className="text-sm text-red-600">{i + 1}번 줄{catName(l.category_id) && `(${catName(l.category_id)})`}: {errors.lines[i]}</p> : <span />}
              <button type="button" className="text-sm text-slate-600 underline" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                줄 삭제
              </button>
            </div>
          </div>
        ))}
        {errors.general && <p role="alert" className="text-sm text-red-600">{errors.general}</p>}
        <button type="button" className={button} disabled={lines.length >= LINES_MAX} onClick={() => setLines((ls) => [...ls, blankLine()])}>
          + 줄 추가
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}{" "}
          {/* the draft may have been saved by someone else: the approval token is stale until the screen reads it again */}
          <button type="button" className="underline" disabled={busy} onClick={() => (!dirty || window.confirm("저장하지 않은 변경이 있으면 사라질 수 있습니다. 최신 내용을 다시 불러올까요?")) && props.onChanged()}>
            최신 내용 다시 불러오기
          </button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primary} disabled={busy || !canSave} onClick={() => void save()}>
          {draft ? "초안 저장" : "초안 만들기"}
        </button>
        {seed && <button type="button" className={button} disabled={busy} onClick={props.onCancelCopy}>복사 취소</button>}
        {maySign && draft && (
          <button type="button" className={button} disabled={busy || approveBlock != null} onClick={() => void approve()}>
            승인
          </button>
        )}
        {dirty && draft && <span className="text-sm text-amber-700">저장하지 않은 변경이 있습니다.</span>}
      </div>
      {maySign && approveBlock && <p className="text-sm text-slate-500">{approveBlock}</p>}
      {draft && !maySign && <p className="text-sm text-slate-500">승인은 학회장(공석이면 부학회장)만 할 수 있습니다.</p>}
    </div>
  );
}

// ---- 버전 이력·비교 ----

function VersionsSection({ data }: { data: Loaded }) {
  const { budgets, names } = data.list;
  const [fromId, setFromId] = useState<number | null>(null);
  const [toId, setToId] = useState<number | null>(null);
  // default: the two newest versions, older against newer
  const from = fromId ?? budgets[1]?.id ?? null;
  const to = toId ?? budgets[0]?.id ?? null;
  const [pair, setPair] = useState<{ from: number; to: number; before: BudgetLine[]; after: BudgetLine[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (from == null || to == null) return setPair(null);
    let stale = false;
    setFailed(false);
    Promise.all([listBudgetLines(from), listBudgetLines(to)]).then(
      ([before, after]) => !stale && setPair({ from, to, before, after }),
      () => !stale && (setPair(null), setFailed(true)),
    );
    return () => {
      stale = true;
    };
  }, [from, to]);

  const catName = (id: number) => data.categories.find((c) => c.id === id)?.name ?? `항목 #${id}`;
  const evName = (id: number | null) => (id == null ? null : (data.events.find((e) => e.id === id)?.name ?? `행사 #${id}`));
  const rows = pair && pair.from === from && pair.to === to ? diffBudgets(pair.before, pair.after) : null;
  const changed = rows?.filter((r) => r.change !== "same") ?? [];

  return (
    <section aria-label="버전 이력" className="space-y-3">
      <h3 className="font-medium text-slate-900">버전 이력</h3>
      {budgets.length === 0 ? (
        <p className="text-sm text-slate-500">아직 편성된 예산이 없습니다.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>{["버전", "제목", "상태", "작성", "승인", "승인일"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {budgets.map((b) => (
                <tr key={b.id}>
                  <td className={`${td} whitespace-nowrap`}>v{b.version_no}</td>
                  <td className={td}>{b.title}</td>
                  <td className={`${td} whitespace-nowrap`}>{STATUS_LABELS[b.status]}</td>
                  <td className={`${td} whitespace-nowrap`}>{names.get(b.created_by) ?? "-"}</td>
                  <td className={`${td} whitespace-nowrap`}>{b.approved_by ? (names.get(b.approved_by) ?? "-") : "-"}</td>
                  <td className={`${td} whitespace-nowrap`}>{b.approved_at ? b.approved_at.slice(0, 10) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {budgets.length >= 2 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <label>
              기준 버전
              <select aria-label="기준 버전" className={field} value={from ?? ""} onChange={(e) => setFromId(Number(e.target.value))}>
                {budgets.map((b) => <option key={b.id} value={b.id}>v{b.version_no} {b.title} ({STATUS_LABELS[b.status]})</option>)}
              </select>
            </label>
            <label>
              비교 버전
              <select aria-label="비교 버전" className={field} value={to ?? ""} onChange={(e) => setToId(Number(e.target.value))}>
                {budgets.map((b) => <option key={b.id} value={b.id}>v{b.version_no} {b.title} ({STATUS_LABELS[b.status]})</option>)}
              </select>
            </label>
          </div>
          {failed && <p role="alert" className="text-sm text-red-600">버전 항목을 불러오지 못했습니다.</p>}
          {rows && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm" aria-label="버전 비교">
                <thead>
                  <tr>{["항목·행사", "기준", "비교", "증감", "구분"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {changed.map((r) => (
                    <tr key={`${r.category_id}:${r.event_id ?? ""}`}>
                      <td className={td}>{lineLabel({ category_name: catName(r.category_id), event_name: evName(r.event_id) })}</td>
                      <td className={num}>{r.before == null ? "-" : formatWon(r.before)}</td>
                      <td className={num}>{r.after == null ? "-" : formatWon(r.after)}</td>
                      <td className={`${num} ${r.delta > 0 ? "text-red-700" : r.delta < 0 ? "text-blue-700" : ""}`}>{signed(r.delta)}</td>
                      <td className={`${td} whitespace-nowrap`}>{{ added: "추가", removed: "삭제", changed: "변경", same: "" }[r.change]}</td>
                    </tr>
                  ))}
                  {changed.length === 0 && (
                    <tr><td className={td} colSpan={5}>두 버전의 항목이 같습니다.</td></tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <th className={th}>합계</th>
                    <td className={num}>{formatWon((rows ?? []).reduce((s, r) => s + (r.before ?? 0), 0))}</td>
                    <td className={num}>{formatWon((rows ?? []).reduce((s, r) => s + (r.after ?? 0), 0))}</td>
                    <td className={num}>{signed((rows ?? []).reduce((s, r) => s + r.delta, 0))}</td>
                    <td className={td}>같은 항목 {(rows?.length ?? 0) - changed.length}줄</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

