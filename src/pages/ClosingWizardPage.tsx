import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, Lock, TriangleAlert } from "lucide-react";
import PdfDownloadButton from "../components/PdfDownloadButton";
import { notify } from "../components/Toast";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { confirmDialog } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import { Table, Td, Th } from "../components/ui/Table";
import Textarea from "../components/ui/Textarea";
import { kstText } from "../lib/bank";
import {
  bankBalanceText,
  CLOSING_LABELS,
  HANDOVER_NOTE_MAX,
  NOTE_MAX,
  activeClosing,
  canAcknowledgeHandover,
  checkRows,
  closingActors,
  handoverNoteLength,
  handoverProgress,
  nextYearOf,
  parseReported,
  phraseOk,
  priorClosedYearOf,
  requestProblems,
  seatHolders,
  seatTitles,
  CONFIRM_PHRASE,
} from "../lib/closing";
import {
  acknowledgeHandover,
  approveFiscalYearClose,
  cancelFiscalYearClose,
  getReadiness,
  listClosings,
  listHandoverAcknowledgements,
  openNextFiscalYear,
  prepareNextFiscalYear,
  requestFiscalYearClose,
  type ClosingList,
} from "../lib/db/closing";
import { exportSettlementPdf } from "../lib/api";
import { listOfficerInvites } from "../lib/db/officers";
import { listYearOfficers } from "../lib/db/org";
import { formatWon } from "../lib/ledgerFormat";
import type { ClosingReadiness, FiscalYearClosing } from "../types/closing";
import type { FiscalYear, Officer, OrgContextValue } from "../types/org";

const h3 = "text-base font-semibold text-ink";
const CLOSING_TONES = { requested: "warning", closed: "success", cancelled: "neutral" } as const;

interface Loaded {
  yearId: number;
  list: ClosingList;
  officers: Officer[];
  readiness: ClosingReadiness | null; // only while the year is open, without a request, for an officer of the year
}

const name = (names: Map<string, string>, id: string | null) => (id ? (names.get(id) ?? "알 수 없음") : "");

/** 연도 마감 (/ledger/closing): check the year, request the close (총무), approve it (학회장), then prepare and open the next
 * year with the carryover. The screen only guides and offers buttons; every rule is enforced by the database. */
