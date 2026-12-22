import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, Lock, TriangleAlert } from "lucide-react";
import PdfDownloadButton from "../components/PdfDownloadButton";
import { notify } from "../components/Toast";
import { kstText } from "../lib/bank";
import {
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

const primary = "rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const secondary = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const card = "space-y-3 rounded-lg border border-slate-200 bg-white p-4";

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

  if (!ctx.organization || !year) return <p className="text-slate-500">선택된 학과나 연도가 없습니다.</p>;
  const data = loaded && loaded.yearId === year.id ? loaded : null;
  const closing = data ? activeClosing(data.list.closings) : null;
  const actors = data ? closingActors(ctx.userId, data.officers, closing) : null;
  const prior = priorClosedYearOf(ctx.years, year);
  const takeover = data && prior && (
    <PriorHandover key={year.id} ctx={ctx} year={year} prior={prior} officers={data.officers} busy={busy} run={run} tick={tick} />
  );

  return (
    <div className="space-y-4">
      <Link to="/ledger" className="inline-block text-sm text-slate-600 underline">← 장부</Link>
      <h2 className="text-xl font-semibold text-slate-900">연도 마감 · {year.year}년도</h2>
      {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
      {!data && !loadError && <p className="text-slate-500">불러오는 중…</p>}
      {data && actors && (
        <>
          {year.status === "pending" && (
            <p className={card}>이 연도는 아직 열리지 않았습니다(인계 대기). 앞 연도의 마감과 개시가 끝나면 사용할 수 있습니다.</p>
          )}
          {year.status !== "closed" && takeover}
          {year.status === "open" && !closing && (
            <OpenPanel ctx={ctx} data={data} canRequest={actors.canRequest} asOfficer={asOfficer} busy={busy} run={run} refresh={() => setTick((t) => t + 1)} />
          )}
          {year.status === "open" && closing?.status === "requested" && (
            <RequestedPanel closing={closing} names={data.list.names} actors={actors} busy={busy} run={run} />
          )}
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
    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      <div><dt className="inline text-slate-500">이월할 잔액 </dt><dd className="inline font-medium">{formatWon(closing.closing_balance_krw)}</dd></div>
      <div><dt className="inline text-slate-500">요청 </dt><dd className="inline">{name(names, closing.requested_by)} · {kstText(closing.requested_at)}</dd></div>
      <div><dt className="inline text-slate-500">증빙 없는 지출 </dt><dd className="inline">{closing.missing_evidence_count}건</dd></div>
      <div><dt className="inline text-slate-500">중복 의심 </dt><dd className="inline">{closing.duplicate_suspect_count}건</dd></div>
      <div><dt className="inline text-slate-500">연결되지 않은 은행 행 </dt><dd className="inline">{closing.unlinked_bank_row_count}건</dd></div>
      <div>
        <dt className="inline text-slate-500">은행 잔액 </dt>
        <dd className="inline">
          {closing.bank_ending_balance_krw == null || closing.balance_diff_krw == null
            ? "은행 원장 없음"
            : `${formatWon(closing.bank_ending_balance_krw)} (장부와 차액 ${closing.balance_diff_krw.toLocaleString("ko-KR")}원)`}
        </dd>
      </div>
      {closing.reported_bank_balance_krw != null && (
        <div><dt className="inline text-slate-500">입력한 통장 잔액 </dt><dd className="inline">{formatWon(closing.reported_bank_balance_krw)}</dd></div>
      )}
      {closing.closing_note && (
        <div className="sm:col-span-2"><dt className="inline text-slate-500">마감 메모 </dt><dd className="inline whitespace-pre-wrap">{closing.closing_note}</dd></div>
      )}
    </dl>
  );
}

/** One read that fails and retries on its own, apart from the rest of the page. `tick` reads it again in place. */
function usePart<T>(key: string, load: () => Promise<T>, tick: number) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null } | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let stale = false;
    load().then(
      (data) => !stale && setState({ key, data, error: null }),
      (e) => !stale && setState({ key, data: null, error: e instanceof Error ? e.message : "불러오지 못했습니다." }),
    );
    return () => {
      stale = true;
    };
    // `key` says what `load` reads
  }, [key, tick, again]);
  const now = state?.key === key ? state : null;
  return { data: now?.data ?? null, error: now?.error ?? null, retry: () => setAgain((n) => n + 1) };
}

