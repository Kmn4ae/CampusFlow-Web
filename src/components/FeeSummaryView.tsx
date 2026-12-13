import { formatWon } from "../lib/ledgerFormat";
import type { FeeSummary } from "../lib/fees";

/** 학생회비 cards (dashboard, students page). 상태 확인 필요 students stay outside 받아야 할·미수 and get their own line. */
export default function FeeSummaryView({ summary }: { summary: FeeSummary }) {
  const cards: [string, number, string][] = [
    ["받아야 할 금액", summary.due, "text-slate-900"],
    ["받은 금액", summary.received, "text-emerald-700"],
    ["미수금", summary.outstanding, "text-rose-700"],
    ["미연결 입금", summary.unlinked, "text-slate-900"],
  ];
  return (
    <div className="space-y-1">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="학생회비 요약">
        {cards.map(([label, value, color]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-3">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={`mt-1 text-lg font-semibold ${color}`}>{formatWon(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-600">
        재학·휴학 학생 기준 · 상태 확인 필요 {summary.unknownCount}명 · 미납 {formatWon(summary.unknownOutstanding)}
        {summary.noFeeCount > 0 && ` · 회비 기준 없는 학생 ${summary.noFeeCount}명`}
        {summary.refund > 0 && ` · 돌려줄 금액 ${formatWon(summary.refund)}`}
      </p>
    </div>
  );
}
