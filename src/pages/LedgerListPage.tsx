import { useEffect, useState } from "react";
import { Ban, History, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import { buttonClass } from "../components/ui/Button";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Select from "../components/ui/Select";
import { Table, Td, Th } from "../components/ui/Table";
import { STATUS_TONES } from "../components/statusTones";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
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
  const { year, organization, readOnlyReason } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const navigate = useNavigate();
  const evidence = useEvidenceNeeded(ctx);
  const deposits = useDepositReview(ctx);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [eventId, setEventId] = useState("");
  const [status, setStatus] = useState("");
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
  if (!data) return <p className="text-sm text-ink-muted">불러오는 중…</p>;

  const names = new Map(data.categories.map((c) => [c.id, c.name]));
  const eventNames = new Map(data.events.map((e) => [e.id, e.name]));
  const badRange = from !== "" && to !== "" && from > to;
  const needle = query.trim().toLowerCase();
  const shown = data.rows.filter((t) => {
    // A 전년도 정정 row is dated before the year: it counts from the first day, as in the settlement
    const day = t.occurred_on < year.starts_on ? year.starts_on : t.occurred_on;
    return (
      (!kind || t.kind === kind) && (!categoryId || t.category_id === Number(categoryId)) &&
      (!eventId || t.event_id === Number(eventId)) && (!status || t.status === status) &&
      t.summary.toLowerCase().includes(needle) &&
      (badRange || ((!from || day >= from) && (!to || day <= to)))
    );
  });
  // The rows that count in the balance, the same condition as the ledger_entries view
  const counts = (t: Transaction) => t.status === "approved" && t.action === "record";
  const entries = data.rows.filter(counts);
  const summed = shown.filter((t) => counts(t) && t.kind !== "carryover");
  const sums = ledgerTotals(summed);
  const link = buttonClass("secondary", "sm");

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title="장부"
        actions={
          <>
            <Link to="/ledger/budget" className={link}>예산</Link>
            <Link to="/ledger/events" className={link}>행사</Link>
            <Link to="/ledger/settlement" className={link}>결산</Link>
            <Link to="/ledger/closing" className={link}>연도 마감</Link>
            {/* Bank rows and the roster's fees are read by the same officers (can_read_roster) */}
            {ctx.canReadRoster && (
              <Link to="/ledger/bank" className={link}>
                은행 대조
                {evidence != null && evidence > 0 && <Badge tone="danger" aria-label={`증빙 필요 ${evidence}건`}>증빙 {evidence}</Badge>}
                {deposits != null && deposits > 0 && <Badge tone="warning" aria-label={`입금 확인 필요 ${deposits}건`}>입금 {deposits}</Badge>}
              </Link>
            )}
            {ctx.canReadRoster && <Link to="/ledger/fees" className={link}>회비 설정</Link>}
            {!readOnlyReason && (
              <Link to="/ledger/new" className={`${buttonClass("primary")} unfurl max-sm:order-first`}>
                <Plus className="h-4 w-4" aria-hidden /> 거래 작성
              </Link>
            )}
          </>
        }
      />
      <BalanceSummary totals={ledgerTotals(entries)} />
      <Card className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <FormField label="종류">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">종류 전체</option>
              {Object.entries(KIND_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="항목">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">항목 전체</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="행사">
            <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
              <option value="">행사 전체</option>
              {data.events.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="상태">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">상태 전체</option>
              {Object.entries(STATUS_LABELS).map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </Select>
          </FormField>
          <FormField label="적요 검색" className="col-span-2">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} />
          </FormField>
          <FormField label="시작일">
            <Input type="date" value={from} min={year.starts_on} max={year.ends_on} onChange={(e) => setFrom(e.target.value)} />
          </FormField>
          <FormField label="종료일" error={badRange ? "종료일이 시작일보다 앞서 날짜 조건은 적용하지 않았습니다." : null}>
            <Input type="date" value={to} min={year.starts_on} max={year.ends_on} onChange={(e) => setTo(e.target.value)} />
          </FormField>
        </div>
        {/* Sums under a range that is not applied would read as that range's */}
        {!badRange && (
          <div role="group" aria-label="검색 결과 합계" className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-t border-slate-200/80 pt-3 text-sm">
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
      <Table className="whitespace-nowrap" aria-label="거래 목록">
        <thead>
          <tr>
            <Th numeric>날짜</Th>
            {/* On a phone these three stand under the summary, so that 적요 and 금액 are in view */}
            <Th className="max-sm:hidden">종류</Th>
            <Th className="max-sm:hidden">항목</Th>
            <Th className="max-sm:hidden">행사</Th>
            <Th>적요</Th>
            <Th numeric>금액</Th>
            <Th>상태</Th>
          </tr>
        </thead>
        <tbody>
          {shown.map((t) => {
            const superseded = t.status === "replaced" || t.status === "voided";
            const muted = superseded || t.status === "cancelled" || t.status === "rejected";
            const category = t.category_id == null ? "" : (names.get(t.category_id) ?? "");
            const event = t.event_id == null ? "" : (eventNames.get(t.event_id) ?? "");
            const StatusIcon = t.status === "replaced" ? History : Ban;
            return (
              <tr key={t.id} onClick={() => navigate(`/ledger/${t.id}`)} className={`cursor-pointer ${muted ? "text-ink-muted" : ""}`}>
                {/* The row click is for the mouse; the link is what the keyboard, screen readers and "open in new tab" use */}
                <Td numeric>
                  <Link to={`/ledger/${t.id}`} onClick={(e) => e.stopPropagation()} className="focus-ring rounded underline">{t.occurred_on}</Link>
                </Td>
                <Td className="max-sm:hidden">{KIND_LABELS[t.kind]}</Td>
                <Td className="max-sm:hidden">{category}</Td>
                <Td className="max-sm:hidden">{event}</Td>
                <Td className="min-w-28 whitespace-normal sm:min-w-40">
                  <span className={superseded ? "line-through" : ""}>{t.summary}</span>
                  <span className="block text-xs text-ink-muted sm:hidden">{[KIND_LABELS[t.kind], category, event].filter(Boolean).join(" · ")}</span>
                </Td>
                <Td numeric className={`${superseded ? "line-through" : ""} ${muted ? "" : t.kind === "expense" ? "text-expense" : t.kind === "income" ? "text-income" : ""}`}>
                  {formatWon(t.amount)}
                </Td>
                <Td>
                  <span className="flex gap-1">
                    <Badge tone={STATUS_TONES[t.status]} className={superseded ? "border border-slate-300" : ""}>
                      {superseded && <StatusIcon className="mr-1 inline h-3 w-3" aria-hidden />}
                      {STATUS_LABELS[t.status]}
                    </Badge>
                    {t.prior_year_correction && <Badge tone="warning">전년도 정정</Badge>}
                    {t.duplicate_suspect && <Badge tone="danger">중복 의심</Badge>}
                    {t.evidence_path && <Badge>증빙</Badge>}
                  </span>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {shown.length === 0 &&
        (data.rows.length > 0 ? (
          <EmptyState title="조건에 맞는 거래가 없습니다." />
        ) : (
          <EmptyState title="아직 거래가 없습니다." description={readOnlyReason ? undefined : "'거래 작성'으로 첫 거래를 적어 주세요."} />
        ))}
    </div>
  );
}
