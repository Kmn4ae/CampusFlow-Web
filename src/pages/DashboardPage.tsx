import { useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, CircleAlert } from "lucide-react";
import { Link } from "react-router";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import { buttonClass } from "../components/ui/Button";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";
import PageHeader from "../components/ui/PageHeader";
import Skeleton, { SkeletonScreen } from "../components/ui/Skeleton";
import BalanceSummary from "../components/BalanceSummary";
import ExecutionBar from "../components/ExecutionBar";
import NewEntryButton from "../components/NewEntryButton";
import { useBudgetToApprove } from "../hooks/useBudgetToApprove";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { useMyRejected } from "../hooks/useMyRejected";
import { useRosterData } from "../hooks/useRosterData";
import { rosterAlerts } from "../lib/fees";
import LedgerDetail, { LedgerOverview, type Metric } from "../components/LedgerDetail";
import LevelBadge from "../components/LevelBadge";
import { attentionLines, lineLabel, percentText } from "../lib/budget";
import { CLOSING_LABELS, activeClosing, priorClosedYearOf } from "../lib/closing";
import { getBudgetExecution } from "../lib/db/budget";
import { listClosings, listHandoverAcknowledgements } from "../lib/db/closing";
import { listCategories, listLedgerEntries, myInbox, myRequestInbox } from "../lib/db/ledger";
import { formatWon, ledgerTotals } from "../lib/ledgerFormat";
import type { BudgetExecution } from "../types/budget";
import type { Category, LedgerTotals, Transaction } from "../types/ledger";
import { READ_ONLY_LABELS, type FiscalYearStatus, type OrgContextValue } from "../types/org";

const STATUS_LABELS: Record<FiscalYearStatus, string> = { pending: "준비 중", open: "진행 중", closed: "마감" };

/** The head of a card of the dashboard: what it is, and the way to the screen behind it. */
function CardHead({ title, to, link }: { title: string; to?: string; link?: string }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-2 border-b border-line px-4 py-1 sm:px-5">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {to && <Link to={to} className={`${buttonClass("ghost", "sm")} -mr-3`}>{link} <ChevronRight className="h-4 w-4" aria-hidden /></Link>}
    </div>
  );
}

