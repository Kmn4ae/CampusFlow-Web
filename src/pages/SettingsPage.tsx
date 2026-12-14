import { GripVertical } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import { notify } from "../components/Toast";
import {
  cancelRequest,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  listRequests,
  rejectRequest,
  reorderCategories,
  requestActions,
  requestChange,
  requestStudentNames,
  signRequest,
} from "../lib/db/ledger";
import { BASIS_LABELS } from "../lib/fees";
import { REQUEST_ACTION_LABELS, REQUEST_STATUS_LABELS, describeRequest, formatWon, isBlankReason, permissionLabel } from "../lib/ledgerFormat";
import type { Category, ChangeRequest, ChangeRequestKind, LedgerEvent, LegacyBasis, RequestAction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
  requests: ChangeRequest[];
  names: Map<string, string>;
  actions: Map<number, RequestAction[]>;
  students: Map<number, string>; // "이름(학번)" for student requests; empty without roster access
}

const btn = "rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";

// One "current value + 변경 요청" row of the settings list. Keyed by the current value so an applied change resets the input.
function SettingRow(props: {
  label: string;
  current: string;
  writable: boolean;
  busy: boolean;
  number?: boolean;
  onRequest(value: string): Promise<boolean>;
}) {
  const [value, setValue] = useState(props.current);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void props.onRequest(value);
  };
  return (
    <>
      <dt className="text-slate-500">{props.label}</dt>
      <dd>
        <span className="mr-3">{props.current || "없음"}</span>
        {props.writable && (
          <form aria-label={props.label} onSubmit={submit} className="mt-1 flex gap-2">
            <input
              aria-label={`새 ${props.label}`}
              className={input}
              type={props.number ? "number" : "text"}
              min={props.number ? 1 : undefined}
              max={props.number ? 14 : undefined}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <button type="submit" className={btn} disabled={props.busy || value === props.current}>변경 요청</button>
          </form>
        )}
      </dd>
    </>
  );
}