function PartError({ message, retry }: { message: string; retry(): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p role="alert" className="text-red-700">{message}</p>
      <button type="button" className={secondary} onClick={retry}>다시 시도</button>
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
  const { data, error, retry } = usePart(`closings:${prior.id}`, () => listClosings(prior.id), tick);
  const closing = data ? activeClosing(data.closings) : null;
  if (!error && closing?.status !== "closed") return null;
  return (
    <section className={card} aria-label="직전 연도 인수 확인">
      <h3 className="font-medium text-slate-900">직전 연도({prior.year}년도) 인수 확인</h3>
      {error && <PartError message={error} retry={retry} />}
      {data && closing && (
        <>
          <Facts closing={closing} names={data.names} />
          <HandoverPdf closing={closing} label={`${prior.year}년도 마감 확인서 PDF`} />
          <HandoverStatus ctx={ctx} year={year} prior={prior} closing={closing} officers={officers} busy={busy} run={run} tick={tick} />
        </>
      )}
    </section>
  );
}

function HandoverStatus({
  ctx, year, prior, closing, officers, busy, run, tick,
}: {
  ctx: OrgContextValue; year: FiscalYear; prior: FiscalYear; closing: FiscalYearClosing; officers: Officer[]; busy: boolean; run: Run; tick: number;
}) {
  const { data, error, retry } = usePart(`acks:${closing.id}`, () => listHandoverAcknowledgements(closing.id), tick);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false); // confirmed just now: no form while the list is read again, nor if that read fails
  if (error) return <PartError message={error} retry={retry} />;
  if (!data) return <p className="text-sm text-slate-500">인계 확인 현황을 불러오는 중…</p>;
  const { rows, confirmed, total } = handoverProgress(officers, data.acks);
  const length = handoverNoteLength(note);
  return (
    <div className="space-y-3 border-t border-slate-200 pt-3">
      <p className="text-sm font-medium text-slate-900">{year.year}년도 임원 {confirmed}/{total}명 확인 완료</p>
      <ul className="space-y-1.5 text-sm">
        {rows.map((r) => (
          <li key={r.userId}>
            {r.fullName ?? name(data.names, r.userId)}
            {r.roles.length > 0 && <span className="text-slate-500"> ({r.roles.join(" · ")})</span>}
            {!r.active && <span className="text-slate-500"> · 물러난 임원</span>}
            {" · "}
            {r.ack ? <span className="text-green-800">확인 {kstText(r.ack.acknowledged_at)}</span> : <span className="text-amber-700">미확인</span>}
            {r.ack?.note && <p className="whitespace-pre-wrap break-words text-slate-600">{r.ack.note}</p>}
          </li>
        ))}
      </ul>
      {!done && canAcknowledgeHandover(year.status, officers, data.acks, ctx.userId) && (
        <form
          className="space-y-2 border-t border-slate-200 pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const ask = `${prior.year}년도 인계를 확인할까요? 이월 잔액은 ${formatWon(closing.closing_balance_krw)}입니다. 한 번만 할 수 있고 되돌릴 수 없습니다.`;
            if (length > HANDOVER_NOTE_MAX || !window.confirm(ask)) return;
            const id = await run(() => acknowledgeHandover(closing.id, note.trim()), () => `${prior.year}년도 인계를 확인했습니다.`);
            if (id !== undefined) setDone(true);
          }}
        >
          <label className="block text-sm">
            <span className="text-slate-700">인계 메모 · 선택</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
              aria-label="인계 메모"
            />
            <span className={`text-xs ${length > HANDOVER_NOTE_MAX ? "text-red-700" : "text-slate-500"}`}>{length}/{HANDOVER_NOTE_MAX}자</span>
          </label>
          <p className="text-sm text-amber-800">
            인계 메모는 지워지지 않고 이후 연도 임원도 읽습니다. 인계 확인은 한 번만 할 수 있으며 되돌릴 수 없습니다.
          </p>
          <button type="submit" className={primary} disabled={busy || length > HANDOVER_NOTE_MAX}>인계 확인</button>
        </form>
      )}
    </div>
  );
}

