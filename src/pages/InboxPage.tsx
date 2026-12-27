import { useEffect, useState } from "react";
import { Link } from "react-router";
import RequestsPanel from "../components/RequestsPanel";
import { STATUS_TONES } from "../components/statusTones";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";
import PageHeader from "../components/ui/PageHeader";
import { useYearOfficers } from "../hooks/useYearOfficers";
import { auditable, waitOf } from "../lib/approval";
import { seatTitles } from "../lib/closing";
import { listCategories, myInbox } from "../lib/db/ledger";
import { KIND_LABELS, STATUS_LABELS, formatWon, lacksEvidence } from "../lib/ledgerFormat";
import type { Category, Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

/** 승인 요청: the transactions waiting for me, and the year's change requests (sign-off and history). */
export default function InboxPage({ ctx }: { ctx: OrgContextValue }) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [categories, setCategories] = useState<Category[] | null>(null); // null = which expenses are refunds is not known: no 증빙 없음 then
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    setRows(null);
    setError(null);
    myInbox(yearId).then(
      (r) => !stale && setRows(r),
      (e: unknown) => !stale && setError(e instanceof Error ? e.message : "승인 요청을 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId]);

  useEffect(() => {
    if (orgId == null) return;
    let stale = false;
    setCategories(null);
    listCategories(orgId).then((c) => !stale && setCategories(c), () => undefined);
    return () => {
      stale = true;
    };
  }, [orgId]);

  const overdueDays = ctx.organization?.overdue_days ?? 0;
  const titles = seatTitles(ctx.roles);
  const officers = useYearOfficers(ctx, rows?.some((t) => waitOf(t, overdueDays)?.late) ?? false); // who holds the seats matters only once a row is overdue

  if (!ctx.year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader title="승인 요청" />
      <Card as="section" aria-label="거래 승인 요청" className="space-y-2">
        <h3 className="text-base font-semibold text-ink">거래</h3>
        {rows?.some((t) => t.status === "approving") && (
          <p className="text-xs text-ink-muted">
            승인 대기가 기한을 넘기면 {titles.confirm}·{titles.proxy} 두 사람이 감사 확인할 수 있고, 감사 확인하면 {titles.approve}에게 지연 경고가 기록됩니다.
          </p>
        )}
        {error ? (
          <Alert tone="danger" role="alert">{error}</Alert>
        ) : !rows ? (
          <p className="text-sm text-ink-muted">불러오는 중…</p>
        ) : rows.length === 0 ? (
          <EmptyState title="처리할 거래가 없습니다." />
        ) : (
          <ul className="divide-y divide-surface-muted text-sm">
            {rows.map((t) => {
              const wait = waitOf(t, overdueDays);
              return (
                <li key={t.id}>
                  <Link to={`/ledger/${t.id}`} className="focus-ring flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-surface">
                    <span className="tabular-nums text-ink-muted">{t.occurred_on}</span>
                    <span className="text-ink-muted">{KIND_LABELS[t.kind]}</span>
                    <span className="flex-1 font-medium text-ink max-sm:order-last max-sm:basis-full sm:min-w-24 sm:truncate">{t.summary}</span>
                    <span className={`tabular-nums ${t.kind === "expense" ? "text-expense" : t.kind === "income" ? "text-income" : "text-ink"}`}>{formatWon(t.amount)}</span>
                    {t.action === "void" ? <Badge tone="danger">취소 요청</Badge> : t.replaces_id != null && <Badge tone="brand">수정본</Badge>}
                    {categories && lacksEvidence(t, categories) && <Badge tone="warning">증빙 없음</Badge>}
                    <Badge tone={STATUS_TONES[t.status]}>{STATUS_LABELS[t.status]}</Badge>
                    {wait && (
                      <span className="text-xs tabular-nums text-ink-muted">
                        {wait.elapsed}
                        {wait.deadline && ` · 기한 ${overdueDays}일`}
                      </span>
                    )}
                    {wait?.late && <Badge tone="danger">{officers && auditable(t, officers) ? "기한 지남 · 감사 확인 대상" : "기한 지남"}</Badge>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <section aria-label="변경 요청" className="space-y-2">
        <h3 className="text-base font-semibold text-ink">변경 요청</h3>
        <RequestsPanel ctx={ctx} />
      </section>
    </div>
  );
}
