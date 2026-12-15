import { useEffect, useState } from "react";
import { Link } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useRosterData } from "../hooks/useRosterData";
import { rosterAlerts } from "../lib/fees";
import LedgerDetail, { type Metric } from "../components/LedgerDetail";
import { listCategories, listLedgerEntries, myInbox, myRequestInbox } from "../lib/db/ledger";
import { ledgerTotals } from "../lib/ledgerFormat";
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

  if (!organization || !year) return <p className="text-slate-500">선택된 학과 또는 회계연도가 없습니다.</p>;

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-semibold text-slate-900">{organization.name}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {year.year}년도{year.cabinet_name && ` · ${year.cabinet_name}`}
        </p>
        <p className="text-sm text-slate-600">
          {year.starts_on} ~ {year.ends_on}
        </p>
        <span className="mt-2 inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          {readOnlyReason ? READ_ONLY_LABELS[readOnlyReason] : STATUS_LABELS[year.status]}
        </span>
      </section>
      <section>
        {ledgerError && <p role="alert" className="text-sm text-red-600">장부 정보를 불러오지 못했습니다.</p>}
        {ledger && (
          <div className="space-y-3">
            <BalanceSummary totals={ledger.totals} selected={metric} onSelect={(m) => setMetric((cur) => (cur === m ? null : m))} />
            {metric && (
              <LedgerDetail metric={metric} entries={ledger.entries} categories={ledger.categories} totals={ledger.totals} year={year} />
            )}
          </div>
        )}
      </section>
      <section aria-label="처리할 일" className="space-y-1 text-sm">
        {ledger && (
          <p>
            <Link to="/inbox" className="font-medium text-slate-900 underline">승인 요청 대기 {ledger.inbox}건</Link>
          </p>
        )}
        {roster && evidence != null && (
          <p>
            <Link to="/ledger/bank" className="font-medium text-slate-900 underline">증빙 필요 {evidence}건</Link>
          </p>
        )}
        {roster && deposits != null && deposits > 0 && (
          <p>
            <Link to="/ledger/bank" className="font-medium text-slate-900 underline">입금 확인 필요 {deposits}건</Link>
          </p>
        )}
        {roster && rosterError && <p role="alert" className="text-red-600">학생 명단 정보를 불러오지 못했습니다.</p>}
        {roster && alerts && (
          <p>
            <Link to="/students" className="font-medium text-slate-900 underline">
              학생 명단 특이사항 · 미납 {alerts.unpaid}명 · 금액 불일치 {alerts.mismatch}명 · 상태 확인 필요 {alerts.unknown}명
            </Link>
          </p>
        )}
      </section>
    </div>
  );
}
