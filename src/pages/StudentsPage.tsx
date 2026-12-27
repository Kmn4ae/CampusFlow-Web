import { Check, ChevronDown, ListFilter } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PREVIEW_MAX, Problems, PreviewList, REQUESTED, type Act } from "../components/FeeTabs";
import TableInput, { type ColumnSpec } from "../components/TableInput";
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
import { Table, Td, Th } from "../components/ui/Table";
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

  if (!ctx.organization) return <p className="text-sm text-ink-muted">선택된 조직이 없습니다.</p>;
  if (!ctx.canReadRoster) return <p className="text-sm text-ink-muted">학생 명단은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>;

  // Roster and requests are written in the open year only (the DB refuses the rest)
  const writable = !ctx.readOnlyReason && yearId != null;
  // Write controls stay locked from a write until the refreshed roster has arrived (or failed: then 다시 불러오기)
  const locked = busy || loading || error != null;

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title="학생 명단"
        actions={
          writable && (
            <Button
              variant={importing ? "secondary" : "primary"}
              aria-expanded={importing}
              disabled={locked && !importing}
              onClick={() => setImporting((v) => !v)}
            >
              {importing ? "명단 올리기 닫기" : "+ 명단 올리기"}
              <ChevronDown className={`h-4 w-4 transition-transform duration-200 ease-glide ${importing ? "rotate-180" : ""}`} aria-hidden />
            </Button>
          )
        }
      />
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      {error && (
        <Alert
          tone="danger"
          role="alert"
          action={<Button size="sm" disabled={loading} onClick={reload}>명단 다시 불러오기</Button>}
        >
          {error}
        </Alert>
      )}
      {!error && !data && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      <Collapse open={data != null && writable && importing}>
        {data && <ImportTab students={data.students} orgId={orgId!} busy={locked} act={act} onDone={() => setImporting(false)} />}
      </Collapse>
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

const PAY_TONE: Record<PayState, BadgeTone> = { no_fee: "neutral", unpaid: "warning", partial: "warning", paid: "success", over: "danger" };
// Students who left: their rows are toned down ('상태 확인 필요' is not: it needs attention)
const DEPARTED: StudentStatus[] = ["graduated", "withdrawn", "transferred_out"];
// "unpaid_owing" is the 미납 of rosterAlerts (재학·휴학 only), so that card's number and its list agree
type PayFilter = PayState | "mismatch" | "unpaid_owing" | "";
interface Filters {
  query: string;
  cohort: string;
  status: StudentStatus | "";
  pay: PayFilter;
}
const NO_FILTERS: Filters = { query: "", cohort: "", status: "", pay: "" };
const CARDS: { key: keyof ReturnType<typeof rosterAlerts>; label: string; preset: Partial<Filters> }[] = [
  { key: "total", label: "전체", preset: {} },
  { key: "unpaid", label: "미납", preset: { pay: "unpaid_owing" } },
  { key: "mismatch", label: "금액 불일치", preset: { pay: "mismatch" } },
  { key: "unknown", label: "상태 확인 필요", preset: { status: "unknown" } },
];

function RosterTab(props: {
  students: Student[];
  fees: Map<number, StudentFee>;
  writable: boolean;
  busy: boolean;
  act: Act;
  yearId: number | undefined;
}) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const { query, status, cohort: cohortFilter, pay: payFilter } = filters;
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const alerts = useMemo(() => rosterAlerts(props.students, props.fees), [props.students, props.fees]);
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
          const match =
            payFilter === "mismatch"
              ? isMismatch(s, f)
              : payFilter === "unpaid_owing"
                ? f?.state === "unpaid" && (s.status === "enrolled" || s.status === "leave")
                : f?.state === payFilter;
          if (!match) return false;
        }
        return q === "" || s.student_no.startsWith(q) || s.name.includes(q);
      }),
    [props.students, props.fees, status, cohortFilter, payFilter, q],
  );
  // A new search or filter starts from the first page again (a reload after an edit keeps the pages already opened)
  useEffect(() => setLimit(ROWS_PER_PAGE), [q, status, cohortFilter, payFilter]);
  const page = shown.slice(0, limit);
  if (props.students.length === 0) {
    return <EmptyState title="아직 명단이 없습니다." description={props.writable ? "'+ 명단 올리기'로 올려 주세요." : undefined} />;
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-surface-muted sm:grid-cols-4" role="group" aria-label="명단 요약">
        {CARDS.map(({ key, label, preset }) => {
          const target = { ...NO_FILTERS, ...preset };
          // Pressed only while the list is exactly what the card counts
          const on = (Object.keys(target) as (keyof Filters)[]).every((k) => filters[k] === target[k]);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => setFilters(on ? NO_FILTERS : target)}
              className={`focus-ring -outline-offset-2! px-4 py-3 text-left transition-colors ${on ? "bg-brand-soft" : "bg-card hover:bg-surface"}`}
            >
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-ink-muted">
                {label}
                {on ? <Check className="h-4 w-4 text-brand-strong" aria-hidden /> : <ListFilter className="h-4 w-4 text-ink-subtle" aria-hidden />}
              </span>{" "}
              <span className={`mt-1 block text-lg font-semibold tabular-nums ${key === "unknown" && alerts.unknown > 0 ? "text-warning" : "text-ink"}`}>
                {alerts[key]}명
              </span>
            </button>
          );
        })}
      </div>
      <Card padded={false} className="grid grid-cols-2 items-center gap-2 p-3 sm:flex sm:flex-wrap">
        <div className="col-span-2 sm:w-52">
          <Input aria-label="학번·이름 검색" placeholder="학번·이름 검색" value={query} onChange={(e) => set({ query: e.target.value })} />
        </div>
        <div className="sm:w-36">
          <Select aria-label="입학년도 필터" value={cohortFilter} onChange={(e) => set({ cohort: e.target.value })}>
            <option value="">모든 연도</option>
            {cohorts.map((c) => <option key={c} value={c}>{cohortLabel(c)}</option>)}
          </Select>
        </div>
        <div className="sm:w-36">
          <Select aria-label="학적 상태" value={status} onChange={(e) => set({ status: e.target.value as StudentStatus | "" })}>
            <option value="">모든 상태</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
          </Select>
        </div>
        <div className="sm:w-52">
          <Select aria-label="납부 상태" value={payFilter} onChange={(e) => set({ pay: e.target.value as PayFilter })}>
            <option value="">모든 납부 상태</option>
            <option value="unpaid_owing">미납(재학·휴학)</option>
            <option value="mismatch">금액 불일치(부분·초과)</option>
            {PAY_STATES.map((p) => <option key={p} value={p}>{PAY_STATE_LABELS[p]}</option>)}
          </Select>
        </div>
        <span className="text-sm tabular-nums text-ink-muted">{shown.length}명</span>
      </Card>
      <Table className="whitespace-nowrap">
        <thead>
          <tr>
            <Th>학번</Th>
            <Th>이름</Th>
            {/* Both are in the 수정 row too: hidden on a phone so that 학적 and 납부 are in view */}
            <Th className="max-sm:hidden">회비 기준</Th>
            <Th className="max-sm:hidden">입학 구분</Th>
            <Th>학적</Th>
            <Th>납부</Th>
            <Th numeric>낸 금액 / 회비</Th>
            {props.writable && <Th aria-label="작업" />}
          </tr>
        </thead>
        <tbody>
          {page.map((s) => {
            const f = props.fees.get(s.id);
            const payText = payStatusText(f, s);
            const leaverRefunded = f != null && f.refunded > 0 && s.status !== "enrolled" && s.status !== "leave";
            return props.writable && editing === s.id ? (
              <EditRow key={s.id} s={s} {...props} onClose={() => setEditing(null)} />
            ) : (
              <tr key={s.id} className={DEPARTED.includes(s.status) ? "text-ink-muted" : ""}>
                <Td className="tabular-nums">{s.student_no}</Td>
                <Td>
                  {s.name}
                  <span className="block text-xs text-ink-muted sm:hidden">{cohortLabel(s.cohort)} · {ENTRY_TYPE_LABELS[s.entry_type]}</span>
                </Td>
                <Td className="max-sm:hidden">{cohortLabel(s.cohort)}</Td>
                <Td className="max-sm:hidden">{ENTRY_TYPE_LABELS[s.entry_type]}</Td>
                <Td>
                  <Badge tone={s.status === "unknown" ? "warning" : "neutral"}>{STUDENT_STATUS_LABELS[s.status]}</Badge>
                </Td>
                <Td>{payText && <Badge tone={leaverRefunded ? "neutral" : PAY_TONE[f!.state]}>{payText}</Badge>}</Td>
                <Td numeric>
                  {formatWon(f?.paid ?? 0)} / {f?.due == null ? "-" : formatWon(f.due)}
                </Td>
                {props.writable && (
                  <Td>
                    <Button size="sm" disabled={props.busy} onClick={() => setEditing(s.id)}>수정</Button>
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
      {shown.length > page.length && (
        <Button size="sm" onClick={() => setLimit((n) => n + ROWS_PER_PAGE)}>
          {Math.min(ROWS_PER_PAGE, shown.length - page.length)}명 더 보기 ({page.length} / {shown.length}명 표시 중)
        </Button>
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
      <td colSpan={8} className="bg-surface px-3 py-3">
        {/* Pinned to the left edge: on a phone the table is scrolled to the 수정 button when this opens */}
        <div className="sticky left-3 flex max-w-[calc(100vw-3.5rem)] flex-wrap items-end gap-x-6 gap-y-3 whitespace-normal">
          <div className="flex w-full items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              <span className="mr-2 text-sm font-medium tabular-nums text-ink">{s.student_no}</span>
              이름·학적은 바로 저장되고, 회비 기준 연도·입학 구분은 승인되면 반영됩니다. 한 가지를 처리하면 이 칸이 닫힙니다.
            </p>
            <Button variant="ghost" size="sm" onClick={onClose}>닫기</Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="이름" className="w-28 sm:w-32">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </FormField>
            <FormField label="학적" className="w-36 sm:w-40">
              <Select value={status} onChange={(e) => setStatus(e.target.value as StudentStatus)}>
                {STATUSES.map((v) => <option key={v} value={v}>{STUDENT_STATUS_LABELS[v]}</option>)}
              </Select>
            </FormField>
            <Button
              variant="primary"
              disabled={busy || name.trim() === "" || (name.trim() === s.name && status === s.status)}
              onClick={() => void act(async () => {
                await updateStudent(s, name.trim(), status);
                return "학생 정보를 고쳤습니다.";
              }).then((ok) => ok && onClose())}
            >
              저장
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="회비 기준 연도" className="w-28">
              <Input inputMode="numeric" value={cohort} onChange={(e) => setCohort(e.target.value.trim())} />
            </FormField>
            <Button
              disabled={busy || yearId == null || cohortValue == null || cohortValue === s.cohort}
              onClick={() => void act(async () => {
                await requestChange(yearId!, "student_cohort", { student_id: s.id, cohort: cohortValue });
                return REQUESTED;
              }).then((ok) => ok && onClose())}
            >
              변경 요청
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="입학 구분" className="w-32">
              <Select value={entryType} onChange={(e) => setEntryType(e.target.value as EntryType)}>
                {(Object.keys(ENTRY_TYPE_LABELS) as EntryType[]).map((t) => <option key={t} value={t}>{ENTRY_TYPE_LABELS[t]}</option>)}
              </Select>
            </FormField>
            <Button
              aria-label="입학 구분 변경 요청"
              disabled={busy || yearId == null || entryType === s.entry_type}
              onClick={() => void act(async () => {
                await requestChange(yearId!, "student_entry_type", { student_id: s.id, entry_type: entryType });
                return REQUESTED;
              }).then((ok) => ok && onClose())}
            >
              변경 요청
            </Button>
          </div>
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
const ROSTER_EXAMPLE = { header: ["학번", "이름", "학적 상태"], rows: [["20260001", "홍길동", "재학"], ["20260002", "김학생", "휴학"]] };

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

  async function apply() {
    if (!preview) return;
    const ok =
      preview.unknown.length === 0 ||
      (await confirmDialog({
        title: `학생 ${preview.unknown.length}명의 상태가 바뀝니다`,
        message: "파일에 없는 재학·휴학 학생이 '상태 확인 필요'로 바뀝니다. 전체 학생 명단인지 확인해 주세요.",
        confirmLabel: "명단 반영",
      }));
    if (!ok) return;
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
    <section aria-label="명단 올리기" className="max-w-3xl space-y-3 text-sm">
      <h3 className="text-base font-semibold text-ink">명단 올리기</h3>
      <TableInput key={inputKey} columns={ROSTER_COLUMNS} example={ROSTER_EXAMPLE} disabled={busy} onRows={setRows} />
      {rows.length > 0 && (
        <div className="space-y-2">
          {hasStatus ? (
            <fieldset className="space-y-2">
              <legend className="mb-2 font-medium">학적 상태 값 짝짓기</legend>
              <div className="flex flex-wrap gap-3">
                {values.map((v) => (
                  <FormField key={v} label={v || "(빈 값)"} className="w-44 max-w-full">
                    <Select value={statusOf(v)} onChange={(e) => setMapping((m) => ({ ...m, [v]: e.target.value as StudentStatus }))}>
                      {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
                    </Select>
                  </FormField>
                ))}
              </div>
            </fieldset>
          ) : (
            <FormField label="학적 상태 열이 없으면 모두" className="max-w-xs">
              <Select value={defaultStatus} onChange={(e) => setDefaultStatus(e.target.value as StudentStatus)}>
                {STATUSES.map((s) => <option key={s} value={s}>{STUDENT_STATUS_LABELS[s]}</option>)}
              </Select>
            </FormField>
          )}
        </div>
      )}
      {preview && (
        <Card as="section" aria-label="미리보기" className="space-y-2">
          <h4 className="font-medium text-ink">미리보기</h4>
          <p className="tabular-nums">
            추가 {preview.added.length}명 · 변경 {preview.changed.length}명 ·{" "}
            <span className={preview.unknown.length > 0 ? "font-semibold text-warning" : ""}>
              상태 확인 필요로 바뀜 {preview.unknown.length}명
            </span>
          </p>
          {preview.unknown.length > 0 && (
            <p className="text-warning">
              한 학년만 올리면 다른 학년의 재학·휴학 학생이 모두 '상태 확인 필요'가 됩니다. 전체 학생 명단인지 확인해 주세요.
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
          <Button variant="primary" disabled={busy || preview.errors.length > 0} onClick={() => void apply()}>
            반영
          </Button>
        </Card>
      )}
    </section>
  );
}

