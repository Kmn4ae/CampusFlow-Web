import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { REQUESTED, btn, input, primary } from "../components/FeeTabs";
import { useEventData, type EventsLoaded } from "../hooks/useEventData";
import { useRosterData } from "../hooks/useRosterData";
import { addEventParticipants, removeEventParticipant } from "../lib/db/events";
import { requestChange } from "../lib/db/ledger";
import {
  EVENT_PAY_STATE_LABELS,
  MAX_PARTICIPANT_NAME,
  eventPaid,
  eventSummary,
  parseFeeAmount,
  participantViews,
} from "../lib/eventFees";
import { STUDENT_STATUS_LABELS, cohortLabel } from "../lib/fees";
import { EVENT_FEE_KIND_LABELS, PARTICIPANT_KIND_LABELS, formatWon } from "../lib/ledgerFormat";
import type { EventFeeKind, ParticipantInput, ParticipantKind, Student } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const FEE_KINDS = Object.keys(EVENT_FEE_KIND_LABELS) as EventFeeKind[];
const HINTS: Record<EventFeeKind, string> = {
  student_paid: "학생회비를 기준 금액 이상 낸 학생",
  student_unpaid: "일부만 냈거나 안 낸 학생, 회비 기준이 없는 학번의 학생",
  faculty: "",
  external: "",
};

/** One staged participant before 등록: a roster student or a name. */
interface Staged {
  key: string;
  label: string;
  input: ParticipantInput;
}

/** 행사 참가비 (/ledger/events): the fee standards of each event (a change request), who takes part and who has paid.
 * Standards are shown to every officer; participants and payments only to those who can read the roster. */
export default function EventsPage({ ctx }: { ctx: OrgContextValue }) {
  const yearId = ctx.year?.id;
  const roster = ctx.canReadRoster;
  const writable = !ctx.readOnlyReason && yearId != null;
  const ev = useEventData(ctx);
  const rd = useRosterData(ctx);
  const [eventId, setEventId] = useState<number | null>(null);

  // Events belong to one year: a selection kept across years would point at another year's event
  useEffect(() => setEventId(null), [yearId]);
  const events = ev.data?.events ?? [];
  const selected = events.find((e) => e.id === eventId) ?? events.find((e) => !e.hidden) ?? events[0] ?? null;

  if (!ctx.organization || !ctx.year) return <p className="text-slate-500">선택된 학과·회계연도가 없습니다.</p>;

  // Writes keep the controls locked until what they changed has been read again
  const locked = rd.busy || rd.loading || ev.loading || ev.error != null || (roster && rd.error != null);
  /** One write: notify, then re-read both data sets. false = it failed and the message is shown. */
  const act = (fn: () => Promise<string>) =>
    rd.act(async () => {
      const message = await fn();
      ev.reload();
      return message;
    });

  return (
    <div className="space-y-4">
      <Link to="/ledger" className="inline-block text-sm text-slate-600 underline">← 장부</Link>
      <h2 className="text-xl font-semibold text-slate-900">행사 참가비</h2>
      {rd.actionError && <p role="alert" className="text-sm text-red-600">{rd.actionError}</p>}
      {ev.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
          <span>{ev.error}</span>
          <button type="button" className={btn} disabled={ev.loading} onClick={ev.reload}>다시 불러오기</button>
        </div>
      )}
      {roster && rd.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
          <span>{rd.error}</span>
          <button type="button" className={btn} disabled={rd.loading} onClick={rd.reload}>명단 다시 불러오기</button>
        </div>
      )}
      {!ev.data && !ev.error && <p className="text-slate-500">불러오는 중…</p>}
      {ev.data && events.length === 0 && (
        <p className="text-sm text-slate-500">
          이 연도에 행사가 없습니다. <Link to="/settings" className="underline">설정</Link>의 항목·행사에서 행사를 추가해 주세요.
        </p>
      )}
      {ev.data && selected && (
        <>
          <label className="block text-sm">
            행사
            <select
              className={`${input} ml-2`}
              value={selected.id}
              disabled={locked}
              onChange={(e) => setEventId(Number(e.target.value))}
            >
              {events.map((e) => (
                <option key={e.id} value={e.id}>{e.name}{e.hidden ? " (숨김)" : ""}</option>
              ))}
            </select>
          </label>
          <FeeStandards
            data={ev.data}
            eventId={selected.id}
            canRequest={writable && !selected.hidden}
            busy={locked}
            request={(fn) => rd.act(fn, false)}
            yearId={yearId!}
          />
          {roster ? (
            rd.data && (
              <Participants
                data={ev.data}
                eventId={selected.id}
                students={rd.data.students}
                fees={rd.fees}
                canEdit={writable && !selected.hidden}
                busy={locked}
                act={act}
              />
            )
          ) : (
            <p className="text-sm text-slate-500">참가자와 납부 현황은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>
          )}
        </>
      )}
    </div>
  );
}

