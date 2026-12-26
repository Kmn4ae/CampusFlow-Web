import { GripVertical } from "lucide-react";
import { useEffect, useState, type DragEvent, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import OfficersPanel from "../components/OfficersPanel";
import { notify } from "../components/Toast";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import { Table, Td, Th } from "../components/ui/Table";
import Tabs from "../components/ui/Tabs";
import { ledgerErrorMessage, listCategories, listEvents, reorderCategories, requestChange } from "../lib/db/ledger";
import { isBlankReason, permissionLabel } from "../lib/ledgerFormat";
import { middleY, useFlipList } from "../lib/motion";
import type { Category, ChangeRequestKind, LedgerEvent } from "../types/ledger";
import { REQUESTED } from "../components/FeeTabs";
import type { OrgContextValue } from "../types/org";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
}

// One "current value + 변경 요청" row of the settings list. Keyed by the current value so an applied change resets the input.
function SettingRow(props: {
  label: string;
  current: string;
  writable: boolean;
  busy: boolean;
  number?: boolean;
  unit?: string;
  onRequest(value: string): Promise<boolean>;
}) {
  const [value, setValue] = useState(props.current);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void props.onRequest(value);
  };
  return (
    <>
      <dt className="text-ink-muted">{props.label}</dt>
      <dd className="mb-2 min-w-0 sm:mb-0">
        <span className="mr-3 break-words">{props.current ? `${props.current}${props.unit ?? ""}` : "없음"}</span>
        {props.writable && (
          <form aria-label={props.label} onSubmit={submit} className="mt-1 flex items-center gap-2">
            <Input
              aria-label={`새 ${props.label}`}
              className="min-w-0 max-w-xs"
              type={props.number ? "number" : "text"}
              min={props.number ? 1 : undefined}
              max={props.number ? 14 : undefined}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            {props.unit && <span className="text-ink-muted">{props.unit}</span>}
            <Button type="submit" size="sm" disabled={props.busy || value === props.current}>변경 요청</Button>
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
  // The order a drop would give now: the rows make way while the item is dragged. null = the saved order.
  const [preview, setPreview] = useState<number[] | null>(null);
  const items = preview ? [...props.items].sort((a, b) => preview.indexOf(a.id) - preview.indexOf(b.id)) : props.items;
  const list = useFlipList<HTMLUListElement>(items.map((i) => i.id).join());
  // The dragged item takes the place of the row under the mouse once the mouse has passed that row's middle: rows of
  // unequal height would otherwise swap back and forth under a mouse that stands still.
  const over = (e: DragEvent<HTMLLIElement>, target: number) => {
    if (!canDrag || dragged == null) return;
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(dragged);
    const to = ids.indexOf(target);
    const middle = middleY(e.currentTarget);
    if (from === to || (from < to ? e.clientY < middle : e.clientY > middle)) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragged);
    setPreview(ids);
  };
  const drop = () => {
    const ids = items.map((i) => i.id); // not `preview`: the list may have been read again on the way
    if (canDrag && ids.some((id, at) => id !== props.items[at].id)) props.onReorder?.(ids);
    letGo();
  };
  // Also after a drop outside the list or Esc: the rows glide back to the saved order
  const letGo = () => {
    setDragged(null);
    setPreview(null);
  };
  // Firefox may send no dragend for a row that was moved on the way (bugzilla.mozilla.org/460801). No pointer event
  // comes during a drag, so the first one means that it is over.
  useEffect(() => {
    if (dragged == null) return;
    window.addEventListener("pointermove", letGo);
    return () => window.removeEventListener("pointermove", letGo);
  }, [dragged]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await props.onAdd(name.trim())) setName("");
  };
  return (
    <Card as="section" aria-label={props.title} className="space-y-3">
      <h3 className="text-base font-semibold text-ink">{props.title}</h3>
      <ul
        ref={list}
        className="divide-y divide-surface-muted text-sm"
        // Dropped on the list, not on a row: while the rows glide there are gaps between them
        onDragOver={(e) => canDrag && dragged != null && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          drop();
        }}
      >
        {items.map((i) => {
          // 학생회비·행사 참가비·환불 hold the student links: the DB refuses to hide them
          const builtIn = !!(i.student_fee || i.event_fee || i.student_refund);
          const locked = builtIn && !i.hidden;
          return (
            <li
              key={i.id}
              className={`flex items-center gap-2 py-2 ${preview && dragged === i.id ? "bg-brand-soft" : ""}`}
              draggable={canDrag}
              onDragStart={(e) => {
                e.dataTransfer?.setData("text/plain", String(i.id)); // Firefox starts a drag only with data set
                setDragged(i.id);
              }}
              onDragOver={(e) => over(e, i.id)}
              onDragEnd={letGo}
            >
              {canDrag && <GripVertical className="hidden h-4 w-4 shrink-0 cursor-grab text-ink-subtle md:block" aria-hidden />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={`break-words ${i.hidden ? "text-ink-subtle" : "text-ink"}`}>{i.name}</span>
                  {i.hidden && <span className="text-xs text-ink-muted">(숨김)</span>}
                  {builtIn && <Badge>기본 항목</Badge>}
                </div>
                {props.writable && locked && <p className="text-xs text-ink-muted">납부·환불 기록과 연결되어 숨길 수 없습니다</p>}
              </div>
              {/* a fixed slot: the buttons of every row share one right edge */}
              {props.writable && (
                <div className="flex w-24 shrink-0 justify-end">
                  {!locked && (
                    <Button size="sm" disabled={props.busy} onClick={() => props.onToggle(i.id, i.hidden)}>
                      {i.hidden ? "다시 보이기" : "숨기기"}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {props.writable && props.onReorder && <p className="text-xs text-ink-muted md:hidden">순서 변경은 PC 버전에서 해 주세요.</p>}
      {props.writable && (
        <form onSubmit={(e) => void submit(e)} className="flex items-end gap-2">
          <FormField label={`${props.title} 이름`} className="min-w-0 max-w-xs flex-1">
            <Input value={name} disabled={props.busy} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <Button type="submit" disabled={props.busy || isBlankReason(name)}>추가 요청</Button>
        </form>
      )}
    </Card>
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
  // Once opened it stays under the other tabs: an invite link that was just made can be read nowhere else
  const [officersOpened, setOfficersOpened] = useState(false);
  if (tab === "officers" && !officersOpened) setOfficersOpened(true);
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
  if (!organization) return <p className="text-sm text-ink-muted">선택된 학과가 없습니다.</p>;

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
    <div className="space-y-6 break-words break-keep">
      <PageHeader title="설정" />
      <Tabs label="설정" tabs={TABS.map(([id, label]) => ({ id, label }))} value={tab} onChange={setTab} idPrefix="tab-" panelId="settings-panel" />
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      <div role="tabpanel" id="settings-panel" aria-labelledby={`tab-${tab}`}>
        {tab === "basic" && (
          <Card>
            <dl className="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <SettingRow key={`n${organization.id}:${yearId}:${organization.name}`} label="조직명" current={organization.name} {...row}
                onRequest={(name) => ask("org_name", { name: name.trim() })} />
              <dt className="text-ink-muted">학과 영문 식별자</dt>
              <dd className="mb-2 min-w-0 sm:mb-0">
                <span className="break-all">{organization.slug}</span>
                <p className="text-xs text-ink-muted">운영자가 정한 값이며 바꿀 수 없습니다</p>
              </dd>
              <dt className="text-ink-muted">회계연도 시작월</dt>
              <dd className="mb-2 sm:mb-0">{organization.fiscal_start_month}월</dd>
              <SettingRow key={`d${organization.id}:${yearId}:${organization.overdue_days}`} label="지연 기준 일수" number unit="일" current={String(organization.overdue_days)} {...row}
                onRequest={(days) => ask("overdue_days", { days: Number(days) })} />
              {year && (
                <SettingRow key={`c${year.id}${year.cabinet_name}`} label="집행부 이름" current={year.cabinet_name} {...row}
                  onRequest={(name) => ask("cabinet_name", { name: name.trim() })} />
              )}
            </dl>
          </Card>
        )}
        {tab === "items" &&
          (error ? (
            <Alert tone="danger" role="alert">{error}</Alert>
          ) : !data ? (
            year && <p className="text-sm text-ink-muted">불러오는 중…</p>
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
        {officersOpened && (
          <div hidden={tab !== "officers"} className="space-y-6">
            <OfficersPanel ctx={ctx} shown={tab === "officers"} />
            <section aria-label="역할" className="space-y-3">
              <h3 className="text-base font-semibold text-ink">역할</h3>
              <Table>
                <thead>
                  <tr>
                    <Th>역할</Th>
                    <Th>권한</Th>
                  </tr>
                </thead>
                <tbody>
                  {roles.map((r) => (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap">{r.name}</Td>
                      <Td>{permissionLabel(r)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
