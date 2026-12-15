import { useEffect, useState } from "react";
import { Link } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
import FeeSummaryView from "../components/FeeSummaryView";
import { feeSummary, studentFees, type FeeSummary } from "../lib/fees";
import LedgerDetail, { type Metric } from "../components/LedgerDetail";
import { countEvidenceNeeded } from "../lib/db/bank";
import { listCategories, listLedgerEntries, loadFeeData, myInbox, myRequestInbox } from "../lib/db/ledger";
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
  const [fee, setFee] = useState<FeeSummary | null>(null);
  const [feeError, setFeeError] = useState(false);
  const roster = ctx.canReadRoster;
  const [evidence, setEvidence] = useState<number | null>(null); // 증빙 필요: withdrawals with no paired transaction
  const startsOn = year?.starts_on;
  const endsOn = year?.ends_on;

  // Bank rows are read by the roster readers; a failure here leaves everything else alone
  useEffect(() => {
    setEvidence(null);
    if (orgId == null || !startsOn || !endsOn || !roster) return;
    let stale = false;
    countEvidenceNeeded(orgId, startsOn, endsOn).then(
      (n) => !stale && setEvidence(n),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [orgId, startsOn, endsOn, roster]);

  // 학생회비 is organization-wide (a student pays once): only for whoever can read the roster, and apart from the
  // ledger so a failure here leaves the balance cards alone
  useEffect(() => {
    if (orgId == null || !roster) return;
    let stale = false;
    setFee(null);
    setFeeError(false);
    loadFeeData(orgId).then(
      (d) => {
        if (stale) return;
        const byStudent = studentFees(d.students, d.fees, d.payments, new Set(d.entries.map((e) => e.id)));
        setFee(feeSummary(d.students, byStudent, d.entries, d.payments));
      },
      () => !stale && setFeeError(true),
    );
    return () => {
      stale = true;
    };
  }, [orgId, roster]);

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
            <Link to="/inbox" className="inline-block text-sm font-medium text-slate-900 underline">
              승인함 대기 {ledger.inbox}건
            </Link>
            {evidence != null && (
              <Link to="/bank" className="ml-4 inline-block text-sm font-medium text-slate-900 underline">
                증빙 필요 {evidence}건
              </Link>
            )}
          </div>
        )}
      </section>
      {roster && feeError && <p role="alert" className="text-sm text-red-600">학생회비 정보를 불러오지 못했습니다.</p>}
      {roster && fee && (
        <section aria-label="학생회비" className="space-y-2">
          <h3 className="font-medium text-slate-900">학생회비</h3>
          <FeeSummaryView summary={fee} />
          <Link to="/students" className="inline-block text-sm font-medium text-slate-900 underline">
            학생·회비 보기
          </Link>
        </section>
      )}
    </div>
  );
}