export default function ClosingWizardPage({ ctx }: { ctx: OrgContextValue }) {
  const year = ctx.year;
  const yearId = year?.id ?? null;
  const yearStatus = year?.status;
  const asOfficer = ctx.readOnlyReason !== "not_member"; // the readiness check is for an officer of the year
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const yearNow = useRef(yearId); // an action that outlives a year switch must not report into the new year's page
  yearNow.current = yearId;

  // Another year or organization: nothing of the previous one stays on the screen, not even for a moment
  useEffect(() => {
    setLoaded(null);
    setLoadError(null);
    setActionError(null);
  }, [yearId]);

  useEffect(() => {
    if (yearId == null || !ctx.organization) return;
    let stale = false;
    (async () => {
      try {
        const [list, officers] = await Promise.all([listClosings(yearId), listYearOfficers(yearId, ctx.roles)]);
        const needsChecks = yearStatus === "open" && asOfficer && !activeClosing(list.closings);
        const readiness = needsChecks ? await getReadiness(yearId) : null;
        if (stale) return;
        setLoadError(null);
        setLoaded({ yearId, list, officers, readiness });
      } catch (e) {
        if (!stale) setLoadError(e instanceof Error ? e.message : "연도 마감 정보를 불러오지 못했습니다.");
      }
    })();
    return () => {
      stale = true;
    };
  }, [yearId, yearStatus, asOfficer, tick, ctx.organization, ctx.roles]);

  const refresh = useCallback(() => {
    ctx.reload();
    setTick((t) => t + 1);
  }, [ctx]);

  /** One action at a time. The write already cleared the read cache; the context is read again so the year's status,
   * the roster permission and the badges follow at once. */
  const run = useCallback(
    async <T,>(action: () => Promise<T>, done: (r: T) => string): Promise<T | undefined> => {
      const startedIn = yearNow.current;
      setBusy(true);
      setActionError(null);
      try {
        const r = await action();
        notify(done(r));
        refresh();
        return r;
      } catch (e) {
        if (yearNow.current === startedIn) setActionError(e instanceof Error ? e.message : "요청을 처리하지 못했습니다.");
        refresh(); // the state may have changed under us (someone else acted): show what is true now, not the short-lived cache
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  if (!ctx.organization || !year) return <p className="text-sm text-ink-muted">선택된 조직이나 연도가 없습니다.</p>;
  const data = loaded && loaded.yearId === year.id ? loaded : null;
  const closing = data ? activeClosing(data.list.closings) : null;
  const actors = data ? closingActors(ctx.userId, data.officers, closing) : null;
  const prior = priorClosedYearOf(ctx.years, year);
  const titles = seatTitles(ctx.roles);
  const takeover = data && prior && (
    <PriorHandover key={year.id} ctx={ctx} year={year} prior={prior} officers={data.officers} busy={busy} run={run} tick={tick} />
  );

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title={`연도 마감 · ${year.year}년도`}
        subtitle={`1단계 사전 점검 → 2단계 마감 요청(${titles.confirm})·확정(${titles.approve}) → 3단계 다음 연도 열기`}
      />
      {loadError && <Alert tone="danger" role="alert">{loadError}</Alert>}
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      {!data && !loadError && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      {data && actors && (
        <>
          {year.status === "pending" && (
            <Alert>이 연도는 아직 열리지 않았습니다(인계 대기). 앞 연도의 마감과 개시가 끝나면 사용할 수 있습니다.</Alert>
          )}
          {/* While this year's close is waiting for a decision, last year's amounts come after it: both have a balance to carry over */}
          {year.status !== "closed" && !closing && takeover}
          {year.status === "open" && !closing && (
            <OpenPanel ctx={ctx} data={data} canRequest={actors.canRequest} asOfficer={asOfficer} busy={busy} run={run} refresh={() => setTick((t) => t + 1)} />
          )}
          {year.status === "open" && closing?.status === "requested" && (
            <RequestedPanel closing={closing} names={data.list.names} titles={titles} actors={actors} busy={busy} run={run} />
          )}
          {year.status !== "closed" && closing && takeover}
          {year.status === "closed" && (
            <ClosedPanel ctx={ctx} year={year} closing={closing} data={data} busy={busy} run={run} tick={tick} />
          )}
          {year.status === "closed" && takeover}
          <History closings={data.list.closings} names={data.list.names} />
        </>
      )}
    </div>
  );
}

type Run = <T>(action: () => Promise<T>, done: (r: T) => string) => Promise<T | undefined>;

/** The year's closing confirmation as an official A4 PDF; the server takes the confirmed closing, else the one asked for. */
function HandoverPdf({ closing, label = "마감 확인서 PDF" }: { closing: FiscalYearClosing; label?: string }) {
  return (
    <PdfDownloadButton
      label={label}
      scope={`${closing.org_id}:${closing.fiscal_year_id}`}
      download={() => exportSettlementPdf({ doc_type: "handover", fiscal_year_id: closing.fiscal_year_id })}
    />
  );
}

function Facts({ closing, names }: { closing: FiscalYearClosing; names: Map<string, string> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm tabular-nums sm:grid-cols-2">
      <div><dt className="inline text-ink-muted">이월할 잔액 </dt><dd className="inline font-medium">{formatWon(closing.closing_balance_krw)}</dd></div>
      <div><dt className="inline text-ink-muted">요청 </dt><dd className="inline">{name(names, closing.requested_by)} · {kstText(closing.requested_at)}</dd></div>
      <div><dt className="inline text-ink-muted">증빙 없는 지출 </dt><dd className="inline">{closing.missing_evidence_count}건</dd></div>
      <div><dt className="inline text-ink-muted">중복 의심 </dt><dd className="inline">{closing.duplicate_suspect_count}건</dd></div>
      <div><dt className="inline text-ink-muted">연결되지 않은 은행 행 </dt><dd className="inline">{closing.unlinked_bank_row_count}건</dd></div>
      <div>
        <dt className="inline text-ink-muted">은행 잔액 </dt>
        <dd className="inline">
          {closing.bank_ending_balance_krw == null
            ? "은행 원장 없음"
            : bankBalanceText(closing.bank_ending_balance_krw, closing.closing_balance_krw)}
        </dd>
      </div>
      {closing.reported_bank_balance_krw != null && (
        <div><dt className="inline text-ink-muted">입력한 통장 잔액 </dt><dd className="inline">{formatWon(closing.reported_bank_balance_krw)}</dd></div>
      )}
      {closing.closing_note && (
        <div className="sm:col-span-2"><dt className="inline text-ink-muted">마감 메모 </dt><dd className="inline whitespace-pre-wrap">{closing.closing_note}</dd></div>
      )}
    </dl>
  );
}

/** One read that fails and retries on its own, apart from the rest of the page. `tick` reads it again in place; what is
 * read never changes while mounted (the components below are keyed by it). */
function usePart<T>(load: () => Promise<T>, tick: number) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let stale = false;
    load().then(
      (data) => !stale && setState({ data, error: null }),
      (e) => !stale && setState({ data: null, error: e instanceof Error ? e.message : "불러오지 못했습니다." }),
    );
    return () => {
      stale = true;
    };
  }, [tick, again]);
  return { ...state, retry: () => setAgain((n) => n + 1) };
}

