import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import ExecutionBar from "../components/ExecutionBar";
import LevelBadge from "../components/LevelBadge";
import { notify } from "../components/Toast";
import Alert from "../components/ui/Alert";
import Badge, { type BadgeTone } from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Collapse from "../components/ui/Collapse";
import { confirmDialog } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Select from "../components/ui/Select";
import Stats from "../components/ui/Stats";
import { Table, Td, Th, TOTAL } from "../components/ui/Table";
import Tabs from "../components/ui/Tabs";
import Textarea from "../components/ui/Textarea";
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
import { seatHolders, seatTitles } from "../lib/closing";
import { approveBudget, getBudgetExecution, listBudgetLines, listBudgets, upsertBudgetDraft, type BudgetList } from "../lib/db/budget";
import { listCategories, listEvents } from "../lib/db/ledger";
import { listYearOfficers } from "../lib/db/org";
import { formatWon } from "../lib/ledgerFormat";
import { noMotion } from "../lib/motion";
import type { Budget, BudgetExecution, BudgetLine, EditLine } from "../types/budget";
import type { Category, LedgerEvent } from "../types/ledger";
import type { Officer, OrgContextValue } from "../types/org";

const signed = (n: number) => `${n > 0 ? "+" : ""}${formatWon(n)}`;
const overdrawn = (left: number) => (left < 0 ? "text-danger" : undefined);

interface Loaded {
  yearId: number;
  list: BudgetList;
  exec: BudgetExecution | null;
  categories: Category[];
  events: LedgerEvent[];
  officers: Officer[];
  draftLines: BudgetLine[]; // the lines of the draft, when there is one
}

type Tab = "exec" | "edit" | "history";
const STATUS_TONES: Record<Budget["status"], BadgeTone> = { draft: "warning", approved: "success", superseded: "neutral" };
const loading = <p className="text-sm text-ink-muted">불러오는 중…</p>;

