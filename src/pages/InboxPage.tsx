import { useEffect, useState } from "react";
import { Link } from "react-router";
import { countEvidenceNeeded } from "../lib/db/bank";
import { listCategories, listEvents, myInbox, myRequestInbox, requestStudentNames } from "../lib/db/ledger";
import { describeRequest, formatWon, KIND_LABELS, REQUEST_STATUS_LABELS, STATUS_LABELS } from "../lib/ledgerFormat";
import type { ChangeRequest, Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

export default function InboxPage({ ctx }: { ctx: OrgContextValue }) {
  const yearId = ctx.year?.id;
  const orgId = ctx.organization?.id;
  const [data, setData] = useState<{ rows: Transaction[]; requests: ChangeRequest[]; texts: string[]; evidence: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const roster = ctx.canReadRoster;
  const startsOn = ctx.year?.starts_on;
  const endsOn = ctx.year?.ends_on;

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setData(null);
    setError(null);
    // The evidence count is an extra line: a failure there leaves the approvals alone
    const evidence = roster && startsOn && endsOn ? countEvidenceNeeded(orgId, startsOn, endsOn).catch(() => 0) : Promise.resolve(0);
    Promise.all([myInbox(yearId), myRequestInbox(yearId), listCategories(orgId), listEvents(yearId), evidence])
      .then(async ([rows, requests, cats, events, evidence]) => {
        const students = roster ? await requestStudentNames(requests) : new Map<number, string>();
        return { rows, requests, cats, events, students, evidence };
      })
      .then(
      ({ rows, requests, cats, events, students, evidence }) => {
        if (stale) return;
        const catNames = new Map(cats.map((c) => [c.id, c.name]));
        const eventNames = new Map(events.map((e) => [e.id, e.name]));
        setData({ rows, requests, evidence, texts: requests.map((r) => describeRequest(r, catNames, eventNames, students)) });
      },
      (e: unknown) => !stale && setError(e instanceof Error ? e.message : "승인함을 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId, roster, startsOn, endsOn]);

  if (!ctx.year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (!data) return <p className="text-slate-500">불러오는 중…</p>;

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold text-slate-900">승인함</h2>
      {data.rows.length === 0 && data.requests.length === 0 && data.evidence === 0 ? (
        <p className="text-sm text-slate-500">처리할 거래가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-sm">
          {data.rows.map((t) => (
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
          {data.evidence > 0 && (
            <li>
              <Link to="/bank" className="flex flex-wrap items-center gap-x-4 px-3 py-2 hover:bg-slate-50">
                <span className="text-slate-500">증빙 필요</span>
                <span className="min-w-0 flex-1 truncate font-medium text-slate-900">짝이 없는 출금 {data.evidence}건</span>
              </Link>
            </li>
          )}
          {data.requests.map((r, i) => (
            <li key={`r${r.id}`}>
              <Link to="/settings#requests" className="flex flex-wrap items-center gap-x-4 px-3 py-2 hover:bg-slate-50">
                <span className="text-slate-500">변경 요청</span>
                <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{data.texts[i]}</span>
                <span className="text-slate-600">{REQUEST_STATUS_LABELS[r.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
