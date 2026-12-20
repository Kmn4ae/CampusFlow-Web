import { useEffect, useMemo, useState } from "react";
import { PREVIEW_MAX, Problems, PreviewList, REQUESTED, btn, input, primary, type Act } from "../components/FeeTabs";
import TableInput, { type ColumnSpec } from "../components/TableInput";
import { useRosterData } from "../hooks/useRosterData";
import { importRoster, requestChange, updateStudent } from "../lib/db/ledger";
import {
  PAY_STATE_LABELS,
  cohortLabel,
  cohortOf,
  parseCohortInput,
  STUDENT_STATUS_LABELS,
  guessStatus,
  isMismatch,
  previewRoster,
  rosterAlerts,
  type PayState,
  type StudentFee,
} from "../lib/fees";
import { formatWon } from "../lib/ledgerFormat";
import { ENTRY_TYPE_LABELS } from "../lib/refund";
import type { EntryType, RosterRow, Student, StudentStatus } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const STATUSES = Object.keys(STUDENT_STATUS_LABELS) as StudentStatus[];
const ROWS_PER_PAGE = 100; // a department of thousands: the table draws 100 at a time

/** 학생 명단: the roster only. Money (fee standards, past payments, totals) is on the ledger's 회비 설정 page. */
export default function StudentsPage({ ctx }: { ctx: OrgContextValue }) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const { data, fees, error, loading, busy, actionError, act, reload } = useRosterData(ctx);
  const [importing, setImporting] = useState(false);
  const alerts = useMemo(() => (data ? rosterAlerts(data.students, fees) : null), [data, fees]);

  if (!ctx.organization) return <p className="text-slate-500">선택된 학과가 없습니다.</p>;
  if (!ctx.canReadRoster) return <p className="text-slate-500">학생 명단은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>;

  // Roster and requests are written in the open year only (the DB refuses the rest)
  const writable = !ctx.readOnlyReason && yearId != null;
  // Write controls stay locked from a write until the refreshed roster has arrived (or failed: then 다시 불러오기)
  const locked = busy || loading || error != null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-slate-900">학생 명단</h2>
        {writable && (
          <button
            type="button"
            className={primary}
            aria-expanded={importing}
            disabled={locked && !importing}
            onClick={() => setImporting((v) => !v)}
          >
            {importing ? "명단 올리기 닫기" : "+ 명단 올리기"}
          </button>
        )}
      </div>
      {alerts && (
        <p className="text-sm text-slate-700">
          전체 {alerts.total}명 · 미납 {alerts.unpaid}명 · 금액 불일치 {alerts.mismatch}명 · 상태 확인 필요 {alerts.unknown}명
        </p>
      )}
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
          <span>{error}</span>
          <button type="button" className={btn} disabled={loading} onClick={reload}>
            명단 다시 불러오기
          </button>
        </div>
      )}
      {!error && !data && <p className="text-slate-500">불러오는 중…</p>}
      {data && writable && importing && (
        <ImportTab students={data.students} orgId={orgId!} busy={locked} act={act} onDone={() => setImporting(false)} />
      )}
      {data && <RosterTab students={data.students} fees={fees} writable={writable} busy={locked} act={act} yearId={yearId} />}
    </div>
  );
}

// ---- 명단 ----

const PAY_STATES = Object.keys(PAY_STATE_LABELS) as PayState[];

function payStatusText(f: StudentFee | undefined, s: Student): string {
  if (!f) return "";
  const refunded = f.refunded > 0 ? ` · 환불 ${formatWon(f.refunded)}` : "";
  // A leaver who was refunded is short of the fee by design: only the refund is worth saying
  if (f.refunded > 0 && s.status !== "enrolled" && s.status !== "leave") return `환불 ${formatWon(f.refunded)} (순납부 ${formatWon(f.paid)})`;
  if (f.state === "partial" && f.due != null) return `${PAY_STATE_LABELS.partial} (−${formatWon(f.due - f.paid)})${refunded}`;
  if (f.state === "over" && f.due != null) return `${PAY_STATE_LABELS.over} (+${formatWon(f.paid - f.due)})${refunded}`;
  return `${PAY_STATE_LABELS[f.state]}${refunded}`;
}

