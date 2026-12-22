import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Link, useNavigate } from "react-router";
import BalanceSummary from "../components/BalanceSummary";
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

  // Category ids belong to one organization: a filter kept across organizations would hide every row
  useEffect(() => setCategoryId(""), [orgId]);
  useEffect(() => setEventId(""), [yearId]); // events belong to one year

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

  if (!year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (!data) return <p className="text-slate-500">불러오는 중…</p>;

  const names = new Map(data.categories.map((c) => [c.id, c.name]));
  const eventNames = new Map(data.events.map((e) => [e.id, e.name]));
  const shown = data.rows.filter(
    (t) => (!kind || t.kind === kind) && (!categoryId || t.category_id === Number(categoryId)) &&
      (!eventId || t.event_id === Number(eventId)) && (!status || t.status === status),
  );
  // The rows that count in the balance, the same condition as the ledger_entries view
  const entries = data.rows.filter((t) => t.status === "approved" && t.action === "record");
  const select = "rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-slate-900">장부</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/ledger/budget" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
            예산
          </Link>
          <Link to="/ledger/events" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
            행사
          </Link>
          <Link to="/ledger/settlement" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
            결산
          </Link>
          <Link to="/ledger/closing" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
            연도 마감
          </Link>
          {/* Bank rows and the roster's fees are read by the same officers (can_read_roster) */}
          {ctx.canReadRoster && (
            <Link to="/ledger/bank" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
              은행 대조
              {evidence != null && evidence > 0 && (
                <span aria-label={`증빙 필요 ${evidence}건`} className="ml-2 rounded-full bg-red-600 px-1.5 text-xs text-white">{evidence}</span>
              )}
              {deposits != null && deposits > 0 && (
                <span aria-label={`입금 확인 필요 ${deposits}건`} className="ml-1 rounded-full bg-amber-600 px-1.5 text-xs text-white">{deposits}</span>
              )}
            </Link>
          )}
          {ctx.canReadRoster && (
            <Link to="/ledger/fees" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
              회비 설정
            </Link>
          )}
          {!readOnlyReason && (
            <Link to="/ledger/new" className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 text-sm text-white">
              <Plus className="h-4 w-4" aria-hidden /> 거래 작성
            </Link>
          )}
        </div>
      </div>
      <BalanceSummary totals={ledgerTotals(entries)} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="종류" className={select} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">종류 전체</option>
          {Object.entries(KIND_LABELS).map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
        <select aria-label="항목" className={select} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">항목 전체</option>
          {data.categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select aria-label="행사" className={select} value={eventId} onChange={(e) => setEventId(e.target.value)}>
          <option value="">행사 전체</option>
          {data.events.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
        <select aria-label="상태" className={select} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">상태 전체</option>
          {Object.entries(STATUS_LABELS).map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap border-collapse border border-slate-200 bg-white text-left text-sm" aria-label="거래 목록">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="border border-slate-200 px-2 py-1">날짜</th>
            <th className="border border-slate-200 px-2 py-1">종류</th>
            <th className="border border-slate-200 px-2 py-1">항목</th>
            <th className="border border-slate-200 px-2 py-1">행사</th>
            <th className="border border-slate-200 px-2 py-1">적요</th>
            <th className="border border-slate-200 px-2 py-1 text-right">금액</th>
            <th className="border border-slate-200 px-2 py-1">상태</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((t) => (
            <tr key={t.id} onClick={() => navigate(`/ledger/${t.id}`)} className="cursor-pointer hover:bg-slate-50">
              {/* The row click is for the mouse; the link is what the keyboard, screen readers and "open in new tab" use */}
              <td className="border border-slate-200 px-2 py-1">
                <Link to={`/ledger/${t.id}`} onClick={(e) => e.stopPropagation()} className="underline">{t.occurred_on}</Link>
              </td>
              <td className="border border-slate-200 px-2 py-1">{KIND_LABELS[t.kind]}</td>
              <td className="border border-slate-200 px-2 py-1">{t.category_id == null ? "" : (names.get(t.category_id) ?? "")}</td>
              <td className="border border-slate-200 px-2 py-1">{t.event_id == null ? "" : (eventNames.get(t.event_id) ?? "")}</td>
              <td className="min-w-40 whitespace-normal border border-slate-200 px-2 py-1">{t.summary}</td>
              <td className="border border-slate-200 px-2 py-1 text-right">{formatWon(t.amount)}</td>
              <td className="border border-slate-200 px-2 py-1">
                {STATUS_LABELS[t.status]}
                {t.prior_year_correction && (
                  <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">전년도 정정</span>
                )}
                {t.duplicate_suspect && <span className="ml-1 rounded bg-red-100 px-1.5 text-xs text-red-800">중복 의심</span>}
                {t.evidence_path && <span className="ml-1 rounded bg-slate-100 px-1.5 text-xs text-slate-700">증빙</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {shown.length === 0 && <p className="text-slate-500">거래가 없습니다.</p>}
    </div>
  );
}
