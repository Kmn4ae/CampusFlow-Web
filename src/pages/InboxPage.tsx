import { useEffect, useState } from "react";
import { Link } from "react-router";
import RequestsPanel from "../components/RequestsPanel";
import Alert from "../components/ui/Alert";
import Badge, { type BadgeTone } from "../components/ui/Badge";
import Card from "../components/ui/Card";
import EmptyState from "../components/ui/EmptyState";
import PageHeader from "../components/ui/PageHeader";
import { myInbox } from "../lib/db/ledger";
import { KIND_LABELS, STATUS_LABELS, formatWon } from "../lib/ledgerFormat";
import type { Transaction, TransactionStatus } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

/** The status pill's color, the same on the ledger list, the detail page and here. */
export const STATUS_TONES: Record<TransactionStatus, BadgeTone> = {
  draft: "neutral",
  confirming: "warning",
  approving: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  replaced: "neutral",
  voided: "neutral",
};

/** 승인 요청: the transactions waiting for me, and the year's change requests (sign-off and history). */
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
      (e: unknown) => !stale && setError(e instanceof Error ? e.message : "승인 요청을 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId]);

  if (!ctx.year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;

  return (
    <div className="space-y-6">
      <PageHeader title="승인 요청" />
      <Card as="section" aria-label="거래 승인 요청" className="space-y-2">
        <h3 className="text-base font-semibold text-ink">거래</h3>
        {error ? (
          <Alert tone="danger" role="alert">{error}</Alert>
        ) : !rows ? (
          <p className="text-sm text-ink-muted">불러오는 중…</p>
        ) : rows.length === 0 ? (
          <EmptyState title="처리할 거래가 없습니다." />
        ) : (
          <ul className="divide-y divide-slate-200/80 text-sm">
            {rows.map((t) => (
              <li key={t.id}>
                <Link to={`/ledger/${t.id}`} className="focus-ring flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-surface">
                  <span className="tabular-nums text-ink-muted">{t.occurred_on}</span>
                  <span className="text-ink-muted">{KIND_LABELS[t.kind]}</span>
                  <span className="min-w-24 flex-1 truncate font-medium text-ink">{t.summary}</span>
                  <span className={`tabular-nums ${t.kind === "expense" ? "text-expense" : t.kind === "income" ? "text-income" : "text-ink"}`}>{formatWon(t.amount)}</span>
                  <Badge tone={STATUS_TONES[t.status]}>{STATUS_LABELS[t.status]}</Badge>
                </Link>
              </li>
            ))}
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
