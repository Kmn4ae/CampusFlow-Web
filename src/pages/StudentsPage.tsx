import { useEffect, useMemo, useState } from "react";
import FeeSummaryView from "../components/FeeSummaryView";
import TableInput, { type ColumnSpec } from "../components/TableInput";
import { notify } from "../components/Toast";
import { importRoster, ledgerErrorMessage, loadFeeData, requestChange, updateStudent } from "../lib/db/ledger";
import {
  BASIS_LABELS,
  PAY_STATE_LABELS,
  cohortLabel,
  cohortOf,
  parseCohortInput,
  STUDENT_STATUS_LABELS,
  feeSummary,
  guessStatus,
  previewLegacy,
  previewRoster,
  studentFees,
  type PayState,
  type StudentFee,
} from "../lib/fees";
import { formatWon, parseAmount } from "../lib/ledgerFormat";
import type { CohortFee, FeeData, LegacyBasis, RosterRow, Student, StudentStatus } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const TABS = [
  ["roster", "명단"],
  ["import", "명단 올리기"],
  ["fees", "회비 기준"],
  ["legacy", "과거 납부"],
] as const;
type Tab = (typeof TABS)[number][0];

const STATUSES = Object.keys(STUDENT_STATUS_LABELS) as StudentStatus[];
const btn = "rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50";
const primary = "rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";
const REQUESTED = "변경 요청을 등록했습니다. 승인되면 반영됩니다(설정 > 변경 요청).";

/** Runs one write; resolves to the toast text. Returns whether it succeeded. */
type Act = (fn: () => Promise<string>) => Promise<boolean>;

function Problems({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul role="alert" className="list-inside list-disc text-sm text-red-600">
      {errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}
      {errors.length > 20 && <li>외 {errors.length - 20}건</li>}
    </ul>
  );
}