export default function DashboardPage({ ctx }: { ctx: OrgContextValue }) {
  const { organization, year, readOnlyReason } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const [ledger, setLedger] = useState<{
    totals: LedgerTotals;
    inbox: number;
    entries: Transaction[];
    categories: Category[];
  } | null>(null);
  const [ledgerError, setLedgerError] = useState(false);
  const [metric, setMetric] = useState<Metric | null>(null); // the amount whose charts are open; null = the overview
  // The approved budget's execution of this year (exec null: none, or it could not be read: the card is simply absent).
  // Kept with its year so another year never shows it, not even for the render before the effect runs.
  const [budget, setBudget] = useState<{ yearId: number; exec: BudgetExecution | null } | null>(null);
  const frozen = useFrozenYear(ctx) !== null;
  const roster = ctx.canReadRoster;
  const evidence = useEvidenceNeeded(ctx); // 증빙 필요: withdrawals with no paired transaction
  const deposits = useDepositReview(ctx); // 입금 확인 필요: student deposits that need a look
  const rejected = useMyRejected(ctx);
  const budgetWaits = useBudgetToApprove(ctx) && !frozen;
  // The roster is organization-wide (a student pays once) and loads apart from the ledger, so a failure on either
  // side leaves the other alone. Nothing is loaded without roster access.
  const { data: rosterData, fees, error: rosterError } = useRosterData(ctx);
  const alerts = rosterData ? rosterAlerts(rosterData.students, fees) : null;

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setLedger(null);
    setLedgerError(false);
    setMetric(null);
    Promise.all([listLedgerEntries(yearId), myInbox(yearId), myRequestInbox(yearId), listCategories(orgId)]).then(
      ([entries, inbox, requests, categories]) =>
        !stale && setLedger({ totals: ledgerTotals(entries), inbox: inbox.length + requests.length, entries, categories }),
      () => !stale && setLedgerError(true),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId]);

  useEffect(() => {
    setBudget(null);
    if (yearId == null) return;
    let stale = false;
    Promise.resolve(getBudgetExecution(yearId)).then(
      (exec) => !stale && setBudget({ yearId, exec }),
      () => !stale && setBudget({ yearId, exec: null }),
    );
    return () => {
      stale = true;
    };
  }, [yearId]);

  // 인수인계 확인: the officer of a pending or open year who has not confirmed the closing of the year before. A failed read
  // says nothing. Kept with its year, like the budget.
  const prior = year && year.status !== "closed" && ctx.myRoles.length > 0 ? priorClosedYearOf(ctx.years, year) : null;
  const priorId = prior?.id;
  const [handover, setHandover] = useState<{ yearId: number } | null>(null);
  useEffect(() => {
    setHandover(null);
    if (yearId == null || priorId == null) return;
    let stale = false;
    (async () => {
      const closing = activeClosing((await listClosings(priorId)).closings);
      if (closing?.status !== "closed") return;
      const { acks } = await listHandoverAcknowledgements(closing.id);
      if (!stale && !acks.some((a) => a.user_id === ctx.userId)) setHandover({ yearId });
    })().catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [yearId, priorId, ctx.userId]);

  if (!organization || !year) return <p className="text-sm text-ink-muted">선택된 조직 또는 회계연도가 없습니다.</p>;
  const exec = budget?.yearId === year.id ? budget.exec : undefined; // undefined: not answered yet

  // What needs doing first; a count of zero stays a link, only quieter
  const todos: { to: string; text: string; note?: string; open: boolean }[] = [];
  if (prior && handover?.yearId === year.id) {
    todos.push({ to: "/ledger/closing", text: `${year.year}년도 인수인계 확인 필요 (${prior.year}년도 마감)`, open: true });
  }
  if (ledger) todos.push({ to: "/inbox", text: `승인 요청 대기 ${ledger.inbox}건`, open: ledger.inbox > 0 });
  if (rejected.count > 0) todos.push({ to: rejected.to, text: `반려된 내 거래 ${rejected.count}건`, open: true });
  if (budgetWaits) todos.push({ to: "/ledger/budget#edit", text: "임시 예산 승인 대기 1건", open: true });
  if (roster && evidence != null) todos.push({ to: "/ledger/bank", text: `증빙 필요 ${evidence}건`, note: "거래와 연결 안 된 은행 출금", open: evidence > 0 });
  if (roster && deposits != null && deposits > 0) todos.push({ to: "/ledger/bank", text: `입금 확인 필요 ${deposits}건`, open: true });
  if (roster && alerts) {
    todos.push({
      // A label and its count are not broken over two lines
      to: "/students",
      text: "학생 명단 특이사항",
      note: `미납\u00a0${alerts.unpaid}명 · 금액\u00a0불일치\u00a0${alerts.mismatch}명 · 상태\u00a0확인\u00a0필요\u00a0${alerts.unknown}명`,
      open: alerts.unpaid + alerts.mismatch + alerts.unknown > 0,
    });
  }
  todos.sort((a, b) => Number(b.open) - Number(a.open));

  // The money that moved, not what the year began with. A copy: the charts read the entries in their own order
  const recent = (ledger?.entries ?? [])
    .filter((t) => t.kind !== "carryover")
    .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.id - a.id)
    .slice(0, 5);
  const categoryNames = new Map(ledger?.categories.map((c) => [c.id, c.name]));

  const [tone, status] = readOnlyReason
    ? (["neutral", READ_ONLY_LABELS[readOnlyReason]] as const)
    : frozen
      ? (["warning", CLOSING_LABELS.requested] as const)
      : (["brand", STATUS_LABELS[year.status]] as const);

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title={organization.name}
        badge={<Badge tone={tone}>{status}</Badge>}
        subtitle={
          <>
            <span className="mr-4 inline-block">{year.year}년도{year.cabinet_name && ` · ${year.cabinet_name}`}</span>
            <span className="inline-block tabular-nums">{year.starts_on} ~ {year.ends_on}</span>
          </>
        }
      />
      {ledgerError && <Alert tone="danger" role="alert">장부 정보를 불러오지 못했습니다.</Alert>}
      {!ledger && !ledgerError && (
        <SkeletonScreen className="space-y-6">
          <div className="space-y-3">
            <Skeleton className="h-76 sm:h-46" />
            <Skeleton className="h-160 lg:h-84" />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Skeleton className="h-74" />
            <Skeleton className="h-74" />
          </div>
          <Skeleton className="h-78 lg:h-64" />
        </SkeletonScreen>
      )}
      {ledger && (
        <section className="space-y-3">
          <BalanceSummary
            totals={ledger.totals}
            selected={metric}
            onSelect={(m) => setMetric((cur) => (cur === m ? null : m))}
            actions={
              <>
                <NewEntryButton ctx={ctx} frozen={frozen} />
                <Link to="/ledger" className={buttonClass()}>장부 보기</Link>
              </>
            }
          />
          {metric ? (
            <LedgerDetail metric={metric} entries={ledger.entries} categories={ledger.categories} totals={ledger.totals} year={year} />
          ) : (
            <LedgerOverview entries={ledger.entries} categories={ledger.categories} year={year} />
          )}
        </section>
      )}
      {(ledger || ledgerError) && (
        // Two columns only when there are two cards: a year without an approved budget gives 처리할 일 the whole row
        <div className={`grid gap-6 ${exec === null ? "" : "lg:grid-cols-2"}`}>
          {(todos.length > 0 || (roster && rosterError)) && (
            <Card as="section" aria-label="처리할 일" padded={false} className="overflow-hidden text-sm">
              <CardHead title="처리할 일" />
              {roster && rosterError && <Alert tone="danger" role="alert" className="m-3">학생 명단 정보를 불러오지 못했습니다.</Alert>}
              <ul className="divide-y divide-surface-muted">
                {todos.map(({ to, text, note, open }) => {
                  const Icon = open ? CircleAlert : CheckCircle2;
                  return (
                    <li key={text}>
                      <Link
                        to={to}
                        className={`focus-ring -outline-offset-2! flex items-center gap-2.5 px-4 py-2.5 hover:bg-surface sm:px-5 ${open ? "font-medium text-ink" : "text-ink-muted"}`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${open ? "text-warning" : ""}`} aria-hidden />
                        <span className="min-w-0 flex-1">
                          {text} {note && <span className="text-xs font-normal tabular-nums text-ink-muted">{note}</span>}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          {exec === undefined && <Skeleton className="min-h-52" />}
          {exec && (
            <Card as="section" aria-label="예산 집행" padded={false} className="text-sm">
              <CardHead title="예산 집행" to="/ledger/budget" link="예산 보기" />
              <div className="space-y-3 p-4 sm:px-5">
                <p className="text-ink-muted">
                  확정 집행률 <span className="text-xl font-semibold tabular-nums tracking-tight text-ink">{percentText(exec.summary.execution_rate_pct)}</span>
                </p>
                <ExecutionBar of={exec.summary} />
                <p className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-ink-muted">
                  <span>예산 {formatWon(exec.summary.planned_krw)}</span>
                  {([["bg-brand", "확정", exec.summary.confirmed_krw], ["bg-brand/35", "결재 진행", exec.summary.pending_krw]] as const).map(([color, label, won]) => (
                    <span key={label}><i aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-xs ${color}`} />{label} {formatWon(won)}</span>
                  ))}
                </p>
                <ul className="space-y-1">
                  {attentionLines(exec).map(({ line, pending }) => (
                    <li key={line.id} className="flex items-baseline justify-between gap-3 text-ink">
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                        {lineLabel(line)}
                        <LevelBadge planned={line.planned_krw} confirmed={line.confirmed_krw} />
                        {pending && <span className="text-xs text-danger">결재 진행 포함 시 초과</span>}
                      </span>
                      <span className="shrink-0 tabular-nums">{percentText(line.execution_rate_pct)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
        </div>
      )}
      {ledger && (
        <Card as="section" aria-label="최근 승인 거래" padded={false} className="overflow-hidden text-sm">
          <CardHead title="최근 승인 거래" to="/ledger" link="장부 전체 보기" />
          {recent.length === 0 ? (
            <EmptyState title="승인된 수입·지출이 아직 없습니다." />
          ) : (
            <ul className="divide-y divide-surface-muted">
              {recent.map((t) => (
                <li key={t.id}>
                  <Link to={`/ledger/${t.id}`} className="focus-ring -outline-offset-2! flex items-center justify-between gap-4 px-4 py-2 hover:bg-surface sm:px-5 lg:grid lg:grid-cols-[6rem_1fr_10rem_9rem] lg:items-baseline lg:py-2.5">
                    <span className="min-w-0 lg:contents">
                      <span className="block font-medium text-ink lg:order-2">{t.summary}</span>
                      {/* From lg a line of the ledger: date, summary, category, amount */}
                      <span className="block text-xs tabular-nums text-ink-muted lg:contents lg:text-sm">
                        <span className="lg:order-1">{t.occurred_on}</span>
                        {t.category_id != null && categoryNames.get(t.category_id) ? (
                          <><span className="lg:hidden"> · </span><span className="lg:order-3">{categoryNames.get(t.category_id)}</span></>
                        ) : (
                          <span className="max-lg:hidden lg:order-3" />
                        )}
                      </span>
                    </span>
                    <span className={`shrink-0 font-semibold tabular-nums lg:order-4 lg:text-right ${t.kind === "income" ? "text-income" : "text-expense"}`}>
                      {t.kind === "income" ? "+" : "−"}{formatWon(t.amount)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
