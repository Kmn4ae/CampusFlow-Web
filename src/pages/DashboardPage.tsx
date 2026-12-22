import { useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, CircleAlert } from "lucide-react";
import { Link } from "react-router";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import { buttonClass } from "../components/ui/Button";
import Card from "../components/ui/Card";
import Collapse from "../components/ui/Collapse";
import PageHeader from "../components/ui/PageHeader";
import BalanceSummary from "../components/BalanceSummary";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useRosterData } from "../hooks/useRosterData";
import { rosterAlerts } from "../lib/fees";
import LedgerDetail, { type Metric } from "../components/LedgerDetail";
import LevelBadge from "../components/LevelBadge";
import { attentionLines, lineLabel, percentText } from "../lib/budget";
import { activeClosing, priorClosedYearOf } from "../lib/closing";
import { getBudgetExecution } from "../lib/db/budget";
import { listClosings, listHandoverAcknowledgements } from "../lib/db/closing";
import { listCategories, listLedgerEntries, myInbox, myRequestInbox } from "../lib/db/ledger";
import { formatWon, ledgerTotals } from "../lib/ledgerFormat";
import type { BudgetExecution } from "../types/budget";
import type { Category, LedgerTotals, Transaction } from "../types/ledger";
import { READ_ONLY_LABELS, type FiscalYearStatus, type OrgContextValue } from "../types/org";

const STATUS_LABELS: Record<FiscalYearStatus, string> = { pending: "준비 중", open: "진행 중", closed: "마감" };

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
  const [metric, setMetric] = useState<Metric | null>(null); // the card whose chart is open
  // The approved budget's execution of this year (null: none, or it could not be read: the card is simply absent).
  // Kept with its year so another year never shows it, not even for the render before the effect runs.
  const [budget, setBudget] = useState<{ yearId: number; exec: BudgetExecution } | null>(null);
  const roster = ctx.canReadRoster;
  const evidence = useEvidenceNeeded(ctx); // 증빙 필요: withdrawals with no paired transaction
  const deposits = useDepositReview(ctx); // 입금 확인 필요: student deposits that need a look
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
      (exec) => !stale && exec && setBudget({ yearId, exec }),
      () => undefined,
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

  if (!organization || !year) return <p className="text-sm text-ink-muted">선택된 학과 또는 회계연도가 없습니다.</p>;
  const exec = budget && budget.yearId === year.id ? budget.exec : null;

  // What needs doing first; a count of zero stays a link, only quieter
  const todos: { to: string; text: string; open: boolean }[] = [];
  if (prior && handover?.yearId === year.id) {
    todos.push({ to: "/ledger/closing", text: `${year.year}년도 인수인계 확인 필요 (${prior.year}년도 마감)`, open: true });
  }
  if (ledger) todos.push({ to: "/inbox", text: `승인 요청 대기 ${ledger.inbox}건`, open: ledger.inbox > 0 });
  if (roster && evidence != null) todos.push({ to: "/ledger/bank", text: `증빙 필요 ${evidence}건`, open: evidence > 0 });
  if (roster && deposits != null && deposits > 0) todos.push({ to: "/ledger/bank", text: `입금 확인 필요 ${deposits}건`, open: true });
  if (roster && alerts) {
    todos.push({
      to: "/students",
      text: `학생 명단 특이사항 · 미납 ${alerts.unpaid}명 · 금액 불일치 ${alerts.mismatch}명 · 상태 확인 필요 ${alerts.unknown}명`,
      open: alerts.unpaid + alerts.mismatch + alerts.unknown > 0,
    });
  }
  todos.sort((a, b) => Number(b.open) - Number(a.open));

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title={organization.name}
        badge={<Badge tone={readOnlyReason ? "neutral" : "brand"}>{readOnlyReason ? READ_ONLY_LABELS[readOnlyReason] : STATUS_LABELS[year.status]}</Badge>}
        subtitle={
          <>
            <span className="block">{year.year}년도{year.cabinet_name && ` · ${year.cabinet_name}`}</span>
            <span className="block tabular-nums">{year.starts_on} ~ {year.ends_on}</span>
          </>
        }
      />
      <section className="space-y-3">
        {ledgerError && <Alert tone="danger" role="alert">장부 정보를 불러오지 못했습니다.</Alert>}
        {ledger && (
          <>
            <BalanceSummary totals={ledger.totals} selected={metric} onSelect={(m) => setMetric((cur) => (cur === m ? null : m))} />
            <Collapse open={metric != null} gap="0.75rem">
              {metric && <LedgerDetail metric={metric} entries={ledger.entries} categories={ledger.categories} totals={ledger.totals} year={year} />}
            </Collapse>
          </>
        )}
      </section>
      {exec && (
        <Card as="section" aria-label="예산 집행" className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-ink">예산 집행 · 확정 집행률 {percentText(exec.summary.execution_rate_pct)}</h3>
            <Link to="/ledger/budget" className={buttonClass("secondary", "sm")}>예산 보기</Link>
          </div>
          <p className="tabular-nums text-ink-muted">
            예산 {formatWon(exec.summary.planned_krw)} · 확정 {formatWon(exec.summary.confirmed_krw)} · 결재 진행 {formatWon(exec.summary.pending_krw)}
          </p>
          <ul className="space-y-1">
            {attentionLines(exec).map(({ line, pending }) => (
              <li key={line.id} className="tabular-nums text-ink">
                {lineLabel(line)} {percentText(line.execution_rate_pct)}
                <LevelBadge planned={line.planned_krw} confirmed={line.confirmed_krw} />
                {pending && <span className="ml-2 text-xs text-danger">결재 진행 포함 시 초과</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {(todos.length > 0 || (roster && rosterError)) && (
        <Card as="section" aria-label="처리할 일" className="space-y-3 text-sm">
          <h3 className="text-base font-semibold text-ink">처리할 일</h3>
          {roster && rosterError && <Alert tone="danger" role="alert">학생 명단 정보를 불러오지 못했습니다.</Alert>}
          <ul className="space-y-1.5">
            {todos.map(({ to, text, open }) => {
              const Icon = open ? CircleAlert : CheckCircle2;
              return (
                <li key={text}>
                  <Link
                    to={to}
                    className={`focus-ring flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-surface ${
                      open ? "font-medium text-ink" : "text-ink-muted"
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${open ? "text-warning" : ""}`} aria-hidden />
                    <span className="min-w-0 flex-1">{text}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
