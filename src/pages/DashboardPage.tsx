import { useEffect, useState } from "react";
import { Link } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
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
          </div>
        )}
      </section>
    </div>
  );
}
