import Stats from "./ui/Stats";
import { formatWon } from "../lib/ledgerFormat";
import type { FeeSummary } from "../lib/fees";

/** The 학생회비 figures (fee settings page). 상태 확인 필요 students stay outside 받아야 할·미수 and are listed apart. */
export default function FeeSummaryView({ summary }: { summary: FeeSummary }) {
  return (
    <div className="space-y-3">
      <Stats
        label="학생회비 요약"
        items={[
          { label: "받아야 할 금액", value: formatWon(summary.due) },
          { label: "받은 금액", value: formatWon(summary.received), color: "text-income" },
          { label: "미수금", value: formatWon(summary.outstanding), color: "text-warning" },
          { label: "미연결 입금", value: formatWon(summary.unlinked) },
        ]}
      />
      <div className="space-y-1 text-xs text-ink-muted">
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
