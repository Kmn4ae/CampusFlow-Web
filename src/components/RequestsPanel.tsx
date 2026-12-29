import { useEffect, useMemo, useState } from "react";
import { notify } from "./Toast";
import Alert from "./ui/Alert";
import Badge, { type BadgeTone } from "./ui/Badge";
import Button from "./ui/Button";
import { confirmDialog } from "./ui/ConfirmDialog";
import EmptyState from "./ui/EmptyState";
import FormField from "./ui/FormField";
import Input from "./ui/Input";
import { Table, Td, Th } from "./ui/Table";
import {
  cancelRequest,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  listRequests,
  rejectRequest,
  requestActions,
  requestStudentNames,
  signRequest,
} from "../lib/db/ledger";
import { kstDate } from "../lib/bank";
import { BASIS_LABELS } from "../lib/fees";
import { REQUEST_ACTION_LABELS, REQUEST_STATUS_LABELS, describeRequest, formatWon, isBlankReason } from "../lib/ledgerFormat";
import type { ChangeRequest, ChangeRequestStatus, LegacyBasis, RequestAction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

interface Loaded {
  requests: ChangeRequest[];
  catNames: Map<number, string>;
  eventNames: Map<number, string>;
  names: Map<string, string>;
  actions: Map<number, RequestAction[]>;
}

const TONES: Record<ChangeRequestStatus, BadgeTone> = {
  confirming: "warning",
  approving: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};
const waiting = (r: ChangeRequest) => r.status === "confirming" || r.status === "approving";

function LegacyDetails({ payload, students }: { payload: Record<string, unknown>; students: Map<number, string> }) {
  const rows = Array.isArray(payload.rows)
    ? (payload.rows as { student_id?: unknown; amount?: unknown; basis?: unknown }[])
    : [];
  const note = typeof payload.note === "string" && payload.note.trim() ? payload.note.trim() : "";
  if (rows.length === 0 && !note) return null;
  return (
    <details className="mt-1 text-xs text-ink">
      <summary className="focus-ring cursor-pointer rounded text-ink-muted underline">명단 상세 보기 ({rows.length}명)</summary>
      {note && <p className="mt-1 text-ink-muted">메모: {note}</p>}
      <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto rounded-lg border border-surface-muted bg-surface p-2 tabular-nums">
        {rows.map((row, idx) => {
          const sid = Number(row.student_id);
          const who = students.get(sid) ?? `학생 #${sid}`;
          const basis = BASIS_LABELS[row.basis as LegacyBasis] ?? String(row.basis ?? "");
          return (
            <li key={`${sid}-${idx}`} className="flex flex-wrap justify-between gap-2">
              <span>{who}</span>
              <span className="text-ink-muted">
                {formatWon(Number(row.amount ?? 0))} · {basis}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function RequestRow(props: {
  r: ChangeRequest;
  text: string;
  author: string;
  actions: RequestAction[];
  busy: boolean;
  canReadRoster: boolean;
  students: Map<number, string>;
  run(a: RequestAction, reason: string): void;
}) {
  const { r, actions } = props;
  const [reason, setReason] = useState("");
  return (
    <tr>
      <Td numeric>{kstDate(r.created_at)}</Td>
      <Td className="min-w-48">
        {props.text}
        {props.canReadRoster && r.kind === "legacy_payments" && (
          <LegacyDetails payload={r.payload} students={props.students} />
        )}
        {/* Under the text, not in a last column: a phone shows only the first columns */}
        {actions.length > 0 && (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            {actions.includes("reject") && (
              <FormField label="반려 사유" className="w-52 max-w-full">
                <Input placeholder="반려할 때만 적습니다" value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormField>
            )}
            {actions.map((a) => (
              <Button
                key={a}
                variant={a === "reject" ? "danger" : "secondary"}
                disabled={props.busy || (a === "reject" && isBlankReason(reason))}
                onClick={() => props.run(a, reason)}
              >
                {REQUEST_ACTION_LABELS[a]}
              </Button>
            ))}
          </div>
        )}
      </Td>
      <Td>
        <Badge tone={TONES[r.status]}>{REQUEST_STATUS_LABELS[r.status]}</Badge>
        {r.rejected_reason && <span className="mt-1 block min-w-32 text-xs text-danger">반려 사유: {r.rejected_reason}</span>}
      </Td>
      <Td className="whitespace-nowrap">{props.author}</Td>
    </tr>
  );
}

/** The year's change requests: the ones waiting by default, every request with 전체 이력. Sign-offs happen here;
 * an approved request may have changed the organization or year, so the context is reloaded then. */
export default function RequestsPanel({ ctx }: { ctx: OrgContextValue }) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const roster = ctx.canReadRoster;
  const writable = !ctx.readOnlyReason && yearId != null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [all, setAll] = useState(false);
  const [loading, setLoading] = useState(false); // a (re)load is under way: the rows on screen may already be handled
  const [students, setStudents] = useState<Map<number, string>>(new Map()); // "이름(학번)" for the student requests on screen

  useEffect(() => {
    if (orgId == null || yearId == null) return;
    let stale = false;
    setError(null);
    setLoading(true);
    Promise.all([listCategories(orgId), listEvents(yearId), listRequests(yearId)])
      .then(async ([categories, events, { requests: listed, names }]) => {
        // The DB shows these to roster readers only; whoever cannot read the roster is shown none, whatever arrives
        const requests = roster ? listed : listed.filter((r) => r.kind !== "student_entry_type");
        const pending = requests.filter(waiting);
        // One failed lookup leaves that request without buttons; the others still render
        const lists = await Promise.all(pending.map((r) => requestActions(r.id).catch(() => [] as RequestAction[])));
        return {
          requests,
          names,
          catNames: new Map(categories.map((c) => [c.id, c.name])),
          eventNames: new Map(events.map((e) => [e.id, e.name])),
          actions: new Map(pending.map((r, i) => [r.id, lists[i]])),
        };
      })
      .then(
        (d) => {
          if (stale) return;
          setData(d);
          setLoading(false);
        },
        () => {
          if (stale) return;
          setError("변경 요청을 불러오지 못했습니다.");
          setLoading(false);
        },
      );
    return () => {
      stale = true;
    };
  }, [orgId, yearId, tick, roster]);

  // Org or year changed: drop the previous rows so their buttons cannot act on the new scope.
  useEffect(() => {
    setData(null);
    setStudents(new Map());
    setActionError(null);
  }, [orgId, yearId]);

  // Names for the requests on screen only: with nothing student-related waiting, the roster is not read at all
  // (the whole history is looked up when 전체 이력 is opened)
  useEffect(() => {
    if (!data || !roster) return;
    const visible = all ? data.requests : data.requests.filter(waiting);
    let stale = false;
    requestStudentNames(visible).then(
      (m) => !stale && setStudents(m),
      () => !stale && setStudents(new Map()), // the rows then read 학생 #id
    );
    return () => {
      stale = true;
    };
  }, [data, all, roster]);
  const texts = useMemo(
    () => new Map((data?.requests ?? []).map((r) => [r.id, describeRequest(r, data!.catNames, data!.eventNames, students)])),
    [data, students],
  );

  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setActionError(null);
    try {
      notify(await fn());
      setLoading(true); // locked in the same render that ends `busy`: no frame with live buttons before the re-read starts
      setTick((t) => t + 1);
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
    }
    setBusy(false);
  }

  async function run(r: ChangeRequest, a: RequestAction, reason: string) {
    const ok =
      a !== "cancel" ||
      (await confirmDialog({
        title: "변경 요청을 취소할까요?",
        message: texts.get(r.id) ?? "",
        confirmLabel: "요청 취소",
        cancelLabel: "닫기",
        tone: "danger",
      }));
    if (!ok) return;
    void act(async () => {
      const done = `${REQUEST_ACTION_LABELS[a]}했습니다.`;
      if (a === "reject") await rejectRequest(r, reason);
      else if (a === "cancel") await cancelRequest(r.id);
      else if ((await signRequest(r)) === "approved") {
        ctx.reload();
        return `${done} 변경이 반영되었습니다.`;
      }
      return done;
    });
  }

  if (error) {
    return (
      <Alert tone="danger" role="alert" action={<Button size="sm" onClick={() => setTick((t) => t + 1)}>다시 불러오기</Button>}>
        {error}
      </Alert>
    );
  }
  if (!data) return <p className="text-sm text-ink-muted">불러오는 중…</p>;

  const shown = all ? data.requests : data.requests.filter(waiting);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" aria-pressed={all} onClick={() => setAll((v) => !v)}>
          {all ? "대기 중만 보기" : "전체 이력 보기"}
        </Button>
        <span className="text-xs text-ink-muted">{all ? "완료·반려·취소된 요청 포함" : "대기 중인 요청"}</span>
      </div>
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      {shown.length === 0 ? (
        <EmptyState title={all ? "변경 요청이 없습니다." : "대기 중인 변경 요청이 없습니다."} />
      ) : (
        <Table aria-label="변경 요청 목록">
          <thead>
            <tr>
              <Th numeric className="w-px">날짜</Th>
              <Th>내용</Th>
              <Th>상태</Th>
              <Th>작성자</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <RequestRow
                key={r.id}
                r={r}
                text={texts.get(r.id) ?? ""}
                author={data.names.get(r.author_id) ?? "이름 미등록"}
                actions={writable ? (data.actions.get(r.id) ?? []) : []}
                busy={busy || loading}
                canReadRoster={roster}
                students={students}
                run={(a, reason) => void run(r, a, reason)}
              />
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