function RosterTab(props: {
  students: Student[];
  fees: Map<number, StudentFee>;
  writable: boolean;
  busy: boolean;
  act: Act;
  yearId: number | undefined;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StudentStatus | "">("");
  const [cohortFilter, setCohortFilter] = useState("");
  const [payFilter, setPayFilter] = useState<PayState | "mismatch" | "">("");
  const [editing, setEditing] = useState<number | null>(null);
  const [limit, setLimit] = useState(ROWS_PER_PAGE);
  const cohorts = useMemo(() => [...new Set(props.students.map((s) => s.cohort))].sort((a, b) => a - b), [props.students]);
  const q = query.trim();
  const shown = useMemo(
    () =>
      props.students.filter((s) => {
        if (status !== "" && s.status !== status) return false;
        if (cohortFilter !== "" && String(s.cohort) !== cohortFilter) return false;
        if (payFilter !== "") {
          const f = props.fees.get(s.id);
          if (payFilter === "mismatch" ? !isMismatch(s, f) : f?.state !== payFilter) return false;
        }
        return q === "" || s.student_no.startsWith(q) || s.name.includes(q);
      }),
    [props.students, props.fees, status, cohortFilter, payFilter, q],
  );
  // A new search or filter starts from the first page again (a reload after an edit keeps the pages already opened)
  useEffect(() => setLimit(ROWS_PER_PAGE), [q, status, cohortFilter, payFilter]);
  const page = shown.slice(0, limit);
  if (props.students.length === 0) {
    return <p className="text-sm text-slate-500">아직 명단이 없습니다.{props.writable && " '+ 명단 올리기'로 올려 주세요."}</p>;
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-sm">
        <input aria-label="학번·이름 검색" placeholder="학번·이름 검색" className={input} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="입학년도 필터" className={input} value={cohortFilter} onChange={(e) => setCohortFilter(e.target.value)}>
          <option value="">모든 연도</option>
          {cohorts.map((c) => <option key={c} value={c}>{cohortLabel(c)}</option>)}
        </select>
        <select aria-label="학적 상태" className={input} value={status} onChange={(e) => setStatus(e.target.value as StudentStatus | "")}>
          <option value="">모든 상태</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
        </select>
        <select aria-label="납부 상태" className={input} value={payFilter} onChange={(e) => setPayFilter(e.target.value as PayState | "mismatch" | "")}>
          <option value="">모든 납부 상태</option>
          <option value="mismatch">금액 불일치(부분·초과)</option>
          {PAY_STATES.map((p) => <option key={p} value={p}>{PAY_STATE_LABELS[p]}</option>)}
        </select>
        <span className="self-center text-slate-500">{shown.length}명</span>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap border-collapse text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="border border-slate-200 px-2 py-1">학번</th>
            <th className="border border-slate-200 px-2 py-1">이름</th>
            <th className="border border-slate-200 px-2 py-1">회비 기준</th>
            <th className="border border-slate-200 px-2 py-1">입학 구분</th>
            <th className="border border-slate-200 px-2 py-1">학적</th>
            <th className="border border-slate-200 px-2 py-1">낸 금액 / 회비</th>
            <th className="border border-slate-200 px-2 py-1">납부</th>
            {props.writable && <th className="border border-slate-200 px-2 py-1" />}
          </tr>
        </thead>
        <tbody>
          {page.map((s) => {
            const f = props.fees.get(s.id);
            const payCls =
              f?.state === "paid"
                ? "text-emerald-700"
                : f?.state === "partial"
                  ? "text-amber-700"
                  : f?.state === "over"
                    ? "text-rose-700"
                    : "";
            return props.writable && editing === s.id ? (
              <EditRow key={s.id} s={s} {...props} onClose={() => setEditing(null)} />
            ) : (
              <tr key={s.id}>
                <td className="border border-slate-200 px-2 py-1">{s.student_no}</td>
                <td className="border border-slate-200 px-2 py-1">{s.name}</td>
                <td className="border border-slate-200 px-2 py-1">{cohortLabel(s.cohort)}</td>
                <td className="border border-slate-200 px-2 py-1">{ENTRY_TYPE_LABELS[s.entry_type]}</td>
                <td className={`border border-slate-200 px-2 py-1 ${s.status === "unknown" ? "text-amber-700" : ""}`}>
                  {STUDENT_STATUS_LABELS[s.status]}
                </td>
                <td className="border border-slate-200 px-2 py-1">
                  {formatWon(f?.paid ?? 0)} / {f?.due == null ? "-" : formatWon(f.due)}
                </td>
                <td className={`border border-slate-200 px-2 py-1 ${payCls}`}>{payStatusText(f, s)}</td>
                {props.writable && (
                  <td className="border border-slate-200 px-2 py-1">
                    <button type="button" className={btn} disabled={props.busy} onClick={() => setEditing(s.id)}>수정</button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {shown.length > page.length && (
        <button type="button" className={btn} onClick={() => setLimit((n) => n + ROWS_PER_PAGE)}>
          {Math.min(ROWS_PER_PAGE, shown.length - page.length)}명 더 보기 ({page.length} / {shown.length}명 표시 중)
        </button>
      )}
    </div>
  );
}

function EditRow(props: { s: Student; busy: boolean; act: Act; yearId: number | undefined; onClose(): void }) {
  // The version the fields started from: a reload meanwhile must not lend its newer updated_at to older values
  const [s] = useState(props.s);
  const { busy, act, yearId, onClose } = props;
  const [name, setName] = useState(s.name);
  const [status, setStatus] = useState<StudentStatus>(s.status);
  const [cohort, setCohort] = useState(String(s.cohort));
  const cohortValue = parseCohortInput(cohort);
  const [entryType, setEntryType] = useState<EntryType>(s.entry_type);
  return (
    <tr>
      <td colSpan={8} className="border border-slate-200 bg-slate-50 px-2 py-2">
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <span className="self-center font-medium">{s.student_no}</span>
          <label>
            이름
            <input className={`${input} ml-1`} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            학적
            <select className={`${input} ml-1`} value={status} onChange={(e) => setStatus(e.target.value as StudentStatus)}>
              {STATUSES.map((v) => <option key={v} value={v}>{STUDENT_STATUS_LABELS[v]}</option>)}
            </select>
          </label>
          <button
            type="button"
            className={btn}
            disabled={busy || name.trim() === "" || (name.trim() === s.name && status === s.status)}
            onClick={() => void act(async () => {
              await updateStudent(s, name.trim(), status);
              return "학생 정보를 고쳤습니다.";
            }).then((ok) => ok && onClose())}
          >
            저장
          </button>
          <label>
            회비 기준 연도
            <input aria-label="회비 기준 연도" inputMode="numeric" className={`${input} ml-1 w-20`} value={cohort} onChange={(e) => setCohort(e.target.value.trim())} />
          </label>
          <button
            type="button"
            className={btn}
            disabled={busy || yearId == null || cohortValue == null || cohortValue === s.cohort}
            onClick={() => void act(async () => {
              await requestChange(yearId!, "student_cohort", { student_id: s.id, cohort: cohortValue });
              return REQUESTED;
            }).then((ok) => ok && onClose())}
          >
            변경 요청
          </button>
          <label>
            입학 구분
            <select aria-label="입학 구분" className={`${input} ml-1`} value={entryType} onChange={(e) => setEntryType(e.target.value as EntryType)}>
              {(Object.keys(ENTRY_TYPE_LABELS) as EntryType[]).map((t) => <option key={t} value={t}>{ENTRY_TYPE_LABELS[t]}</option>)}
            </select>
          </label>
          <button
            type="button"
            className={btn}
            aria-label="입학 구분 변경 요청"
            disabled={busy || yearId == null || entryType === s.entry_type}
            onClick={() => void act(async () => {
              await requestChange(yearId!, "student_entry_type", { student_id: s.id, entry_type: entryType });
              return REQUESTED;
            }).then((ok) => ok && onClose())}
          >
            변경 요청
          </button>
          <button type="button" className="text-xs text-slate-600 underline" onClick={onClose}>닫기</button>
        </div>
      </td>
    </tr>
  );
}

// ---- 명단 올리기 ----

const ROSTER_COLUMNS: ColumnSpec[] = [
  { key: "student_no", label: "학번", guess: /학번/, guessValue: /^\d{4,15}$/ },
  { key: "name", label: "이름", guess: /이름|성명/ },
  { key: "status", label: "학적 상태", optional: true, guess: /학적|상태/, guessValue: /재학|휴학|졸업|제적|자퇴|퇴학|전출|전과/ },
];

function ImportTab({ students, orgId, busy, act, onDone }: { students: Student[]; orgId: number; busy: boolean; act: Act; onDone(): void }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [inputKey, setInputKey] = useState(0); // a new, empty table after 반영
  const [defaultStatus, setDefaultStatus] = useState<StudentStatus>("enrolled");
  const [mapping, setMapping] = useState<Record<string, StudentStatus>>({});
  const hasStatus = rows.some((r) => r.status !== "");
  const values = hasStatus ? [...new Set(rows.map((r) => r.status))] : [];
  const statusOf = (v: string) => mapping[v] ?? guessStatus(v);
  // Worked out again only when the pasted rows, the state mapping or the roster change, not on every render
  const rosterRows = useMemo<RosterRow[]>(
    () =>
      rows.map((r) => ({
        student_no: r.student_no,
        name: r.name,
        status: hasStatus ? (mapping[r.status] ?? guessStatus(r.status)) : defaultStatus,
      })),
    [rows, hasStatus, mapping, defaultStatus],
  );
  const preview = useMemo(() => (rows.length > 0 ? previewRoster(students, rosterRows, 4) : null), [rows.length, students, rosterRows]);
  // The department's 학번 starts with the 4-digit year (2023… → 2023년도; previewRoster flags any prefix outside 2000~2100)
  const newCohorts = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of preview?.added ?? []) {
      const c = cohortOf(r.student_no, 4);
      m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }, [preview]);

  function apply() {
    if (!preview) return;
    if (preview.unknown.length > 0 && !window.confirm(`파일에 없는 재학·휴학 학생 ${preview.unknown.length}명이 '상태 확인 필요'로 바뀝니다. 반영할까요?`)) return;
    void act(async () => {
      const r = await importRoster(orgId, rosterRows, 4);
      return `명단을 반영했습니다. 추가 ${r.added}명 · 변경 ${r.updated}명 · 상태 확인 필요 ${r.unknown}명`;
    }).then((ok) => {
      if (!ok) return;
      setInputKey((k) => k + 1);
      setRows([]);
      setMapping({});
      onDone();
    });
  }

  return (
    <div className="max-w-3xl space-y-3 text-sm">
      <TableInput key={inputKey} columns={ROSTER_COLUMNS} disabled={busy} onRows={setRows} />
      {rows.length > 0 && (
        <div className="space-y-2">
          {hasStatus ? (
            <fieldset className="space-y-1">
              <legend className="mb-1">학적 상태 값 짝짓기</legend>
              {values.map((v) => (
                <label key={v} className="mr-3 inline-flex items-center gap-1">
                  {v || "(빈 값)"} →
                  <select className={input} value={statusOf(v)} onChange={(e) => setMapping((m) => ({ ...m, [v]: e.target.value as StudentStatus }))}>
                    {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
                  </select>
                </label>
              ))}
            </fieldset>
          ) : (
            <label className="block">
              학적 상태 열이 없으면 모두
              <select className={`${input} ml-1`} value={defaultStatus} onChange={(e) => setDefaultStatus(e.target.value as StudentStatus)}>
                {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {preview && (
        <section aria-label="미리보기" className="space-y-2 rounded border border-slate-200 bg-white p-3">
          <h3 className="font-medium text-slate-900">미리보기</h3>
          <p>
            추가 {preview.added.length}명 · 변경 {preview.changed.length}명 ·{" "}
            <span className={preview.unknown.length > 0 ? "font-semibold text-amber-700" : ""}>
              상태 확인 필요로 바뀜 {preview.unknown.length}명
            </span>
          </p>
          {preview.unknown.length > 0 && (
            <p className="text-amber-700">
              한 학년만 올리면 다른 학년의 재학·휴학 학생이 모두 '상태 확인 필요'가 됩니다. 학과 전체 명단인지 확인해 주세요.
            </p>
          )}
          {newCohorts.size > 0 && (
            <p>
              새 학생 회비 기준:{" "}
              {[...newCohorts].sort(([a], [b]) => a - b).map(([c, n]) => `${cohortLabel(c)} ${n}명`).join(" · ")}
            </p>
          )}
          <Problems errors={preview.errors} />
          <PreviewList
            title="추가"
            total={preview.added.length}
            items={preview.added.slice(0, PREVIEW_MAX).map(
              (r) => `${r.student_no} ${r.name} · ${STUDENT_STATUS_LABELS[r.status]} · ${cohortLabel(cohortOf(r.student_no, 4))}`,
            )}
          />
          <PreviewList
            title="변경"
            total={preview.changed.length}
            items={preview.changed.slice(0, PREVIEW_MAX).map(
              ({ student: s, row: r }) =>
                `${s.student_no} ${s.name} · ${STUDENT_STATUS_LABELS[s.status]} → ${r.name} · ${STUDENT_STATUS_LABELS[r.status]}`,
            )}
          />
          <PreviewList title="상태 확인 필요로 바뀜" total={preview.unknown.length} items={preview.unknown.slice(0, PREVIEW_MAX).map((s) => `${s.student_no} ${s.name}`)} />
          <button type="button" className={primary} disabled={busy || preview.errors.length > 0} onClick={apply}>
            반영
          </button>
        </section>
      )}
    </div>
  );
}