export default function StudentsPage({ ctx }: { ctx: OrgContextValue }) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const [tab, setTab] = useState<Tab>("roster");
  const [data, setData] = useState<FeeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const roster = ctx.canReadRoster;

  useEffect(() => {
    if (orgId == null || !roster) return;
    let stale = false;
    setLoading(true);
    setError(null);
    loadFeeData(orgId).then(
      (d) => {
        if (stale) return;
        setData(d);
        setLoading(false);
      },
      () => {
        if (stale) return;
        setError("학생 명단을 불러오지 못했습니다.");
        setLoading(false);
      },
    );
    return () => {
      stale = true;
    };
  }, [orgId, roster, tick]);

  // Another organization: drop the previous roster so its buttons cannot act on the new one.
  useEffect(() => {
    setData(null);
    setActionError(null);
  }, [orgId]);

  const fees = useMemo(
    () => (data ? studentFees(data.students, data.fees, data.payments, new Set(data.entries.map((e) => e.id))) : new Map<number, StudentFee>()),
    [data],
  );

  if (!ctx.organization) return <p className="text-slate-500">선택된 학과가 없습니다.</p>;
  if (!roster) return <p className="text-slate-500">학생 명단은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>;

  // Roster and requests are written in the open year only (the DB refuses the rest)
  const writable = !ctx.readOnlyReason && yearId != null;

  const act: Act = async (fn) => {
    setBusy(true);
    setActionError(null);
    let ok = true;
    try {
      notify(await fn());
      // Keep write controls locked until the refreshed roster arrives (avoid previewing against a stale snapshot)
      setLoading(true);
      setTick((t) => t + 1);
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
      ok = false;
    }
    setBusy(false);
    return ok;
  };

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold text-slate-900">학생·회비</h2>
      {data && <FeeSummaryView summary={feeSummary(data.students, fees, data.entries, data.payments)} />}
      {/* Tab pattern: one tab in the Tab order; ←/→ (wrapping), Home and End move and select */}
      <div
        role="tablist"
        aria-label="학생·회비"
        className="flex gap-1 overflow-x-auto border-b border-slate-200"
        onKeyDown={(e) => {
          const i = TABS.findIndex(([id]) => id === tab);
          const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
          if (next == null) return;
          e.preventDefault();
          const id = TABS[(next + TABS.length) % TABS.length][0];
          setTab(id);
          document.getElementById(`students-tab-${id}`)?.focus();
        }}
      >
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`students-tab-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            aria-controls="students-panel"
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              tab === id ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      <div role="tabpanel" id="students-panel" aria-labelledby={`students-tab-${tab}`} className="space-y-3">
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
            <span>{error}</span>
            <button type="button" className={btn} disabled={loading} onClick={() => setTick((t) => t + 1)}>
              명단 다시 불러오기
            </button>
          </div>
        )}
        {!error && !data && <p className="text-slate-500">불러오는 중…</p>}
        {data && tab === "roster" && (
          <RosterTab students={data.students} fees={fees} writable={writable} busy={busy} act={act} yearId={yearId} />
        )}
        {data && tab === "import" &&
          (writable ? (
            <ImportTab students={data.students} orgId={orgId!} busy={busy || loading || error != null} act={act} />
          ) : (
            <p className="text-sm text-slate-500">명단은 진행 중인 연도의 임원만 올릴 수 있습니다.</p>
          ))}
        {data && tab === "fees" && (
          <FeesTab students={data.students} fees={data.fees} writable={writable} busy={busy} act={act} yearId={yearId} />
        )}
        {data && tab === "legacy" &&
          (writable ? (
            <LegacyTab students={data.students} fees={data.fees} busy={busy} act={act} yearId={yearId!} />
          ) : (
            <p className="text-sm text-slate-500">과거 납부는 진행 중인 연도의 임원만 요청할 수 있습니다.</p>
          ))}
      </div>
    </div>
  );
}

// ---- 명단 ----

const PAY_STATES = Object.keys(PAY_STATE_LABELS) as PayState[];

function payStatusText(f: StudentFee | undefined): string {
  if (!f) return "";
  if (f.state === "partial" && f.due != null) return `${PAY_STATE_LABELS.partial} (−${formatWon(f.due - f.paid)})`;
  if (f.state === "over" && f.due != null) return `${PAY_STATE_LABELS.over} (+${formatWon(f.paid - f.due)})`;
  return PAY_STATE_LABELS[f.state];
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
  const cohorts = [...new Set(props.students.map((s) => s.cohort))].sort((a, b) => a - b);
  const q = query.trim();
  const shown = props.students.filter((s) => {
    if (status !== "" && s.status !== status) return false;
    if (cohortFilter !== "" && String(s.cohort) !== cohortFilter) return false;
    if (payFilter !== "") {
      const st = props.fees.get(s.id)?.state;
      if (payFilter === "mismatch" ? st !== "partial" && st !== "over" : st !== payFilter) return false;
    }
    return q === "" || s.student_no.startsWith(q) || s.name.includes(q);
  });
  if (props.students.length === 0) return <p className="text-sm text-slate-500">아직 명단이 없습니다. '명단 올리기'에서 올려 주세요.</p>;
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
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="border border-slate-200 px-2 py-1">학번</th>
            <th className="border border-slate-200 px-2 py-1">이름</th>
            <th className="border border-slate-200 px-2 py-1">회비 기준</th>
            <th className="border border-slate-200 px-2 py-1">학적</th>
            <th className="border border-slate-200 px-2 py-1">낸 금액 / 회비</th>
            <th className="border border-slate-200 px-2 py-1">납부</th>
            {props.writable && <th className="border border-slate-200 px-2 py-1" />}
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => {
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
                <td className={`border border-slate-200 px-2 py-1 ${s.status === "unknown" ? "text-amber-700" : ""}`}>
                  {STUDENT_STATUS_LABELS[s.status]}
                </td>
                <td className="border border-slate-200 px-2 py-1">
                  {formatWon(f?.paid ?? 0)} / {f?.due == null ? "-" : formatWon(f.due)}
                </td>
                <td className={`border border-slate-200 px-2 py-1 ${payCls}`}>{payStatusText(f)}</td>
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
  return (
    <tr>
      <td colSpan={7} className="border border-slate-200 bg-slate-50 px-2 py-2">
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
  { key: "status", label: "학적 상태", optional: true, guess: /학적|상태/, guessValue: /재학|휴학|졸업|제적|자퇴|퇴학/ },
];

function ImportTab({ students, orgId, busy, act }: { students: Student[]; orgId: number; busy: boolean; act: Act }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [inputKey, setInputKey] = useState(0); // a new, empty table after 반영
  const [defaultStatus, setDefaultStatus] = useState<StudentStatus>("enrolled");
  const [mapping, setMapping] = useState<Record<string, StudentStatus>>({});
  const hasStatus = rows.some((r) => r.status !== "");
  const values = hasStatus ? [...new Set(rows.map((r) => r.status))] : [];
  const statusOf = (v: string) => mapping[v] ?? guessStatus(v);
  const rosterRows: RosterRow[] = rows.map((r) => ({
    student_no: r.student_no,
    name: r.name,
    status: hasStatus ? statusOf(r.status) : defaultStatus,
  }));
  const preview = rows.length > 0 ? previewRoster(students, rosterRows, 4) : null;
  // The department's 학번 starts with the 4-digit year (2023… → 2023년도; previewRoster flags any prefix outside 2000~2100)
  const newCohorts = new Map<number, number>();
  for (const r of preview?.added ?? []) {
    const c = cohortOf(r.student_no, 4);
    newCohorts.set(c, (newCohorts.get(c) ?? 0) + 1);
  }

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
            items={preview.added.map(
              (r) => `${r.student_no} ${r.name} · ${STUDENT_STATUS_LABELS[r.status]} · ${cohortLabel(cohortOf(r.student_no, 4))}`,
            )}
          />
          <PreviewList
            title="변경"
            items={preview.changed.map(
              ({ student: s, row: r }) =>
                `${s.student_no} ${s.name} · ${STUDENT_STATUS_LABELS[s.status]} → ${r.name} · ${STUDENT_STATUS_LABELS[r.status]}`,
            )}
          />
          <PreviewList title="상태 확인 필요로 바뀜" items={preview.unknown.map((s) => `${s.student_no} ${s.name}`)} />
          <button type="button" className={primary} disabled={busy || preview.errors.length > 0} onClick={apply}>
            반영
          </button>
        </section>
      )}
    </div>
  );
}

function PreviewList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer">{title} {items.length}명</summary>
      <ul className="ml-4 list-disc">
        {items.slice(0, 200).map((t) => <li key={t}>{t}</li>)}
        {items.length > 200 && <li>외 {items.length - 200}명</li>}
      </ul>
    </details>
  );
}

// ---- 회비 기준 ----

function FeesTab(props: { students: Student[]; fees: CohortFee[]; writable: boolean; busy: boolean; act: Act; yearId: number | undefined }) {
  const [cohort, setCohort] = useState("");
  const [amount, setAmount] = useState("");
  const amountResult = parseAmount(amount, "income");
  const cohortValue = parseCohortInput(cohort);
  const set = new Set(props.fees.map((f) => f.cohort));
  const missing = [...new Set(props.students.map((s) => s.cohort))].filter((c) => !set.has(c)).sort();
  return (
    <div className="max-w-lg space-y-3 text-sm">
      <table className="w-full border-collapse text-left">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="border border-slate-200 px-2 py-1">입학년도</th>
            <th className="border border-slate-200 px-2 py-1">회비</th>
            {props.writable && <th className="border border-slate-200 px-2 py-1" />}
          </tr>
        </thead>
        <tbody>
          {props.fees.map((f) => (
            <tr key={f.id}>
              <td className="border border-slate-200 px-2 py-1">{cohortLabel(f.cohort)}</td>
              <td className="border border-slate-200 px-2 py-1">{formatWon(f.amount)}</td>
              {props.writable && (
                <td className="border border-slate-200 px-2 py-1">
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setCohort(String(f.cohort));
                      setAmount(String(f.amount));
                    }}
                  >
                    수정
                  </button>
                </td>
              )}
            </tr>
          ))}
          {missing.map((c) => (
            <tr key={`m${c}`}>
              <td className="border border-slate-200 px-2 py-1">{cohortLabel(c)}</td>
              <td className="border border-slate-200 px-2 py-1 text-amber-700">기준 없음</td>
              {props.writable && (
                <td className="border border-slate-200 px-2 py-1">
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setCohort(String(c));
                      setAmount("");
                    }}
                  >
                    기준 설정
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {props.writable && (
        <form
          aria-label="회비 기준 변경 요청"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void props.act(async () => {
              await requestChange(props.yearId!, "cohort_fee", { cohort: cohortValue, amount: amountResult.value });
              return REQUESTED;
            }).then((ok) => {
              if (!ok) return;
              setCohort("");
              setAmount("");
            });
          }}
        >
          <label>
            입학년도
            <input
              inputMode="numeric"
              className={`${input} ml-1 w-28`}
              value={cohort}
              onChange={(e) => setCohort(e.target.value.trim())}
            />
          </label>
          <label>
            회비
            <input inputMode="numeric" className={`${input} ml-1 w-32`} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <button type="submit" className={btn} disabled={props.busy || cohortValue == null || amountResult.value == null}>
            변경 요청
          </button>
          {cohortValue != null && /^\d{2}$/.test(cohort) && (
            <span className="self-center text-xs text-slate-500">→ {cohortLabel(cohortValue)}로 저장</span>
          )}
          {amount !== "" && amountResult.error && <p role="alert" className="w-full text-red-600">{amountResult.error}</p>}
        </form>
      )}
    </div>
  );
}

// ---- 과거 납부 (앱 이전에 낸 회비: 장부 수입이 아니라 변경 요청으로 기록) ----

const LEGACY_COLUMNS: ColumnSpec[] = [
  { key: "student_no", label: "학번", guess: /학번/, guessValue: /^\d{4,15}$/ },
  { key: "amount", label: "금액", optional: true, guess: /금액|납부/, guessValue: /^-?[\d,\s원]+$/ },
];
const BASES = Object.keys(BASIS_LABELS) as LegacyBasis[];

function LegacyTab({ students, fees, busy, act, yearId }: { students: Student[]; fees: CohortFee[]; busy: boolean; act: Act; yearId: number }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [basis, setBasis] = useState<LegacyBasis>("excel");
  const [note, setNote] = useState("");
  const preview = rows.length > 0 ? previewLegacy(students, fees, rows.map((r) => ({ student_no: r.student_no, amount: r.amount })), basis) : null;
  const sum = preview?.rows.reduce((a, r) => a + r.amount, 0) ?? 0;

  function submit() {
    if (!preview) return;
    // Exactly the keys the DB accepts; the note only when written
    const payload = note.trim() ? { rows: preview.rows, note: note.trim() } : { rows: preview.rows };
    void act(async () => {
      await requestChange(yearId, "legacy_payments", payload);
      return REQUESTED;
    }).then((ok) => {
      if (!ok) return;
      setInputKey((k) => k + 1);
      setRows([]);
      setNote("");
    });
  }

  return (
    <div className="max-w-3xl space-y-3 text-sm">
      <TableInput key={inputKey} columns={LEGACY_COLUMNS} disabled={busy} onRows={setRows} />
      <label className="block">
        근거
        <select className={`${input} ml-1`} value={basis} onChange={(e) => setBasis(e.target.value as LegacyBasis)}>
          {BASES.map((b) => <option key={b} value={b}>{BASIS_LABELS[b]}</option>)}
        </select>
      </label>
      <label className="block">
        메모(선택, 200자까지)
        <input className={`${input} ml-1 w-80`} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        <span className="mt-1 block text-xs text-amber-700">학생 이름·학번은 적지 마세요. 요청 기록에 남습니다.</span>
      </label>
      {preview && (
        <section aria-label="미리보기" className="space-y-2 rounded border border-slate-200 bg-white p-3">
          <p>
            {preview.rows.length}명 · 합계 {formatWon(sum)}
          </p>
          {preview.mismatches.length > 0 && (
            <div role="status" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
              <p className="font-medium">
                학번 기준 회비와 다른 금액이 {preview.mismatches.length}건 있습니다. 부분 납부·초과 납부·조정이라면 그대로 요청할 수 있습니다.
              </p>
              <PreviewList
                title="학번 기준 불일치 내역"
                items={preview.mismatches.map(({ student: s, amount: amt, due, diff }) =>
                  due == null
                    ? `${s.student_no} ${s.name} (${cohortLabel(s.cohort)}) · 입력 ${formatWon(amt)} (회비 기준 없음)`
                    : `${s.student_no} ${s.name} (${cohortLabel(s.cohort)}) · 입력 ${formatWon(amt)} / 기준 ${formatWon(due)} (${diff! > 0 ? "+" : "−"}${formatWon(Math.abs(diff!))})`,
                )}
              />
            </div>
          )}
          <Problems errors={preview.errors} />
          <button type="button" className={primary} disabled={busy || preview.errors.length > 0} onClick={submit}>
            변경 요청
          </button>
        </section>
      )}
    </div>
  );
}