export default function BudgetPage({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // Kept here, not in a section: a save reads everything again and the open tab must survive that
  const { hash, key } = useLocation();
  const [chosenTab, setTab] = useState<Tab>("exec");
  // The alerts link to /ledger/budget#edit: the 승인 button is on that tab. Also when this page is already showing
  useEffect(() => {
    if (hash === "#edit") setTab("edit");
  }, [hash, key]);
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

  if (!year || !organization) return <p className="text-sm text-ink-muted">선택된 조직 또는 회계연도가 없습니다.</p>;
  // Kept with the year it was read for: another year never shows this one's budget, not even for a render
  const data = loaded && loaded.yearId === year.id ? loaded : null;
  const reload = () => setTick((t) => t + 1);
  const mayEdit = ctx.myRoles.some((r) => r.can_confirm || r.can_approve || r.can_proxy_approve);
  const tab: Tab = chosenTab === "edit" && !mayEdit ? "exec" : chosenTab; // the right can go with the organization
  const tabs = [
    { id: "exec" as const, label: "집행률 현황" },
    ...(mayEdit ? [{ id: "edit" as const, label: "예산 편성" }] : []),
    { id: "history" as const, label: "버전 이력" },
  ];

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader title="예산" />
      <Tabs label="예산" tabs={tabs} value={tab} onChange={setTab} idPrefix="budget-tab-" panelId="budget-panel" />
      {error && (
        <Alert tone="danger" role="alert" action={<Button size="sm" onClick={reload}>다시 불러오기</Button>}>
          {error}
        </Alert>
      )}
      {!data && !error && loading}
      <div role="tabpanel" id="budget-panel" aria-labelledby={`budget-tab-${tab}`}>
        {data && (
          <>
            {/* all three stay mounted: a half-written budget must survive a look at another tab */}
            <div hidden={tab !== "exec"}>
              <ExecutionSection
                exec={data.exec}
                hasDraft={data.list.budgets.some((b) => b.status === "draft")}
                onEdit={mayEdit && !ctx.readOnlyReason ? () => setTab("edit") : undefined}
              />
            </div>
            {mayEdit && (
              <div hidden={tab !== "edit"}>
                <EditorSection ctx={ctx} data={data} frozen={frozen != null} onChanged={reload} />
              </div>
            )}
            <div hidden={tab !== "history"}>
              <VersionsSection data={data} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---- 집행률 ----

function ExecutionSection({ exec, hasDraft, onEdit }: { exec: BudgetExecution | null; hasDraft: boolean; onEdit?: () => void }) {
  if (!exec) {
    return (
      <section aria-label="집행률 현황">
        <h3 className="text-base font-semibold text-ink">집행률 현황</h3>
        <EmptyState
          title={`승인된 예산이 없습니다.${hasDraft ? " 임시 예산이 승인되면 집행률이 계산됩니다." : ""}`}
          action={onEdit && !hasDraft && <Button onClick={onEdit}>예산 편성하기</Button>}
        />
      </section>
    );
  }
  const s = exec.summary;
  return (
    <section aria-label="집행률 현황" className="space-y-3">
      <h3 className="text-base font-semibold text-ink">
        집행률 현황 <span className="text-sm font-normal text-ink-muted">v{exec.budget.version_no} {exec.budget.title}</span>
      </h3>
      <Stats
        className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5"
        cellClassName="max-xl:first:col-span-2"
        items={[
          { label: "총 예산", value: formatWon(s.planned_krw) },
          { label: "확정 집행", value: formatWon(s.confirmed_krw) },
          { label: "결재 진행", value: formatWon(s.pending_krw) },
          { label: "잔여 예산", value: formatWon(s.remaining_krw), color: overdrawn(s.remaining_krw) },
          { label: "확정 집행률", value: percentText(s.execution_rate_pct) },
        ]}
      />
      <Table className="max-sm:[&_td]:px-2 max-sm:[&_th]:px-2">
        <thead>
          <tr>
            <Th>항목·행사</Th>
            <Th numeric>예산</Th>
            <Th numeric>확정 집행</Th>
            {/* Where the sheet is too narrow for them, these stand under the two amounts they belong to */}
            {["결재 진행", "잔여", "확정 집행률"].map((h) => (
              <Th key={h} numeric className="max-lg:hidden">{h}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {exec.lines.map((l) => (
            <tr key={l.id}>
              <Td className="min-w-28 sm:min-w-32" title={l.rationale || undefined}>
                {/* The warnings stand by the name: at the far end of the row a phone does not show them */}
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {lineLabel(l)}
                  <LevelBadge planned={l.planned_krw} confirmed={l.confirmed_krw} />
                </span>
                {overWithPending(l) && <span className="block text-xs text-danger">결재 진행 포함 시 초과</span>}
              </Td>
              <Td numeric>
                {formatWon(l.planned_krw)}
                <span className={`block text-xs lg:hidden ${overdrawn(l.remaining_krw) || "text-ink-muted"}`}>잔여 {formatWon(l.remaining_krw)}</span>
              </Td>
              <Td numeric>
                {formatWon(l.confirmed_krw)}
                <span className="block text-xs text-ink-muted lg:hidden">{percentText(l.execution_rate_pct)}</span>
                {l.pending_krw > 0 && <span className="block text-xs text-ink-muted lg:hidden">결재 진행 {formatWon(l.pending_krw)}</span>}
              </Td>
              <Td numeric className="max-lg:hidden">{formatWon(l.pending_krw)}</Td>
              <Td numeric className={`max-lg:hidden ${overdrawn(l.remaining_krw)}`}>{formatWon(l.remaining_krw)}</Td>
              <Td numeric className="max-lg:hidden">
                <ExecutionBar of={l} className="inline-block h-1.5 w-20 align-middle" />
                <span className="inline-block min-w-16">{percentText(l.execution_rate_pct)}</span>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="text-sm tabular-nums text-ink">
        예산 외 집행: 확정 {formatWon(s.unbudgeted_confirmed_krw)} · 결재 진행 {formatWon(s.unbudgeted_pending_krw)}
        <span className="text-ink-muted"> (승인된 예산에 해당 항목·행사의 줄이 없는 지출)</span>
      </p>
    </section>
  );
}

// ---- 편성 ----

function EditorSection({ ctx, data, frozen, onChanged }: { ctx: OrgContextValue; data: Loaded; frozen: boolean; onChanged: () => void }) {
  const draft = data.list.budgets.find((b) => b.status === "draft") ?? null;
  const approved = data.list.budgets.find((b) => b.status === "approved") ?? null;
  const maySign = seatHolders(data.officers).approve?.membership.user_id === ctx.userId;
  const [copy, setCopy] = useState<{ title: string; lines: EditLine[] } | null>(null);

  if (ctx.readOnlyReason || frozen) {
    return (
      <section aria-label="예산 편성">
        <h3 className="text-base font-semibold text-ink">예산 편성</h3>
        <p className="mt-1 text-sm text-ink-muted">
          {frozen ? "연도 마감 요청 중이라 예산을 편성하거나 승인할 수 없습니다. 철회하면 다시 편성할 수 있습니다." : "열려 있는 회계연도에서만 예산을 편성할 수 있습니다."}
        </p>
      </section>
    );
  }
  // A copy of the approved version fills the editor of a year without a draft; once the draft is saved it is the draft
  const seed = draft ? null : copy;
  return (
    <Card as="section" aria-label="예산 편성" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{approved ? "추경 편성" : "본예산 편성"}</h3>
        {approved && !draft && !copy && (
          <Button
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
          </Button>
        )}
      </div>
      {seed && <Alert tone="warning" role="status">승인본을 복사해 채웠습니다. 저장하기 전에는 초안이 만들어지지 않습니다.</Alert>}
      {!draft && !seed && <p className="text-sm text-ink-muted">임시 예산이 없습니다. 아래에서 제목과 항목을 적고 저장하면 초안이 만들어집니다.</p>}
      <Editor
        key={`${draft?.id ?? (seed ? "copy" : "new")}:${draft?.updated_at ?? ""}`}
        ctx={ctx}
        data={data}
        draft={draft}
        seed={seed}
        maySign={maySign}
        titles={seatTitles(ctx.roles)}
        onCancelCopy={() => setCopy(null)}
        onChanged={() => {
          setCopy(null);
          onChanged();
        }}
      />
    </Card>
  );
}

function Editor(props: {
  ctx: OrgContextValue;
  data: Loaded;
  draft: Budget | null;
  seed: { title: string; lines: EditLine[] } | null;
  maySign: boolean;
  titles: ReturnType<typeof seatTitles>;
  onCancelCopy: () => void;
  onChanged: () => void;
}) {
  const { data, draft, seed, maySign, titles } = props;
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

  // A removed line is out of the draft at once; what folds away on screen is only its picture (`gone`)
  const [folding, setFolding] = useState<{ line: EditLine; at: number }[]>([]);
  const rows = lines.map((line, i) => ({ line, i, gone: false }));
  // The last one removed first: each goes back in where it stood when it was removed
  for (const f of [...folding].reverse()) rows.splice(f.at, 0, { line: f.line, i: f.at, gone: true });
  const started = useRef(false); // the lines the editor opens with do not unfold, later ones do
  const undo = useRef<(() => void) | null>(null); // takes the 되돌리기 message away
  useEffect(() => {
    started.current = true;
    return () => undo.current?.(); // saved, or another year: this editor's lines are no more
  }, []);
  const unfold = (key: string) => setFolding((fs) => fs.filter((f) => f.line.key !== key));
  const remove = (line: EditLine, at: number) => {
    setLines((ls) => ls.filter((l) => l.key !== line.key));
    if (!noMotion()) setFolding((fs) => [...fs, { line, at }]);
    undo.current = notify(`${at + 1}번 줄을 지웠습니다.`, {
      action: {
        label: "되돌리기",
        onClick: () => {
          unfold(line.key);
          setLines((ls) => [...ls.slice(0, at), line, ...ls.slice(at)]);
        },
      },
    });
  };

  const patch = (key: string, p: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  async function run(fn: () => Promise<void>) {
    undo.current?.(); // what is saved is what is on screen now: a line put back meanwhile would be lost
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
  const approve = async () => {
    if (!draft) return;
    const ok = await confirmDialog({
      title: "예산을 승인할까요?",
      message: `「${draft.title}」\n\n이전 승인본은 대체되고, 승인된 예산은 고칠 수 없습니다(바꾸려면 추경).`,
      confirmLabel: "예산 승인",
    });
    if (!ok) return;
    return run(async () => {
      // the updated_at as read: the DB refuses it when the draft was saved again since this screen loaded
      await approveBudget(draft.id, draft.updated_at);
      notify("예산을 승인했습니다.");
    });
  };
  // The draft may have been saved by someone else: the approval token is stale until the screen reads it again
  const refresh = async () => {
    const ok =
      !dirty ||
      (await confirmDialog({
        title: "저장하지 않은 변경을 버릴까요?",
        message: "최신 내용을 다시 불러오면 저장하지 않은 변경이 사라질 수 있습니다.",
        confirmLabel: "버리고 불러오기",
        tone: "danger",
      }));
    if (ok) props.onChanged();
  };
  const approveBlock = !draft ? null : dirty ? "저장하지 않은 변경이 있어 승인할 수 없습니다. 먼저 저장하세요." : data.draftLines.length === 0 ? "항목이 1개 이상 있어야 승인할 수 있습니다." : null;

  return (
    <div className="space-y-4">
      <FormField label="제목" required error={title !== "" ? errors.title : undefined}>
        <Input required={false} aria-required="true" value={title} onChange={(e) => setTitle(e.target.value)} />
      </FormField>
      <FormField label="메모" error={errors.note}>
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      <div className="space-y-3">
        {rows.map(({ line: l, i, gone }) => (
          <Collapse key={l.key} open={!gone} appear={started.current} gap="0.75rem" onGone={() => unfold(l.key)}>
            <div className="space-y-1 border-t border-surface-muted pt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-muted">{i + 1}번 줄</span>
                <Button variant="ghost" size="sm" aria-label={`${i + 1}번 줄 삭제`} onClick={() => remove(l, i)}>
                  줄 삭제
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_9rem] lg:grid-cols-[1fr_1fr_9rem_1.5fr]">
                <FormField label="항목" required>
                  <Select required={false} aria-required="true" aria-label={`항목 ${i + 1}`} value={l.category_id} onChange={(e) => patch(l.key, { category_id: e.target.value })}>
                    <option value="">선택</option>
                    {expense.filter((c) => !c.hidden || String(c.id) === l.category_id).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}{c.hidden ? " (숨김)" : ""}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="행사">
                  <Select aria-label={`행사 ${i + 1}`} value={l.event_id} onChange={(e) => patch(l.key, { event_id: e.target.value })}>
                    <option value="">없음(항목 공통)</option>
                    {data.events.filter((ev) => !ev.hidden || String(ev.id) === l.event_id).map((ev) => (
                      <option key={ev.id} value={ev.id}>{ev.name}{ev.hidden ? " (숨김)" : ""}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="예산 금액" required>
                  <Input required={false} aria-required="true" aria-label={`금액 ${i + 1}`} inputMode="numeric" className="text-right tabular-nums" value={l.amount} onChange={(e) => patch(l.key, { amount: e.target.value })} />
                </FormField>
                <FormField label="산출 근거" className="sm:col-span-3 lg:col-span-1">
                  <Input aria-label={`근거 ${i + 1}`} value={l.rationale} onChange={(e) => patch(l.key, { rationale: e.target.value })} />
                </FormField>
              </div>
              {!gone && errors.lines[i] && <p role="alert" className="text-sm text-danger">{i + 1}번 줄{catName(l.category_id) && `(${catName(l.category_id)})`}: {errors.lines[i]}</p>}
            </div>
          </Collapse>
        ))}
        {errors.general && <p role="alert" className="text-sm text-danger">{errors.general}</p>}
        <Button disabled={lines.length >= LINES_MAX} onClick={() => setLines((ls) => [...ls, blankLine()])}>
          + 줄 추가
        </Button>
        {/* The amounts are typed without commas: the sum shows a zero too many */}
        <p className="border-t border-surface-muted pt-3 text-sm tabular-nums text-ink-muted">
          예산 합계 <span className="total-rule font-semibold text-ink">{formatWon(toInputs(lines).reduce((sum, l) => sum + (Number.isFinite(l.planned_amount_krw) ? l.planned_amount_krw : 0), 0))}</span>
        </p>
      </div>
      {error && (
        <Alert
          tone="danger"
          role="alert"
          action={<Button size="sm" disabled={busy} onClick={() => void refresh()}>최신 내용 다시 불러오기</Button>}
        >
          {error}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy || !canSave} onClick={() => void save()}>
          {draft ? "초안 저장" : "초안 만들기"}
        </Button>
        {seed && <Button disabled={busy} onClick={props.onCancelCopy}>복사 취소</Button>}
        {maySign && draft && (
          <Button disabled={busy || approveBlock != null} onClick={() => void approve()}>
            승인
          </Button>
        )}
        {!dirty && draft && <span className="text-sm text-ink-muted">저장할 변경이 없습니다.</span>}
        {dirty && draft && <span className="text-sm text-warning">저장하지 않은 변경이 있습니다.</span>}
      </div>
      {maySign && approveBlock && <p className="text-sm text-ink-muted">{approveBlock}</p>}
      {draft && !maySign && <p className="text-sm text-ink-muted">승인은 {titles.approve}(공석이면 {titles.proxy})만 할 수 있습니다.</p>}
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
      <h3 className="text-base font-semibold text-ink">버전 이력</h3>
      {budgets.length === 0 ? (
        <EmptyState title="아직 편성된 예산이 없습니다." />
      ) : (
        <Table>
          <thead>
            <tr>{["버전", "제목", "상태", "작성", "승인"].map((h) => <Th key={h}>{h}</Th>)}<Th numeric>승인일</Th></tr>
          </thead>
          <tbody>
            {budgets.map((b) => (
              <tr key={b.id}>
                <Td className="whitespace-nowrap tabular-nums">v{b.version_no}</Td>
                <Td className="min-w-32">{b.title}</Td>
                <Td><Badge tone={STATUS_TONES[b.status]}>{STATUS_LABELS[b.status]}</Badge></Td>
                <Td className="whitespace-nowrap">{names.get(b.created_by) ?? "-"}</Td>
                <Td className="whitespace-nowrap">{b.approved_by ? (names.get(b.approved_by) ?? "-") : "-"}</Td>
                <Td numeric>{b.approved_at ? b.approved_at.slice(0, 10) : "-"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {budgets.length >= 2 && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="기준 버전">
              <Select value={from ?? ""} onChange={(e) => setFromId(Number(e.target.value))}>
                {budgets.map((b) => <option key={b.id} value={b.id}>v{b.version_no} {b.title} ({STATUS_LABELS[b.status]})</option>)}
              </Select>
            </FormField>
            <FormField label="비교 버전">
              <Select value={to ?? ""} onChange={(e) => setToId(Number(e.target.value))}>
                {budgets.map((b) => <option key={b.id} value={b.id}>v{b.version_no} {b.title} ({STATUS_LABELS[b.status]})</option>)}
              </Select>
            </FormField>
          </div>
          {failed && <Alert tone="danger" role="alert">버전 항목을 불러오지 못했습니다.</Alert>}
          {rows && (
            <Table aria-label="버전 비교">
              <thead>
                <tr>
                  <Th>항목·행사</Th>
                  <Th numeric>증감</Th>
                  <Th numeric>기준</Th>
                  <Th numeric>비교</Th>
                  <Th>구분</Th>
                </tr>
              </thead>
              <tbody>
                {changed.map((r) => (
                  <tr key={`${r.category_id}:${r.event_id ?? ""}`}>
                    <Td className="min-w-32">{lineLabel({ category_name: catName(r.category_id), event_name: evName(r.event_id) })}</Td>
                    <Td numeric className="font-medium">{signed(r.delta)}</Td>
                    <Td numeric>{r.before == null ? "-" : formatWon(r.before)}</Td>
                    <Td numeric>{r.after == null ? "-" : formatWon(r.after)}</Td>
                    <Td className="whitespace-nowrap">{{ added: "추가", removed: "삭제", changed: "변경", same: "" }[r.change]}</Td>
                  </tr>
                ))}
                {changed.length === 0 && (
                  <tr><Td colSpan={5}>두 버전의 항목이 같습니다.</Td></tr>
                )}
              </tbody>
              <tfoot className={TOTAL}>
                <tr>
                  <Th scope="row">합계</Th>
                  <Td numeric><span className="total-rule">{signed((rows ?? []).reduce((s, r) => s + r.delta, 0))}</span></Td>
                  <Td numeric><span className="total-rule">{formatWon((rows ?? []).reduce((s, r) => s + (r.before ?? 0), 0))}</span></Td>
                  <Td numeric><span className="total-rule">{formatWon((rows ?? []).reduce((s, r) => s + (r.after ?? 0), 0))}</span></Td>
                  <Td className="whitespace-nowrap font-normal tabular-nums text-ink-muted">같은 항목 {(rows?.length ?? 0) - changed.length}줄</Td>
                </tr>
              </tfoot>
            </Table>
          )}
        </div>
      )}
    </section>
  );
}