function PartError({ message, retry }: { message: string; retry(): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p role="alert" className="text-danger">{message}</p>
      <Button size="sm" onClick={retry}>다시 시도</Button>
    </div>
  );
}

/** What this year's officers take over: the closing of the year before, who confirmed it, and the confirmation itself.
 * Nothing waits for it. Absent when the year before was closed without a closing record (nothing to confirm). */
function PriorHandover({
  ctx, year, prior, officers, busy, run, tick,
}: {
  ctx: OrgContextValue; year: FiscalYear; prior: FiscalYear; officers: Officer[]; busy: boolean; run: Run; tick: number;
}) {
  const { data, error, retry } = usePart(() => listClosings(prior.id), tick);
  const closing = data ? activeClosing(data.closings) : null;
  if (!error && closing?.status !== "closed") return null;
  return (
    <Card as="section" className="space-y-3" aria-label="직전 연도 인수 확인">
      <h3 className={h3}>직전 연도({prior.year}년도) 인수 확인</h3>
      {error && <PartError message={error} retry={retry} />}
      {data && closing && (
        <>
          <Facts closing={closing} names={data.names} />
          <HandoverPdf closing={closing} label={`${prior.year}년도 마감 확인서 PDF`} />
          <HandoverStatus ctx={ctx} year={year} prior={prior} closing={closing} officers={officers} busy={busy} run={run} tick={tick} />
        </>
      )}
    </Card>
  );
}

function HandoverStatus({
  ctx, year, prior, closing, officers, busy, run, tick,
}: {
  ctx: OrgContextValue; year: FiscalYear; prior: FiscalYear; closing: FiscalYearClosing; officers: Officer[]; busy: boolean; run: Run; tick: number;
}) {
  const { data, error, retry } = usePart(() => listHandoverAcknowledgements(closing.id), tick);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false); // confirmed just now: no form while the list is read again, nor if that read fails
  if (error) return <PartError message={error} retry={retry} />;
  if (!data) return <p className="text-sm text-ink-muted">인계 확인 현황을 불러오는 중…</p>;
  const { rows, confirmed, total } = handoverProgress(officers, data.acks);
  const length = handoverNoteLength(note);
  return (
    <div className="space-y-3 border-t border-surface-muted pt-3">
      <p className="text-sm font-medium text-ink">{year.year}년도 임원 {confirmed}/{total}명 확인 완료</p>
      <ul className="space-y-1.5 text-sm">
        {rows.map((r) => (
          <li key={r.userId}>
            {r.fullName ?? name(data.names, r.userId)}
            {r.roles.length > 0 && <span className="text-ink-muted"> ({r.roles.join(" · ")})</span>}
            {!r.active && <span className="text-ink-muted"> · 물러난 임원</span>}
            {" · "}
            {r.ack ? <Badge tone="success">확인 {kstText(r.ack.acknowledged_at)}</Badge> : <Badge tone="warning">미확인</Badge>}
            {r.ack?.note && <p className="whitespace-pre-wrap break-words text-ink-muted">{r.ack.note}</p>}
          </li>
        ))}
      </ul>
      {!done && canAcknowledgeHandover(year.status, officers, data.acks, ctx.userId) && (
        <form
          className="space-y-2 border-t border-surface-muted pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (length > HANDOVER_NOTE_MAX) return;
            const ok = await confirmDialog({
              title: `${prior.year}년도 인계를 확인할까요?`,
              message: `이월 잔액: ${formatWon(closing.closing_balance_krw)}\n\n한 번만 할 수 있고 되돌릴 수 없습니다.`,
              confirmLabel: "인계 확인",
            });
            if (!ok) return;
            const id = await run(() => acknowledgeHandover(closing.id, note.trim()), () => `${prior.year}년도 인계를 확인했습니다.`);
            if (id !== undefined) setDone(true);
          }}
        >
          <FormField
            label="인계 메모 · 선택"
            help={<span className={length > HANDOVER_NOTE_MAX ? "text-danger" : undefined}>{length}/{HANDOVER_NOTE_MAX}자</span>}
          >
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="인계 메모" />
          </FormField>
          <p className="text-sm text-warning">
            인계 메모는 지워지지 않고 이후 연도 임원도 읽습니다. 인계 확인은 한 번만 할 수 있으며 되돌릴 수 없습니다.
          </p>
          <Button type="submit" variant="primary" disabled={busy || length > HANDOVER_NOTE_MAX}>인계 확인</Button>
        </form>
      )}
    </div>
  );
}