// Categories (per kind) and events share this list: names, 숨김 mark, hide/show and add requests.
// Categories also reorder by dragging (mouse only: phones are told to use the PC version).
function ItemList(props: {
  title: string;
  items: { id: number; name: string; hidden: boolean; student_fee?: boolean }[];
  writable: boolean;
  busy: boolean;
  onAdd(name: string): Promise<boolean>;
  onToggle(id: number, hidden: boolean): void;
  onReorder?(ids: number[]): void;
}) {
  const [name, setName] = useState("");
  const [dragged, setDragged] = useState<number | null>(null);
  const canDrag = props.writable && !props.busy && props.onReorder != null;
  // The dragged item takes the drop target's place; the rest keep their order.
  const drop = (target: number) => {
    if (!canDrag || dragged == null || dragged === target) return;
    const ids = props.items.map((i) => i.id).filter((id) => id !== dragged);
    ids.splice(props.items.findIndex((i) => i.id === target), 0, dragged);
    props.onReorder?.(ids);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await props.onAdd(name.trim())) setName("");
  };
  return (
    <section aria-label={props.title}>
      <h4 className="mb-1 text-sm font-medium text-slate-900">{props.title}</h4>
      <ul className="space-y-1 text-sm">
        {props.items.map((i) => (
          <li
            key={i.id}
            className="flex items-center gap-2"
            draggable={canDrag}
            onDragStart={(e) => {
              e.dataTransfer?.setData("text/plain", String(i.id)); // Firefox starts a drag only with data set
              setDragged(i.id);
            }}
            onDragOver={(e) => canDrag && dragged != null && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              drop(i.id);
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
          >
            {canDrag && <GripVertical className="hidden h-4 w-4 cursor-grab text-slate-400 md:block" aria-hidden />}
            <span className={i.hidden ? "text-slate-400" : ""}>{i.name}</span>
            {i.hidden && <span className="text-xs text-slate-500">(숨김)</span>}
            {/* 학생회비 holds the student links: the DB refuses to hide it */}
            {props.writable && !(i.student_fee && !i.hidden) && (
              <button type="button" className={btn} disabled={props.busy} onClick={() => props.onToggle(i.id, i.hidden)}>
                {i.hidden ? "다시 보이기" : "숨기기"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {props.writable && props.onReorder && <p className="mt-1 text-xs text-slate-500 md:hidden">순서 변경은 PC 버전에서 해 주세요.</p>}
      {props.writable && (
        <form onSubmit={(e) => void submit(e)} className="mt-2 flex gap-2">
          <input aria-label={`${props.title} 이름`} className={input} value={name} disabled={props.busy} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className={btn} disabled={props.busy || isBlankReason(name)}>추가 요청</button>
        </form>
      )}
    </section>
  );
}

function LegacyDetails({ payload, students }: { payload: Record<string, unknown>; students: Map<number, string> }) {
  const rows = Array.isArray(payload.rows)
    ? (payload.rows as { student_id?: unknown; amount?: unknown; basis?: unknown }[])
    : [];
  const note = typeof payload.note === "string" && payload.note.trim() ? payload.note.trim() : "";
  if (rows.length === 0 && !note) return null;
  return (
    <details className="mt-1 text-xs text-slate-700">
      <summary className="cursor-pointer text-slate-600 underline">명단 상세 보기 ({rows.length}명)</summary>
      {note && <p className="mt-1 text-slate-600">메모: {note}</p>}
      <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2">
        {rows.map((row, idx) => {
          const sid = Number(row.student_id);
          const who = students.get(sid) ?? `학생 #${sid}`;
          const basis = BASIS_LABELS[row.basis as LegacyBasis] ?? String(row.basis ?? "");
          return (
            <li key={`${sid}-${idx}`} className="flex flex-wrap justify-between gap-2">
              <span>{who}</span>
              <span className="text-slate-600">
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
    <tr className="border-t border-slate-100 align-top">
      <td className="py-1">{r.created_at.slice(0, 10)}</td>
      <td className="py-1">
        {props.text}
        {props.canReadRoster && r.kind === "legacy_payments" && (
          <LegacyDetails payload={r.payload} students={props.students} />
        )}
      </td>
      <td className="py-1">{props.author}</td>
      <td className="py-1">
        {REQUEST_STATUS_LABELS[r.status]}
        {r.rejected_reason && <span className="block text-xs text-red-600">반려 사유: {r.rejected_reason}</span>}
      </td>
      <td className="py-1">
        {actions.includes("reject") && (
          <input aria-label="반려 사유" className={`${input} mr-2`} value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
        <span className="inline-flex gap-1">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              className={btn}
              disabled={props.busy || (a === "reject" && isBlankReason(reason))}
              onClick={() => props.run(a, reason)}
            >
              {REQUEST_ACTION_LABELS[a]}
            </button>
          ))}
        </span>
      </td>
    </tr>
  );
}

const TABS = [
  ["basic", "기본 설정"],
  ["income", "수입 항목"],
  ["expense", "지출 항목"],
  ["events", "행사"],
  ["requests", "변경 요청"],
  ["roles", "역할"],
] as const;
type Tab = (typeof TABS)[number][0];

export default function SettingsPage({ ctx }: { ctx: OrgContextValue }) {
  const { organization, roles, year } = ctx;
  const location = useLocation();
  const [tab, setTab] = useState<Tab>(location.hash === "#requests" ? "requests" : "basic");
  // Links to /settings#requests (승인함, 알림 서랍) open that tab, also when this page is already showing
  useEffect(() => {
    if (location.hash === "#requests") setTab("requests");
  }, [location.hash, location.key]);
  const orgId = organization?.id;
  const yearId = year?.id;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const roster = ctx.canReadRoster;

  useEffect(() => {
    if (orgId == null || yearId == null) return;
    let stale = false;
    setError(null);
    Promise.all([listCategories(orgId), listEvents(yearId), listRequests(yearId)])
      .then(async ([categories, events, { requests, names }]) => {
        const pending = requests.filter((r) => r.status === "confirming" || r.status === "approving");
        const [lists, students] = await Promise.all([
          Promise.all(pending.map((r) => requestActions(r.id))),
          roster ? requestStudentNames(requests) : new Map<number, string>(),
        ]);
        return { categories, events, requests, names, actions: new Map(pending.map((r, i) => [r.id, lists[i]])), students };
      })
      .then(
        (d) => !stale && setData(d),
        () => !stale && setError("설정 정보를 불러오지 못했습니다."),
      );
    return () => {
      stale = true;
    };
  }, [orgId, yearId, tick, roster]);

  // Org or year changed: drop the previous rows so their buttons cannot act on the new scope.
  useEffect(() => {
    setData(null);
    setActionError(null);
  }, [orgId, yearId]);

  if (!organization) return <p className="text-slate-500">선택된 학과가 없습니다.</p>;

  const writable = !ctx.readOnlyReason && year != null;

  // fn resolves to the completion message shown in the toast
  async function act(fn: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    let ok = true;
    try {
      notify(await fn());
      setTick((t) => t + 1);
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
      ok = false;
    }
    setBusy(false);
    return ok;
  }
  const ask = (kind: ChangeRequestKind, payload: Record<string, unknown>) =>
    act(async () => {
      await requestChange(yearId!, kind, payload);
      return "변경 요청을 등록했습니다.";
    });

  function run(r: ChangeRequest, a: RequestAction, reason: string) {
    if (a === "cancel" && !window.confirm("이 요청을 취소할까요?")) return;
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

  // Shown in the new order at once; put back if the save fails, unless the screen has moved on (another org or year).
  function reorder(kind: "income" | "expense", ids: number[]) {
    if (!data) return;
    const before = data;
    const moved = {
      ...data,
      categories: [...data.categories.filter((c) => c.kind !== kind), ...ids.map((id) => data.categories.find((c) => c.id === id)!)],
    };
    setData(moved);
    void act(async () => {
      await reorderCategories(yearId!, kind, ids);
      return "항목 순서가 저장되었습니다.";
    }).then((ok) => !ok && setData((d) => (d === moved ? before : d)));
  }

  const catNames = new Map((data?.categories ?? []).map((c) => [c.id, c.name]));
  const eventNames = new Map((data?.events ?? []).map((e) => [e.id, e.name]));
  const row = { writable, busy };
  const catList = (kind: "income" | "expense", title: string) => (
    <ItemList
      title={title}
      items={(data?.categories ?? []).filter((c) => c.kind === kind)}
      {...row}
      onAdd={(name) => ask("category_add", { kind, name })}
      onToggle={(id, hidden) => void ask(hidden ? "category_show" : "category_hide", { id })}
      onReorder={(ids) => reorder(kind, ids)}
    />
  );

  const waiting = (data?.requests ?? []).filter((r) => r.status === "confirming" || r.status === "approving").length;
  const needsData = tab !== "basic" && tab !== "roles";

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold text-slate-900">설정</h2>
      {/* Tab pattern: one tab in the Tab order; ←/→ (wrapping), Home and End move and select */}
      <div
        role="tablist"
        aria-label="설정"
        className="flex gap-1 overflow-x-auto border-b border-slate-200"
        onKeyDown={(e) => {
          const i = TABS.findIndex(([id]) => id === tab);
          const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
          if (next == null) return;
          e.preventDefault();
          const id = TABS[(next + TABS.length) % TABS.length][0];
          setTab(id);
          document.getElementById(`tab-${id}`)?.focus();
        }}
      >
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            aria-controls="settings-panel"
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              tab === id ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            {label}
            {id === "requests" && waiting > 0 && (
              <span className="ml-1.5 rounded-full bg-red-600 px-1.5 text-xs text-white">{waiting}</span>
            )}
          </button>
        ))}
      </div>
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      <div role="tabpanel" id="settings-panel" aria-labelledby={`tab-${tab}`} className="space-y-3">
        {tab === "basic" && (
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <SettingRow key={`n${organization.id}:${yearId}:${organization.name}`} label="조직명" current={organization.name} {...row}
              onRequest={(name) => ask("org_name", { name: name.trim() })} />
            <dt className="text-slate-500">슬러그</dt>
            <dd>{organization.slug}</dd>
            <dt className="text-slate-500">회계연도 시작월</dt>
            <dd>{organization.fiscal_start_month}월</dd>
            <SettingRow key={`d${organization.id}:${yearId}:${organization.overdue_days}`} label="지연 기준 일수" number current={String(organization.overdue_days)} {...row}
              onRequest={(days) => ask("overdue_days", { days: Number(days) })} />
            {year && (
              <SettingRow key={`c${year.id}${year.cabinet_name}`} label="집행부 이름" current={year.cabinet_name} {...row}
                onRequest={(name) => ask("cabinet_name", { name: name.trim() })} />
            )}
          </dl>
        )}
        {tab === "roles" && (
          <table className="w-full text-left text-sm">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1">역할</th>
                <th className="py-1">권한</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="py-1">{r.name}</td>
                  <td className="py-1">{permissionLabel(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {needsData &&
          (error ? (
            <p role="alert" className="text-red-600">{error}</p>
          ) : !data ? (
            year && <p className="text-slate-500">불러오는 중…</p>
          ) : (
            <>
              {tab === "income" && catList("income", "수입 항목")}
              {tab === "expense" && catList("expense", "지출 항목")}
              {tab === "events" && (
                <ItemList
                  title={`${year?.year}년 행사`}
                  items={data.events}
                  {...row}
                  onAdd={(name) => ask("event_add", { name })}
                  onToggle={(id, hidden) => void ask(hidden ? "event_show" : "event_hide", { id })}
                />
              )}
              {tab === "requests" && (
                <table className="w-full text-left text-sm">
                  <thead className="text-slate-500">
                    <tr>
                      <th className="py-1">날짜</th>
                      <th className="py-1">내용</th>
                      <th className="py-1">작성자</th>
                      <th className="py-1">상태</th>
                      <th className="py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.requests.map((r) => (
                      <RequestRow
                        key={r.id}
                        r={r}
                        text={describeRequest(r, catNames, eventNames, data.students)}
                        author={data.names.get(r.author_id) ?? "이름 미등록"}
                        actions={writable ? (data.actions.get(r.id) ?? []) : []}
                        busy={busy}
                        canReadRoster={roster}
                        students={data.students}
                        run={(a, reason) => run(r, a, reason)}
                      />
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ))}
      </div>
    </div>
  );
}
