import { useEffect, useId, useState } from "react";
import { Ban, History } from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
import NewEntryButton from "../components/NewEntryButton";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Select from "../components/ui/Select";
import Skeleton, { SkeletonScreen } from "../components/ui/Skeleton";
import { Table, Td, Th } from "../components/ui/Table";
import { STATUS_TONES } from "../components/statusTones";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { listCategories, listEvents, listTransactions } from "../lib/db/ledger";
import { KIND_LABELS, STATUS_LABELS, formatWon, ledgerTotals } from "../lib/ledgerFormat";
import type { Category, LedgerEvent, Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

interface Loaded {
  rows: Transaction[];
  categories: Category[];
  events: LedgerEvent[];
}

export default function LedgerListPage({ ctx }: { ctx: OrgContextValue }) {
  const { search, key } = useLocation();
  // An address with filters (/ledger?status=rejected&mine=1, from the alerts) starts the list anew, also when it is already showing
  return <LedgerList key={search && key} ctx={ctx} />;
}

function LedgerList({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization, readOnlyReason } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const navigate = useNavigate();
  const frozen = useFrozenYear(ctx) !== null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [eventId, setEventId] = useState("");
  const [search] = useSearchParams();
  const asked = search.get("status") ?? "";
  const [status, setStatus] = useState(Object.hasOwn(STATUS_LABELS, asked) ? asked : "");
  const [mine, setMine] = useState(search.get("mine") === "1");
  const mineId = useId();
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  // Category ids belong to one organization: a filter kept across organizations would hide every row
  useEffect(() => setCategoryId(""), [orgId]);
  useEffect(() => setEventId(""), [yearId]); // events belong to one year
  useEffect(() => {
    setFrom("");
    setTo("");
  }, [yearId]); // dates belong to one year too

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setData(null);
    setError(null);
    Promise.all([listTransactions(yearId), listCategories(orgId), listEvents(yearId)]).then(
      ([rows, categories, events]) => !stale && setData({ rows, categories, events }),
      () => !stale && setError("장부를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId]);

  if (!year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;
  if (error) return <Alert tone="danger" role="alert">{error}</Alert>;
  const header = <PageHeader title="장부" actions={<NewEntryButton ctx={ctx} frozen={frozen} />} />;
  if (!data) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonScreen className="space-y-6">
          <Skeleton className="h-34 lg:h-17" />
          <Skeleton className="h-68 lg:h-34" />
          <Skeleton className="h-96" />
        </SkeletonScreen>
      </div>
    );
  }

  const names = new Map(data.categories.map((c) => [c.id, c.name]));
  const eventNames = new Map(data.events.map((e) => [e.id, e.name]));
  const badRange = from !== "" && to !== "" && from > to;
  const needle = query.trim().toLowerCase();
  const shown = data.rows.filter((t) => {
    // A 전년도 정정 row is dated before the year: it counts from the first day, as in the settlement
    const day = t.occurred_on < year.starts_on ? year.starts_on : t.occurred_on;
    return (
      (!kind || t.kind === kind) && (!categoryId || t.category_id === Number(categoryId)) &&
      (!eventId || t.event_id === Number(eventId)) && (!status || t.status === status) && (!mine || t.author_id === ctx.userId) &&
      t.summary.toLowerCase().includes(needle) &&
      (badRange || ((!from || day >= from) && (!to || day <= to)))
    );
  });
  // The rows that count in the balance, the same condition as the ledger_entries view
  const counts = (t: Transaction) => t.status === "approved" && t.action === "record";
  const entries = data.rows.filter(counts);
  const summed = shown.filter((t) => counts(t) && t.kind !== "carryover");
  const sums = ledgerTotals(summed);

  return (
    <div className="space-y-6 break-words break-keep">
      {header}
      <BalanceSummary totals={ledgerTotals(entries)} />
      <Card padded={false}>
        <div className="grid grid-cols-2 gap-2 p-3 lg:grid-cols-[1fr_repeat(4,8rem)]">
          <FormField label="적요 검색" labelAt="hidden" className="max-lg:col-span-2">
            <Input placeholder="적요 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
          </FormField>
          <FormField label="종류" labelAt="hidden">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">종류 전체</option>
              {Object.entries(KIND_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="항목" labelAt="hidden">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">항목 전체</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="행사" labelAt="hidden">
            <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
              <option value="">행사 전체</option>
              {data.events.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="상태" labelAt="hidden">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">상태 전체</option>
              {Object.entries(STATUS_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </Select>
          </FormField>
          <div className="col-span-full grid grid-cols-2 gap-x-2 gap-y-3 max-sm:pt-1 sm:flex sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-2">
            <FormField label="시작일" labelAt="side">
              <Input type="date" className="sm:w-40" value={from} min={year.starts_on} max={year.ends_on} onChange={(e) => setFrom(e.target.value)} />
            </FormField>
            <FormField label="종료일" labelAt="side" error={badRange ? "종료일이 시작일보다 앞서 날짜 조건은 적용하지 않았습니다." : null}>
              <Input type="date" className="sm:w-40" value={to} min={year.starts_on} max={year.ends_on} onChange={(e) => setTo(e.target.value)} />
            </FormField>
            <label className="col-span-2 flex w-fit items-center gap-2 text-sm text-ink">
              <input type="checkbox" id={mineId} name={mineId} className="h-4 w-4 accent-brand" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              내가 작성한 거래만
            </label>
          </div>
        </div>
        {/* Sums under a range that is not applied would read as that range's */}
        {!badRange && (
          <div role="group" aria-label="검색 결과 합계" className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-b-lg border-t border-line bg-surface px-3 py-2 text-sm">
            <p className="text-ink-muted tabular-nums">검색 결과 {shown.length}건 · 이월금을 뺀 승인 {summed.length}건 합계</p>
            <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
              {([["수입", sums.income, "text-income"], ["지출", sums.expense, "text-expense"], ["순액", sums.income - sums.expense, "text-ink"]] as const).map(
                ([label, value, color]) => (
                  <div key={label} className="flex gap-1.5">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className={`font-semibold ${color}`}>{formatWon(value)}</dd>
                  </div>
                ),
              )}
            </dl>
          </div>
        )}
      </Card>
      {shown.length > 0 ? (
        <Table className="whitespace-nowrap" aria-label="거래 목록">
          <thead>
            <tr>
              <Th numeric className="w-px">날짜</Th>
              {/* On a phone these and 상태 stand under the summary, so that nothing is off to the side */}
              <Th className="max-sm:hidden">종류</Th>
              <Th className="max-sm:hidden">항목</Th>
              <Th className="max-sm:hidden">행사</Th>
              <Th>적요</Th>
              <Th numeric>금액</Th>
              <Th className="max-sm:hidden">상태</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const superseded = t.status === "replaced" || t.status === "voided";
              const muted = superseded || t.status === "cancelled" || t.status === "rejected";
              const category = t.category_id == null ? "" : (names.get(t.category_id) ?? "");
              const event = t.event_id == null ? "" : (eventNames.get(t.event_id) ?? "");
              const StatusIcon = t.status === "replaced" ? History : Ban;
              const badges = (
                <>
                  <Badge tone={STATUS_TONES[t.status]}>
                    {superseded && <StatusIcon className="mr-1 inline h-3 w-3" aria-hidden />}
                    {STATUS_LABELS[t.status]}
                  </Badge>
                  {t.prior_year_correction && <Badge tone="warning">전년도 정정</Badge>}
                  {t.duplicate_suspect && <Badge tone="danger">중복 의심</Badge>}
                  {t.evidence_path && <Badge>증빙</Badge>}
                </>
              );
              return (
                <tr key={t.id} onClick={() => navigate(`/ledger/${t.id}`)} className={`cursor-pointer ${muted ? "text-ink-muted" : ""}`}>
                  {/* The row click is for the mouse; the link is what the keyboard, screen readers and "open in new tab" use */}
                  <Td numeric>
                    <Link to={`/ledger/${t.id}`} onClick={(e) => e.stopPropagation()} className="focus-ring rounded underline decoration-line-strong/60 underline-offset-4">{t.occurred_on}</Link>
                  </Td>
                  <Td className="max-sm:hidden">{KIND_LABELS[t.kind]}</Td>
                  <Td className="max-sm:hidden">{category}</Td>
                  <Td className="max-sm:hidden">{event}</Td>
                  <Td className="min-w-28 whitespace-normal sm:min-w-40">
                    <span className={superseded ? "line-through" : ""}>{t.summary}</span>
                    <span className="block text-xs text-ink-muted sm:hidden">{[KIND_LABELS[t.kind], category, event].filter(Boolean).join("\u00a0· ")}</span>
                    <span className="mt-1 flex flex-wrap gap-1 sm:hidden">{badges}</span>
                  </Td>
                  <Td numeric className={`${superseded ? "line-through" : ""} ${muted ? "" : t.kind === "expense" ? "text-expense" : t.kind === "income" ? "text-income" : ""}`}>
                    {formatWon(t.amount)}
                  </Td>
                  <Td className="max-sm:hidden">
                    <span className="flex gap-1">{badges}</span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <Card>
          {data.rows.length > 0 ? (
            <EmptyState title="조건에 맞는 거래가 없습니다." />
          ) : (
            <EmptyState title="아직 거래가 없습니다." description={readOnlyReason || frozen ? undefined : "'거래 작성'으로 첫 거래를 적어 주세요."} />
          )}
        </Card>
      )}
    </div>
  );
}