/** Seen from the closed year: who confirmed. Its officers cannot read the next year's seats, so no roles and no total. */
function ConfirmedBy({ closingId, tick }: { closingId: number; tick: number }) {
  const { data, error, retry } = usePart(`acks:${closingId}`, () => listHandoverAcknowledgements(closingId), tick);
  return (
    <section className={card} aria-label="차기 임원 인수 확인">
      <h3 className="font-medium text-slate-900">차기 임원 인수 확인{data && ` · 총 ${data.acks.length}명 확인`}</h3>
      {error && <PartError message={error} retry={retry} />}
      {!data && !error && <p className="text-sm text-slate-500">인계 확인 현황을 불러오는 중…</p>}
      {data?.acks.length === 0 && <p className="text-sm text-slate-600">아직 인계를 확인한 차기 임원이 없습니다. 확인이 없어도 다음 연도를 열 수 있습니다.</p>}
      {data && data.acks.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {data.acks.map((a) => (
            <li key={a.id}>
              {name(data.names, a.user_id)} · {kstText(a.acknowledged_at)}
              {a.note && <p className="whitespace-pre-wrap break-words text-slate-600">{a.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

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
  const rows = useMemo(() => (readiness ? checkRows(readiness) : []), [readiness]);
  if (!asOfficer) return <p className={card}>연도 마감 점검은 그 연도의 임원만 볼 수 있습니다.</p>;
  if (!readiness) return <p className="text-slate-500">점검 결과를 불러오지 못했습니다.</p>;
  const problems = requestProblems(readiness, note, reported.error);
  return (
    <>
      <section className={card} aria-label="마감 사전 점검">
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-slate-900">1단계 · 사전 점검</h3>
          <button type="button" className={secondary} onClick={refresh} disabled={busy}>다시 점검</button>
        </div>
        <ul className="space-y-1.5 text-sm">
          {rows.map((r, i) => (
            <li key={i} className="flex items-start gap-2">
              {r.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-700" aria-label="통과" />
              ) : (
                <TriangleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${r.kind === "hard" ? "text-red-700" : "text-amber-600"}`} aria-label={r.kind === "hard" ? "막힘" : "경고"} />
              )}
              <span>
                <span className="text-slate-500">{r.code} · {r.kind === "hard" ? "필수" : "경고"} · </span>
                {r.label}: <span className={r.ok ? "" : r.kind === "hard" ? "text-red-700" : "text-amber-700"}>{r.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        {readiness.blocked && <p className="text-sm text-red-700">필수 항목이 남아 있어 마감을 요청할 수 없습니다. 처리한 뒤 다시 점검해 주세요.</p>}
      </section>

      <section className={card} aria-label="마감 요청">
        <h3 className="font-medium text-slate-900">2단계 · 마감 요청</h3>
        {!canRequest ? (
          <p className="text-sm text-slate-600">
            마감 요청은 총무만 할 수 있습니다{treasurer ? ` (현재 총무: ${treasurer.fullName ?? "이름 없음"})` : " (이 연도에는 총무가 없습니다)"}.
          </p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (problems.length > 0 || !ctx.year) return;
              if (!window.confirm("마감을 요청하면 철회하거나 확정할 때까지 이 연도의 모든 기록·수정이 잠깁니다. 요청할까요?")) return;
              void run(
                () => requestFiscalYearClose(ctx.year!.id, note.trim(), reported.value),
                () => "마감을 요청했습니다. 학회장의 확정을 기다립니다.",
              );
            }}
          >
            <label className="block text-sm">
              <span className="text-slate-700">통장 잔액 (선택, 원)</span>
              <input
                value={reportedText}
                onChange={(e) => setReportedText(e.target.value)}
                inputMode="numeric"
                className="mt-1 block w-48 rounded border border-slate-300 px-2 py-1.5"
                aria-label="통장 잔액"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-700">
                마감 메모(소명){readiness.note_required ? " · 필수" : " · 선택"}
              </span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
                aria-label="마감 메모"
              />
              <span className={`text-xs ${note.trim().length > NOTE_MAX ? "text-red-700" : "text-slate-500"}`}>{note.trim().length}/{NOTE_MAX}자</span>
            </label>
            {problems.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-sm text-red-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            )}
            <button type="submit" className={primary} disabled={busy || problems.length > 0}>마감 요청</button>
          </form>
        )}
      </section>
    </>
  );
}

/** A request in flight: the snapshot, the freeze, the withdrawal and the approval (step 3). */
function RequestedPanel({
  closing, names, actors, busy, run,
}: {
  closing: FiscalYearClosing; names: Map<string, string>; actors: ReturnType<typeof closingActors>; busy: boolean; run: Run;
}) {
  const [phrase, setPhrase] = useState("");
  return (
    <section className={card} aria-label="마감 요청 현황">
      <h3 className="flex items-center gap-2 font-medium text-slate-900">
        <Lock className="h-4 w-4" aria-hidden /> 마감 요청 중
      </h3>
      <p className="text-sm text-amber-800">
        요청이 진행되는 동안 이 연도의 거래·증빙·변경 요청·명단·은행 내역 등 모든 기록과 수정이 잠겨 있습니다. 철회하면 바로 풀립니다.
      </p>
      <Facts closing={closing} names={names} />
      <HandoverPdf closing={closing} />
      {actors.canApprove ? (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <p className="text-sm text-slate-700">
            확정하면 이 연도는 <strong>영구히 잠기며 되돌릴 수 없습니다.</strong> 계속하려면 아래에 “{CONFIRM_PHRASE}”를 입력하세요.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              className="w-48 rounded border border-slate-300 px-2 py-1.5 text-sm"
              aria-label="확정 확인 문구"
              placeholder={CONFIRM_PHRASE}
            />
            <button
              type="button"
              className={primary}
              disabled={busy || !phraseOk(phrase)}
              onClick={() => void run(() => approveFiscalYearClose(closing.id), () => "연도 마감을 확정했습니다.")}
            >
              마감 확정
            </button>
          </div>
        </div>
      ) : actors.isRequester ? (
        <p className="text-sm text-slate-600">요청한 사람은 직접 확정할 수 없습니다. 학회장(없으면 부학회장)의 확정을 기다립니다.</p>
      ) : (
        <p className="text-sm text-slate-600">학회장(없으면 부학회장)의 확정을 기다리고 있습니다.</p>
      )}
      {actors.canCancel && (
        <div className="border-t border-slate-200 pt-3">
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => void run(() => cancelFiscalYearClose(closing.id), () => "마감 요청을 철회했습니다. 기록 잠금이 풀렸습니다.")}
          >
            마감 요청 철회
          </button>
        </div>
      )}
    </section>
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
    <p className="text-sm text-slate-700">
      차기 임원은 <Link to="/settings#officers" className="underline">설정 › 임원·역할</Link>에서 초대합니다.
    </p>
  );
  if (!closing || closing.status !== "closed") {
    return (
      <section className={card}>
        <p className="text-sm text-slate-700">
          이 연도는 앱의 마감 절차 없이 닫혀 있습니다(마감 이력 없음). 다음 연도는 운영자가 준비해야 합니다.
        </p>
      </section>
    );
  }
  return (
    <>
      <section className={card} aria-label="마감 확정">
        <h3 className="flex items-center gap-2 font-medium text-slate-900">
          <Lock className="h-4 w-4" aria-hidden /> 마감 확정
        </h3>
        <p className="text-sm text-slate-700">
          {name(names, closing.approved_by)}이(가) {closing.approved_at ? kstText(closing.approved_at) : ""}에 확정했습니다. 이 연도는 다시 열 수 없습니다.
        </p>
        <Facts closing={closing} names={names} />
        <HandoverPdf closing={closing} />
      </section>
      <ConfirmedBy closingId={closing.id} tick={tick} />
      <section className={card} aria-label="다음 연도">
        <h3 className="font-medium text-slate-900">3단계 · 다음 연도</h3>
        {carryoverTx != null ? (
          <p className="text-sm text-green-800">
            다음 연도를 열었습니다. 이월 거래(#{carryoverTx}) {formatWon(closing.closing_balance_krw)}이 자동으로 기록되었습니다. 초대를 수락했거나 운영자가 등록한
            차기 임원이 새 연도에서 작업할 수 있습니다.
          </p>
        ) : next && next.status !== "pending" ? (
          // prepare_next_fiscal_year builds on the LATEST year: from an older closed year it would open the wrong one
          <p className="text-sm text-slate-700">
            다음 연도({next.year}년도)는 이미 {next.status === "closed" ? "마감되었습니다" : "열려 있습니다"}.
          </p>
        ) : !isApproveSeat ? (
          <p className="text-sm text-slate-600">다음 연도는 학회장(없으면 부학회장)이 준비하고 엽니다.</p>
        ) : nextId == null ? (
          <div className="space-y-2">
            {inviteGuide}
            <p className="text-sm text-slate-700">다음 연도를 ‘인계 대기’ 상태로 준비합니다. 이미 준비되어 있으면 그대로 사용합니다.</p>
            <button
              type="button"
              className={primary}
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
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {inviteGuide}
            {uninvitedId === nextId && (
              <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">
                아직 다음 연도 임원을 초대하지 않았습니다. 초대를 한 건도 만들지 않고 열면 그 뒤에는 화면에서 초대할 수 없어 운영자가 임원을 직접 등록해야 합니다.
                운영자가 차기 임원을 이미 등록했다면 그대로 열어도 됩니다.
              </p>
            )}
            <p className="text-sm text-slate-700">
              다음 연도를 열면 마감 잔액 <strong>{formatWon(closing.closing_balance_krw)}</strong>이 첫 거래(이월)로 자동 기록됩니다. 계속하려면 “{CONFIRM_PHRASE}”를 입력하세요.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                className="w-48 rounded border border-slate-300 px-2 py-1.5 text-sm"
                aria-label="개시 확인 문구"
                placeholder={CONFIRM_PHRASE}
              />
              <button
                type="button"
                className={primary}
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
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function History({ closings, names }: { closings: FiscalYearClosing[]; names: Map<string, string> }) {
  if (closings.length === 0) return <p className="text-sm text-slate-500">마감 요청 이력이 없습니다.</p>;
  return (
    <section aria-label="마감 이력" className="space-y-2">
      <h3 className="font-medium text-slate-900">마감 이력</h3>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left">
              {["요청", "상태", "요청자", "처리", "이월 잔액", "메모"].map((h) => (
                <th key={h} className="whitespace-nowrap border border-slate-200 px-2 py-1 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {closings.map((c) => (
              <tr key={c.id}>
                <td className="whitespace-nowrap border border-slate-200 px-2 py-1">{kstText(c.requested_at)}</td>
                <td className="whitespace-nowrap border border-slate-200 px-2 py-1">{CLOSING_LABELS[c.status]}</td>
                <td className="whitespace-nowrap border border-slate-200 px-2 py-1">{name(names, c.requested_by)}</td>
                <td className="border border-slate-200 px-2 py-1">
                  {c.status === "closed" && `${name(names, c.approved_by)} · ${c.approved_at ? kstText(c.approved_at) : ""}`}
                  {c.status === "cancelled" && `${name(names, c.cancelled_by)} · ${c.cancelled_at ? kstText(c.cancelled_at) : ""}`}
                </td>
                <td className="whitespace-nowrap border border-slate-200 px-2 py-1">{formatWon(c.closing_balance_krw)}</td>
                <td className="border border-slate-200 px-2 py-1">{c.closing_note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