/** Seen from the closed year: who confirmed. Its officers cannot read the next year's seats, so no roles and no total. */
function ConfirmedBy({ closingId, tick }: { closingId: number; tick: number }) {
  const { data, error, retry } = usePart(() => listHandoverAcknowledgements(closingId), tick);
  return (
    <Card as="section" className="space-y-3" aria-label="차기 임원 인수 확인">
      <h3 className={h3}>차기 임원 인수 확인{data && ` · 총 ${data.acks.length}명 확인`}</h3>
      {error && <PartError message={error} retry={retry} />}
      {!data && !error && <p className="text-sm text-ink-muted">인계 확인 현황을 불러오는 중…</p>}
      {data?.acks.length === 0 && <p className="text-sm text-ink-muted">아직 인계를 확인한 차기 임원이 없습니다. 확인이 없어도 다음 연도를 열 수 있습니다.</p>}
      {data && data.acks.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {data.acks.map((a) => (
            <li key={a.id}>
              {name(data.names, a.user_id)} · {kstText(a.acknowledged_at)}
              {a.note && <p className="whitespace-pre-wrap break-words text-ink-muted">{a.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Where a check that did not pass is dealt with. */
const placeOf = (r: ReturnType<typeof checkRows>[number]) =>
  r.code === "CHK-02" ? ["/inbox", "승인 요청"] : r.label.includes("은행") ? ["/ledger/bank", "은행 대조"] : ["/ledger", "장부"];

/** Steps 1 and 2: the checks of an open year and the request. */
function OpenPanel({
  ctx, data, canRequest, asOfficer, busy, run, refresh,
}: {
  ctx: OrgContextValue; data: Loaded; canRequest: boolean; asOfficer: boolean; busy: boolean; run: Run; refresh(): void;
}) {
  const [note, setNote] = useState("");
  const [reportedText, setReportedText] = useState("");
  const readiness = data.readiness;
  const reported = parseReported(reportedText);
  const treasurer = seatHolders(data.officers).confirm;
  const titles = seatTitles(ctx.roles);
  const rows = useMemo(() => (readiness ? checkRows(readiness) : []), [readiness]);
  if (!asOfficer) return <Alert>연도 마감 점검은 그 연도의 임원만 볼 수 있습니다.</Alert>;
  if (!readiness) return <p className="text-sm text-ink-muted">점검 결과를 불러오지 못했습니다.</p>;
  const problems = requestProblems(readiness, note, reported.error);
  return (
    <>
      <Card as="section" className="space-y-3" aria-label="마감 사전 점검">
        <div className="flex items-center justify-between">
          <h3 className={h3}>1단계 · 사전 점검</h3>
          <Button size="sm" onClick={refresh} disabled={busy}>다시 점검</Button>
        </div>
        <ul className="space-y-1.5 text-sm">
          {rows.map((r, i) => (
            <li key={i} className="flex items-start gap-2">
              {r.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="통과" />
              ) : (
                <TriangleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${r.kind === "hard" ? "text-danger" : "text-warning"}`} aria-label={r.kind === "hard" ? "막힘" : "경고"} />
              )}
              <span>
                <span className="text-ink-muted">{r.kind === "hard" ? "필수" : "경고"} · </span>
                {r.label}: <span className={r.ok ? "" : r.kind === "hard" ? "text-danger" : "text-warning"}>{r.detail}</span>
                {!r.ok && (
                  <>
                    {" "}
                    <Link to={placeOf(r)[0]} className="focus-ring whitespace-nowrap rounded text-brand-strong underline">{placeOf(r)[1]}에서 처리</Link>
                  </>
                )}
                <span className="text-xs text-ink-muted"> · {r.code}</span>
              </span>
            </li>
          ))}
        </ul>
        {readiness.blocked && <p className="text-sm text-danger">필수 항목이 남아 있어 마감을 요청할 수 없습니다. 처리한 뒤 다시 점검해 주세요.</p>}
      </Card>

      <Card as="section" className="space-y-3" aria-label="마감 요청">
        <h3 className={h3}>2단계 · 마감 요청</h3>
        {!canRequest ? (
          <p className="text-sm text-ink-muted">
            마감 요청은 {titles.confirm}만 할 수 있습니다 ({treasurer ? `현재 ${titles.confirm}: ${treasurer.fullName ?? "이름 없음"}` : "이 연도에는 그 자리가 비어 있습니다"}).
          </p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const { year } = ctx;
              if (problems.length > 0 || !year) return;
              const ok = await confirmDialog({
                title: `${year.year}년도 마감을 요청할까요?`,
                message: "철회하거나 확정할 때까지 이 연도의 모든 기록·수정이 잠깁니다.",
                confirmLabel: "마감 요청",
                tone: "danger",
              });
              if (!ok) return;
              void run(
                () => requestFiscalYearClose(year.id, note.trim(), reported.value),
                () => `마감을 요청했습니다. ${titles.approve}의 확정을 기다립니다.`,
              );
            }}
          >
            <FormField label="통장 잔액 (선택, 원)" className="max-w-48">
              <Input value={reportedText} onChange={(e) => setReportedText(e.target.value)} inputMode="numeric" aria-label="통장 잔액" />
            </FormField>
            <FormField
              label={`마감 메모(소명)${readiness.note_required ? " · 필수" : " · 선택"}`}
              required={readiness.note_required}
              help={<span className={note.trim().length > NOTE_MAX ? "text-danger" : undefined}>{note.trim().length}/{NOTE_MAX}자</span>}
            >
              <Textarea required={false} aria-required={readiness.note_required} value={note} onChange={(e) => setNote(e.target.value)} aria-label="마감 메모" />
            </FormField>
            {problems.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-sm text-danger">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            )}
            <Button type="submit" variant="primary" disabled={busy || problems.length > 0}>마감 요청</Button>
          </form>
        )}
      </Card>
    </>
  );
}

/** A request in flight: the snapshot, the freeze, the withdrawal and the approval (step 3). */
function RequestedPanel({
  closing, names, titles, actors, busy, run,
}: {
  closing: FiscalYearClosing; names: Map<string, string>; titles: ReturnType<typeof seatTitles>; actors: ReturnType<typeof closingActors>; busy: boolean; run: Run;
}) {
  const [phrase, setPhrase] = useState("");
  return (
    <Card as="section" className="space-y-3" aria-label="마감 요청 현황">
      <h3 className={`flex items-center gap-2 ${h3}`}>
        <Lock className="h-4 w-4" aria-hidden /> 마감 요청 중
      </h3>
      <p className="text-sm text-warning">
        요청이 진행되는 동안 이 연도의 거래·증빙·변경 요청·명단·은행 내역 등 모든 기록과 수정이 잠겨 있습니다. 철회하면 바로 풀립니다.
      </p>
      <Facts closing={closing} names={names} />
      <HandoverPdf closing={closing} />
      {actors.canApprove ? (
        <div className="space-y-2 border-t border-surface-muted pt-3">
          <p className="text-sm text-ink">
            확정하면 이 연도는 <strong>영구히 잠기며 되돌릴 수 없습니다.</strong> 계속하려면 아래에 “{CONFIRM_PHRASE}”를 입력하세요.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="확정 확인 문구" className="w-48">
              <Input value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder={CONFIRM_PHRASE} />
            </FormField>
            <Button
              variant="danger"
              disabled={busy || !phraseOk(phrase)}
              onClick={() => void run(() => approveFiscalYearClose(closing.id), () => "연도 마감을 확정했습니다.")}
            >
              마감 확정
            </Button>
          </div>
        </div>
      ) : actors.isRequester ? (
        <p className="text-sm text-ink-muted">요청한 사람은 직접 확정할 수 없습니다. {titles.approve}(없으면 {titles.proxy})의 확정을 기다립니다.</p>
      ) : (
        <p className="text-sm text-ink-muted">{titles.approve}(없으면 {titles.proxy})의 확정을 기다리고 있습니다.</p>
      )}
      {actors.canCancel && (
        <div className="border-t border-surface-muted pt-3">
          <Button
            disabled={busy}
            onClick={() => void run(() => cancelFiscalYearClose(closing.id), () => "마감 요청을 철회했습니다. 기록 잠금이 풀렸습니다.")}
          >
            마감 요청 철회
          </Button>
        </div>
      )}
    </Card>
  );
}

/** A closed year: the confirmation, then the next year (prepare, then open with the carryover). */
function ClosedPanel({
  ctx, year, closing, data, busy, run, tick,
}: {
  ctx: OrgContextValue; year: FiscalYear; closing: FiscalYearClosing | null; data: Loaded; busy: boolean; run: Run; tick: number;
}) {
  const [phrase, setPhrase] = useState("");
  const [preparedId, setPreparedId] = useState<number | null>(null);
  const [carryoverTx, setCarryoverTx] = useState<number | null>(null);
  const next = nextYearOf(ctx.years, year); // readable only by someone who is (or was) an officer of that year
  const nextId = next?.status === "pending" ? next.id : preparedId;
  const isApproveSeat = seatHolders(data.officers).approve?.membership.user_id === ctx.userId;
  const names = data.list.names;
  const titles = seatTitles(ctx.roles);
  const orgId = ctx.organization!.id;
  // The year id once it is known to have no invite at all; unknown (loading, failed read) warns about nothing
  const [uninvitedId, setUninvitedId] = useState<number | null>(null);
  useEffect(() => {
    if (nextId == null || !isApproveSeat) return;
    let stale = false;
    listOfficerInvites(orgId).then(
      ({ invites }) => !stale && setUninvitedId(invites.some((i) => i.fiscal_year_id === nextId) ? null : nextId),
      () => !stale && setUninvitedId(null),
    );
    return () => {
      stale = true;
    };
  }, [orgId, nextId, isApproveSeat]);
  const inviteGuide = (
    <p className="text-sm text-ink">
      차기 임원은 <Link to="/settings#officers" className="focus-ring rounded text-brand-strong underline">설정 › 임원·역할</Link>에서 초대합니다.
    </p>
  );
  if (!closing || closing.status !== "closed") {
    return (
      <Card as="section" className="space-y-3">
        <p className="text-sm text-ink">
          이 연도는 앱의 마감 절차 없이 닫혀 있습니다(마감 이력 없음). 다음 연도는 운영자가 준비해야 합니다.
        </p>
      </Card>
    );
  }
  return (
    <>
      <Card as="section" className="space-y-3" aria-label="마감 확정">
        <h3 className={`flex items-center gap-2 ${h3}`}>
          <Lock className="h-4 w-4" aria-hidden /> 마감 확정
        </h3>
        <p className="text-sm text-ink">
          {name(names, closing.approved_by)}이(가) {closing.approved_at ? kstText(closing.approved_at) : ""}에 확정했습니다. 이 연도는 다시 열 수 없습니다.
        </p>
        <Facts closing={closing} names={names} />
        <HandoverPdf closing={closing} />
      </Card>
      <ConfirmedBy key={closing.id} closingId={closing.id} tick={tick} />
      <Card as="section" className="space-y-3" aria-label="다음 연도">
        <h3 className={h3}>3단계 · 다음 연도</h3>
        {carryoverTx != null ? (
          <p className="text-sm text-success">
            다음 연도를 열었습니다. 이월 거래(#{carryoverTx}) {formatWon(closing.closing_balance_krw)}이 자동으로 기록되었습니다. 초대를 수락했거나 운영자가 등록한
            차기 임원이 새 연도에서 작업할 수 있습니다.
          </p>
        ) : next && next.status !== "pending" ? (
          // prepare_next_fiscal_year builds on the LATEST year: from an older closed year it would open the wrong one
          <p className="text-sm text-ink">
            다음 연도({next.year}년도)는 이미 {next.status === "closed" ? "마감되었습니다" : "열려 있습니다"}.
          </p>
        ) : !isApproveSeat ? (
          <p className="text-sm text-ink-muted">다음 연도는 {titles.approve}(없으면 {titles.proxy})만 준비하고 열 수 있습니다.</p>
        ) : nextId == null ? (
          <div className="space-y-2">
            {inviteGuide}
            <p className="text-sm text-ink">다음 연도를 ‘인계 대기’ 상태로 준비합니다. 이미 준비되어 있으면 그대로 사용합니다.</p>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(
                  async () => {
                    const id = await prepareNextFiscalYear(ctx.organization!.id);
                    setPreparedId(id);
                    return id;
                  },
                  () => "다음 연도를 준비했습니다.",
                )
              }
            >
              다음 연도 준비
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {inviteGuide}
            {uninvitedId === nextId && (
              <Alert tone="warning">
                아직 다음 연도 임원을 초대하지 않았습니다. 초대를 한 건도 만들지 않고 열면 그 뒤에는 화면에서 초대할 수 없어 운영자가 임원을 직접 등록해야 합니다.
                운영자가 차기 임원을 이미 등록했다면 그대로 열어도 됩니다.
              </Alert>
            )}
            <p className="text-sm text-ink">
              다음 연도를 열면 마감 잔액 <strong>{formatWon(closing.closing_balance_krw)}</strong>이 첫 거래(이월)로 자동 기록됩니다. 계속하려면 “{CONFIRM_PHRASE}”를 입력하세요.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <FormField label="개시 확인 문구" className="w-48">
                <Input value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder={CONFIRM_PHRASE} />
              </FormField>
              <Button
                variant="primary"
                disabled={busy || !phraseOk(phrase)}
                onClick={() =>
                  void run(
                    async () => {
                      const tx = await openNextFiscalYear(nextId);
                      setCarryoverTx(tx);
                      return tx;
                    },
                    () => "다음 연도를 열고 이월 거래를 기록했습니다.",
                  )
                }
              >
                다음 연도 열기
              </Button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

function History({ closings, names }: { closings: FiscalYearClosing[]; names: Map<string, string> }) {
  if (closings.length === 0) return <EmptyState title="마감 요청 이력이 없습니다." />;
  return (
    <section aria-label="마감 이력" className="space-y-3">
      <h3 className={h3}>마감 이력</h3>
      <Table>
        <thead>
          <tr>
            <Th numeric className="w-px">요청</Th>
            <Th>상태</Th>
            <Th>요청자</Th>
            <Th>처리</Th>
            <Th numeric>이월 잔액</Th>
            <Th>메모</Th>
          </tr>
        </thead>
        <tbody>
          {closings.map((c) => (
            <tr key={c.id}>
              <Td numeric>{kstText(c.requested_at)}</Td>
              <Td><Badge tone={CLOSING_TONES[c.status]}>{CLOSING_LABELS[c.status]}</Badge></Td>
              <Td className="whitespace-nowrap">{name(names, c.requested_by)}</Td>
              <Td className="min-w-32 tabular-nums">
                {c.status === "closed" && `${name(names, c.approved_by)} · ${c.approved_at ? kstText(c.approved_at) : ""}`}
                {c.status === "cancelled" && `${name(names, c.cancelled_by)} · ${c.cancelled_at ? kstText(c.cancelled_at) : ""}`}
              </Td>
              <Td numeric>{formatWon(c.closing_balance_krw)}</Td>
              <Td className="min-w-40 whitespace-pre-wrap break-words">{c.closing_note}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}
