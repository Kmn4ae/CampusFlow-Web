import { useEffect, useState } from "react";
import { Link } from "react-router";
import { myInbox } from "../lib/db/ledger";
import { formatWon, KIND_LABELS, STATUS_LABELS } from "../lib/ledgerFormat";
import type { Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

export default function InboxPage({ ctx }: { ctx: OrgContextValue }) {
  const yearId = ctx.year?.id;
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    setRows(null);
    setError(null);
    myInbox(yearId).then(
      (r) => !stale && setRows(r),
      (e: unknown) => !stale && setError(e instanceof Error ? e.message : "승인함을 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId]);

  if (!ctx.year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (!rows) return <p className="text-slate-500">불러오는 중…</p>;

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold text-slate-900">승인함</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">처리할 거래가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-sm">
          {rows.map((t) => (
            <li key={t.id}>
              <Link to={`/ledger/${t.id}`} className="flex flex-wrap items-center gap-x-4 px-3 py-2 hover:bg-slate-50">
                <span className="text-slate-500">{t.occurred_on}</span>
                <span>{KIND_LABELS[t.kind]}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{t.summary}</span>
                <span>{formatWon(t.amount)}</span>
                <span className="text-slate-600">{STATUS_LABELS[t.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
