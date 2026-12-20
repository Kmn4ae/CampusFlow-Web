import { GripVertical } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import OfficersPanel from "../components/OfficersPanel";
import { notify } from "../components/Toast";
import { ledgerErrorMessage, listCategories, listEvents, reorderCategories, requestChange } from "../lib/db/ledger";
import { isBlankReason, permissionLabel } from "../lib/ledgerFormat";
import type { Category, ChangeRequestKind, LedgerEvent } from "../types/ledger";
import { REQUESTED } from "../components/FeeTabs";
import type { OrgContextValue } from "../types/org";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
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
  items: { id: number; name: string; hidden: boolean; student_fee?: boolean; event_fee?: boolean; student_refund?: boolean }[];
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
            {/* 학생회비·행사 참가비·환불 hold the student links: the DB refuses to hide them */}
            {props.writable && !((i.student_fee || i.event_fee || i.student_refund) && !i.hidden) && (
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

const TABS = [
  ["basic", "기본 설정"],
  ["items", "항목·행사"],
  ["officers", "임원·역할"],
] as const;
type Tab = (typeof TABS)[number][0];

export default function SettingsPage({ ctx }: { ctx: OrgContextValue }) {
  const { organization, roles, year } = ctx;
  const location = useLocation();
  const [tab, setTab] = useState<Tab>(location.hash === "#officers" ? "officers" : "basic");
  // Links to /settings#officers (the old 임원 address) open that tab, also when this page is already showing
  useEffect(() => {
    if (location.hash === "#officers") setTab("officers");
  }, [location.hash, location.key]);
  const orgId = organization?.id;
  const yearId = year?.id;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (orgId == null || yearId == null) return;
    let stale = false;
    setError(null);
    Promise.all([listCategories(orgId), listEvents(yearId)]).then(
      ([categories, events]) => !stale && setData({ categories, events }),
      () => !stale && setError("설정 정보를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [orgId, yearId, tick]);

  // Org or year changed: drop the previous rows so their buttons cannot act on the new scope.
  useEffect(() => {
    setData(null);
    setActionError(null);
  }, [orgId, yearId]);

  // The change requests moved to 승인 요청: old links to /settings#requests land there
  if (location.hash === "#requests") return <Navigate to="/inbox" replace />;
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
      return REQUESTED;
    });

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
        {tab === "items" &&
          (error ? (
            <p role="alert" className="text-red-600">{error}</p>
          ) : !data ? (
            year && <p className="text-slate-500">불러오는 중…</p>
          ) : (
            <div className="space-y-6">
              {catList("income", "수입 항목")}
              {catList("expense", "지출 항목")}
              <ItemList
                title={`${year?.year}년 행사`}
                items={data.events}
                {...row}
                onAdd={(name) => ask("event_add", { name })}
                onToggle={(id, hidden) => void ask(hidden ? "event_show" : "event_hide", { id })}
              />
            </div>
          ))}
        {tab === "officers" && (
          <div className="space-y-6">
            <OfficersPanel ctx={ctx} />
            <section aria-label="역할">
              <h3 className="mb-2 font-medium text-slate-900">역할</h3>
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
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
