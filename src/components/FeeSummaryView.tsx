import Card from "./ui/Card";
import CountUp from "./ui/CountUp";
import { formatWon } from "../lib/ledgerFormat";
import type { FeeSummary } from "../lib/fees";

/** 학생회비 cards (fee settings page). 상태 확인 필요 students stay outside 받아야 할·미수 and are listed apart. */
export default function FeeSummaryView({ summary }: { summary: FeeSummary }) {
  const cards: [string, number, string][] = [
    ["받아야 할 금액", summary.due, "text-ink"],
    ["받은 금액", summary.received, "text-income"],
    ["미수금", summary.outstanding, "text-warning"],
    ["미연결 입금", summary.unlinked, "text-ink"],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="학생회비 요약">
        {cards.map(([label, value, color]) => (
          <Card key={label} padded={false} className="p-3">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className={`mt-1 text-lg font-semibold tabular-nums ${color}`}><CountUp value={value} /></dd>
          </Card>
        ))}
      </dl>
      <div className="space-y-1 rounded-lg bg-surface-muted px-3 py-2.5 text-xs text-ink-muted">
        <p>받아야 할 금액·받은 금액·미수금은 재학·휴학 학생 기준입니다.</p>
        <ul className="space-y-0.5 tabular-nums">
          <li>
            상태 확인 필요 {summary.unknownCount}명 · 미납 {formatWon(summary.unknownOutstanding)} (미수금에 포함되지 않습니다)
          </li>
          {summary.noFeeCount > 0 && <li>회비 기준 없는 학생 {summary.noFeeCount}명</li>}
          {summary.refund > 0 && <li>돌려줄 금액 {formatWon(summary.refund)}</li>}
        </ul>
      </div>
    </div>
  );
}
