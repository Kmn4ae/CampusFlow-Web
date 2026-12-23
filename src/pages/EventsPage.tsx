import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { REQUESTED } from "../components/FeeTabs";
import Alert from "../components/ui/Alert";
import Badge, { type BadgeTone } from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { confirmDialog } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Select from "../components/ui/Select";
import { Table, Td, Th } from "../components/ui/Table";
import { useEventData, type EventsLoaded } from "../hooks/useEventData";
import { useRosterData } from "../hooks/useRosterData";
import { addEventParticipants, removeEventParticipant } from "../lib/db/events";
import { requestChange } from "../lib/db/ledger";
import {
  EVENT_PAY_STATE_LABELS,
  type EventPayState,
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

const PAY_TONE: Record<EventPayState, BadgeTone> = { no_fee: "neutral", waived: "neutral", unpaid: "warning", partial: "warning", paid: "success", diff: "success" };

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

  if (!ctx.organization || !ctx.year) return <p className="text-sm text-ink-muted">선택된 학과·회계연도가 없습니다.</p>;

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
    <div className="space-y-6 break-words break-keep">
      <PageHeader title="행사 참가비" />
      {rd.actionError && <Alert tone="danger" role="alert">{rd.actionError}</Alert>}
      {ev.error && (
        <Alert tone="danger" role="alert" action={<Button size="sm" disabled={ev.loading} onClick={ev.reload}>다시 불러오기</Button>}>
          {ev.error}
        </Alert>
      )}
      {roster && rd.error && (
        <Alert tone="danger" role="alert" action={<Button size="sm" disabled={rd.loading} onClick={rd.reload}>명단 다시 불러오기</Button>}>
          {rd.error}
        </Alert>
      )}
      {!ev.data && !ev.error && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      {ev.data && events.length === 0 && (
        <EmptyState
          title="이 연도에 행사가 없습니다."
          description={
            <>
              <Link to="/settings" className="focus-ring rounded text-brand-strong underline">설정</Link>의 항목·행사에서 행사를 추가해 주세요.
            </>
          }
        />
      )}
      {ev.data && selected && (
        <>
          <FormField label="행사" className="max-w-xs">
            <Select value={selected.id} disabled={locked} onChange={(e) => setEventId(Number(e.target.value))}>
              {events.map((e) => (
                <option key={e.id} value={e.id}>{e.name}{e.hidden ? " (숨김)" : ""}</option>
              ))}
            </Select>
          </FormField>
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
            <p className="text-sm text-ink-muted">참가자와 납부 현황은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>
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
      <h3 className="text-base font-semibold text-ink">참가비 기준</h3>
      <Table aria-label="참가비 기준">
        <thead>
          <tr>
            <Th>대상</Th>
            <Th numeric>현재 기준</Th>
            {props.canRequest && <Th>변경 요청</Th>}
          </tr>
        </thead>
        <tbody>
          {FEE_KINDS.map((kind) => {
            const current = amountOf(kind);
            const text = drafts[kind] ?? "";
            const parsed = parseFeeAmount(text);
            const label = EVENT_FEE_KIND_LABELS[kind];
            return (
              <tr key={kind}>
                <Td className="min-w-40">
                  {label}
                  {HINTS[kind] && <span className="block text-xs text-ink-muted">{HINTS[kind]}</span>}
                </Td>
                <Td numeric>{current == null ? "기준 없음" : current === 0 ? "면제(0원)" : formatWon(current)}</Td>
                {props.canRequest && (
                  <Td>
                    <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
                      <div className="w-24 shrink-0 sm:w-28">
                        <Input
                          aria-label={`${label} 새 금액`}
                          inputMode="numeric"
                          value={text}
                          disabled={busy}
                          onChange={(e) => setDrafts({ ...drafts, [kind]: e.target.value })}
                        />
                      </div>
                      <Button
                        size="sm"
                        disabled={busy || text.trim() === "" || parsed.value == null}
                        onClick={async () => {
                          if (await props.request(async () => {
                            await requestChange(props.yearId, "event_fee", { event_id: eventId, kind, amount: parsed.value });
                            return REQUESTED;
                          })) setDrafts({ ...drafts, [kind]: "" });
                        }}
                      >
                        변경 요청
                      </Button>
                    </div>
                    {text.trim() !== "" && parsed.error && <span role="alert" className="mt-1 block text-xs text-danger">{parsed.error}</span>}
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="text-xs text-ink-muted">0원은 면제입니다. 변경은 승인 요청을 거쳐 반영됩니다.</p>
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
    if (!(await confirmDialog({ title: "참가자에서 뺄까요?", message: label, confirmLabel: "참가자 빼기", tone: "danger" }))) return;
    await props.act(async () => {
      await removeEventParticipant(id);
      return "참가자를 뺐습니다.";
    });
  }

  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-ink">참가자 {summary.count}명</h3>
      {props.canEdit && (
        <Card className="max-w-2xl space-y-3 text-sm">
          <p className="font-medium">참가자 등록</p>
          <FormField label="학생 검색 (학번·이름)">
            <Input value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)} />
          </FormField>
          {matches.length > 0 && (
            <ul className="divide-y divide-surface-muted rounded-lg border border-surface-muted" aria-label="학생 검색 결과">
              {matches.map((s) => (
                <li key={s.id} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="min-w-0 flex-1">
                    {s.student_no} {s.name}
                    <span className="ml-1 text-xs text-ink-muted">{cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}</span>
                  </span>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setStaged([...staged, { key: `s${s.id}`, label: `${s.student_no} ${s.name}`, input: { kind: "student", student_id: s.id } }]);
                      setQuery("");
                    }}
                  >
                    추가
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-start gap-2">
            <FormField label="교수·외부" className="w-28">
              <Select aria-label="구분" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="faculty">{PARTICIPANT_KIND_LABELS.faculty}</option>
                <option value="external">{PARTICIPANT_KIND_LABELS.external}</option>
              </Select>
            </FormField>
            <FormField label="이름" className="w-44" error={nameError}>
              <Input value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
            </FormField>
            {/* mt-[26px]: level with the inputs, below the field labels */}
            <Button
              className="sm:mt-[26px]"
              disabled={busy || trimmed === "" || nameError != null}
              onClick={() => {
                setStaged([...staged, { key: `n${staged.length}${kind}${trimmed}`, label: `${trimmed} (${PARTICIPANT_KIND_LABELS[kind]})`, input: { kind, name: trimmed } }]);
                setName("");
              }}
            >
              이름으로 추가
            </Button>
          </div>
          {staged.length > 0 && (
            <div className="space-y-2">
              <ul aria-label="등록할 참가자" className="space-y-0.5">
                {staged.map((s) => (
                  <li key={s.key} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">{s.label}</span>
                    <Button variant="ghost" size="sm" onClick={() => setStaged(staged.filter((x) => x !== s))}>빼기</Button>
                  </li>
                ))}
              </ul>
              <Button variant="primary" disabled={busy} onClick={() => void register()}>
                {staged.length}명 등록
              </Button>
              <p className="text-xs text-ink-muted">같은 행사에 이미 등록된 학생, 같은 구분·이름의 교수·외부는 한 번만 등록되어 건너뜁니다.</p>
            </div>
          )}
        </Card>
      )}
      {views.length === 0 ? (
        <EmptyState title="등록된 참가자가 없습니다." />
      ) : (
        <>
          <p className="text-sm tabular-nums text-ink-muted">
            받을 금액 {formatWon(summary.due)} · 낸 금액 {formatWon(summary.paid)} · 미납액 {formatWon(summary.outstanding)} · 미납·부분 납부{" "}
            {summary.unpaidCount}명
          </p>
          <Table aria-label="참가자 목록">
            <thead>
              <tr>
                <Th>참가자</Th>
                <Th>상태</Th>
                <Th>적용 참가비</Th>
                <Th numeric>받을 금액</Th>
                <Th numeric>낸 금액</Th>
                {props.canEdit && <Th aria-label="작업" />}
              </tr>
            </thead>
            <tbody>
              {views.map((v) => (
                <tr key={v.participant.id}>
                  <Td className="min-w-40">
                    {v.label}
                    <span className="ml-1 text-xs text-ink-muted">{PARTICIPANT_KIND_LABELS[v.participant.kind]}</span>
                  </Td>
                  <Td>
                    <Badge tone={PAY_TONE[v.state]}>{EVENT_PAY_STATE_LABELS[v.state]}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap">
                    {EVENT_FEE_KIND_LABELS[v.feeKind]}
                    {v.noCohortFee && <Badge tone="warning" className="ml-1">회비 기준 없음</Badge>}
                  </Td>
                  <Td numeric>{v.due == null ? "-" : formatWon(v.due)}</Td>
                  <Td numeric>{formatWon(v.paid)}</Td>
                  {props.canEdit && (
                    <Td>
                      <Button size="sm" disabled={busy} onClick={() => void remove(v.participant.id, v.label)}>빼기</Button>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </section>
  );
}