function FeeStandards(props: {
  data: EventsLoaded;
  eventId: number;
  canRequest: boolean;
  busy: boolean;
  /** A change request alone changes nothing this page shows: no re-read of the roster and events. */
  request(fn: () => Promise<string>): Promise<boolean>;
  yearId: number;
}) {
  const { data, eventId, busy } = props;
  const [drafts, setDrafts] = useState<Partial<Record<EventFeeKind, string>>>({});
  useEffect(() => setDrafts({}), [eventId]);
  const amountOf = (kind: EventFeeKind) => data.fees.find((f) => f.event_id === eventId && f.participant_kind === kind)?.amount ?? null;

  return (
    <section className="space-y-2">
      <h3 className="font-medium text-slate-900">참가비 기준</h3>
      <table className="w-full max-w-2xl text-left text-sm" aria-label="참가비 기준">
        <thead className="text-slate-500">
          <tr>
            <th className="py-1">대상</th>
            <th className="py-1">현재 기준</th>
            {props.canRequest && <th className="py-1">변경 요청</th>}
          </tr>
        </thead>
        <tbody>
          {FEE_KINDS.map((kind) => {
            const current = amountOf(kind);
            const text = drafts[kind] ?? "";
            const parsed = parseFeeAmount(text);
            const label = EVENT_FEE_KIND_LABELS[kind];
            return (
              <tr key={kind} className="border-t border-slate-100 align-top">
                <td className="py-1">
                  {label}
                  {HINTS[kind] && <span className="block text-xs text-slate-500">{HINTS[kind]}</span>}
                </td>
                <td className="py-1">{current == null ? "기준 없음" : current === 0 ? "면제(0원)" : formatWon(current)}</td>
                {props.canRequest && (
                  <td className="py-1">
                    <input
                      aria-label={`${label} 새 금액`}
                      inputMode="numeric"
                      className={`${input} mr-2 w-28`}
                      value={text}
                      disabled={busy}
                      onChange={(e) => setDrafts({ ...drafts, [kind]: e.target.value })}
                    />
                    <button
                      type="button"
                      className={btn}
                      disabled={busy || text.trim() === "" || parsed.value == null}
                      onClick={async () => {
                        if (await props.request(async () => {
                          await requestChange(props.yearId, "event_fee", { event_id: eventId, kind, amount: parsed.value });
                          return REQUESTED;
                        })) setDrafts({ ...drafts, [kind]: "" });
                      }}
                    >
                      변경 요청
                    </button>
                    {text.trim() !== "" && parsed.error && <span role="alert" className="ml-2 text-xs text-red-600">{parsed.error}</span>}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-slate-500">0원은 면제입니다. 변경은 승인 요청을 거쳐 반영됩니다.</p>
    </section>
  );
}

function Participants(props: {
  data: EventsLoaded;
  eventId: number;
  students: Student[];
  fees: ReturnType<typeof useRosterData>["fees"];
  canEdit: boolean;
  busy: boolean;
  act(fn: () => Promise<string>): Promise<boolean>;
}) {
  const { data, eventId, busy } = props;
  const [staged, setStaged] = useState<Staged[]>([]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Exclude<ParticipantKind, "student">>("faculty");
  const [name, setName] = useState("");
  useEffect(() => {
    setStaged([]);
    setQuery("");
    setName("");
  }, [eventId]);

  const byId = useMemo(() => new Map(props.students.map((s) => [s.id, s])), [props.students]);
  const mine = data.participants.filter((p) => p.event_id === eventId);
  const views = useMemo(
    () => participantViews(mine, byId, props.fees, data.fees, eventPaid(data.payments, data.approvedIds)),
    // mine is derived from data and eventId
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, eventId, byId, props.fees],
  );
  const summary = eventSummary(views);
  const taken = new Set([...mine.map((p) => p.student_id), ...staged.map((s) => (s.input.kind === "student" ? s.input.student_id : null))]);
  const q = query.trim();
  const matches = q === "" ? [] : props.students.filter((s) => !taken.has(s.id) && (s.student_no.startsWith(q) || s.name.includes(q))).slice(0, 10);
  const trimmed = name.trim();
  const nameError = trimmed !== "" && [...trimmed].length > MAX_PARTICIPANT_NAME ? `이름은 ${MAX_PARTICIPANT_NAME}자까지입니다.` : null;

  async function register() {
    const rows = staged.map((s) => s.input);
    const ok = await props.act(async () => {
      const added = await addEventParticipants(eventId, rows);
      const skipped = rows.length - added;
      return skipped > 0 ? `참가자 ${added}명을 등록했습니다. ${skipped}명은 이미 등록되어 건너뛰었습니다.` : `참가자 ${added}명을 등록했습니다.`;
    });
    if (ok) setStaged([]);
  }

  async function remove(id: number, label: string) {
    if (!window.confirm(`${label}을(를) 참가자에서 뺄까요?`)) return;
    await props.act(async () => {
      await removeEventParticipant(id);
      return "참가자를 뺐습니다.";
    });
  }

  return (
    <section className="space-y-3">
      <h3 className="font-medium text-slate-900">참가자 {summary.count}명</h3>
      {props.canEdit && (
        <div className="max-w-2xl space-y-2 rounded border border-slate-200 p-3 text-sm">
          <p className="font-medium">참가자 등록</p>
          <label className="block">
            학생 검색 (학번·이름)
            <input className={`${input} w-full`} value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {matches.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded border border-slate-200" aria-label="학생 검색 결과">
              {matches.map((s) => (
                <li key={s.id} className="flex items-center gap-2 px-2 py-1">
                  <span className="flex-1">
                    {s.student_no} {s.name}
                    <span className="ml-1 text-xs text-slate-500">{cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}</span>
                  </span>
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setStaged([...staged, { key: `s${s.id}`, label: `${s.student_no} ${s.name}`, input: { kind: "student", student_id: s.id } }]);
                      setQuery("");
                    }}
                  >
                    추가
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label>
              교수·외부
              <select aria-label="구분" className={`${input} ml-2`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="faculty">{PARTICIPANT_KIND_LABELS.faculty}</option>
                <option value="external">{PARTICIPANT_KIND_LABELS.external}</option>
              </select>
            </label>
            <label>
              이름
              <input className={`${input} ml-2 w-40`} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
            </label>
            <button
              type="button"
              className={btn}
              disabled={busy || trimmed === "" || nameError != null}
              onClick={() => {
                setStaged([...staged, { key: `n${staged.length}${kind}${trimmed}`, label: `${trimmed} (${PARTICIPANT_KIND_LABELS[kind]})`, input: { kind, name: trimmed } }]);
                setName("");
              }}
            >
              이름으로 추가
            </button>
            {nameError && <span role="alert" className="text-xs text-red-600">{nameError}</span>}
          </div>
          {staged.length > 0 && (
            <div className="space-y-1">
              <ul aria-label="등록할 참가자" className="space-y-0.5">
                {staged.map((s) => (
                  <li key={s.key} className="flex gap-2">
                    <span className="flex-1">{s.label}</span>
                    <button type="button" className="text-xs text-slate-600 underline" onClick={() => setStaged(staged.filter((x) => x !== s))}>빼기</button>
                  </li>
                ))}
              </ul>
              <button type="button" className={primary} disabled={busy} onClick={() => void register()}>
                {staged.length}명 등록
              </button>
              <p className="text-xs text-slate-500">같은 행사에 이미 등록된 학생, 같은 구분·이름의 교수·외부는 한 번만 등록되어 건너뜁니다.</p>
            </div>
          )}
        </div>
      )}
      {views.length === 0 ? (
        <p className="text-sm text-slate-500">등록된 참가자가 없습니다.</p>
      ) : (
        <>
          <p className="text-sm text-slate-700">
            받을 금액 {formatWon(summary.due)} · 낸 금액 {formatWon(summary.paid)} · 미납액 {formatWon(summary.outstanding)} · 미납·부분 납부{" "}
            {summary.unpaidCount}명
          </p>
          <table className="w-full text-left text-sm" aria-label="참가자 목록">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1">참가자</th>
                <th className="py-1">적용 참가비</th>
                <th className="py-1 text-right">받을 금액</th>
                <th className="py-1 text-right">낸 금액</th>
                <th className="py-1">상태</th>
                {props.canEdit && <th className="py-1" />}
              </tr>
            </thead>
            <tbody>
              {views.map((v) => (
                <tr key={v.participant.id} className="border-t border-slate-100">
                  <td className="py-1">
                    {v.label}
                    <span className="ml-1 text-xs text-slate-500">{PARTICIPANT_KIND_LABELS[v.participant.kind]}</span>
                  </td>
                  <td className="py-1">
                    {EVENT_FEE_KIND_LABELS[v.feeKind]}
                    {v.noCohortFee && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">회비 기준 없음</span>}
                  </td>
                  <td className="py-1 text-right">{v.due == null ? "-" : formatWon(v.due)}</td>
                  <td className="py-1 text-right">{formatWon(v.paid)}</td>
                  <td className="py-1">{EVENT_PAY_STATE_LABELS[v.state]}</td>
                  {props.canEdit && (
                    <td className="py-1">
                      <button type="button" className={btn} disabled={busy} onClick={() => void remove(v.participant.id, v.label)}>
                        빼기
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
