import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { signBoxes, signedAs, type SignBox } from "../lib/approval";
import { kstDate } from "../lib/bank";
import { seatTitles } from "../lib/closing";
import type { Signoff, TransactionDetail, TransactionStatus } from "../types/ledger";
import type { Officer, OrgRole } from "../types/org";
import Badge from "./ui/Badge";

const muted = "block text-ink-muted";
const NOT_SENT: Partial<Record<TransactionStatus, string>> = { draft: "제출 전", cancelled: "제출 안 함" };

/** The 결재란 of a voucher, as on the paper form: who wrote it, who confirmed it, who approved it, under the titles the
 * organization gave the seats. `officers` says who signed under another title (undefined = not read yet, null = unreadable). */
export default function SignBoxes({ detail: { tx, signoffs, history }, roles, officers, who, className = "" }: {
  detail: TransactionDetail;
  roles: OrgRole[];
  officers: Officer[] | null | undefined;
  who: (userId: string) => string;
  className?: string;
}) {
  const titles = seatTitles(roles);
  const boxes = signBoxes(tx, signoffs, history);

  // A name alone in a box reads as the holder of its seat: whoever signed under another title has that title under the name
  const signature = (s: Signoff, step?: "confirm" | "approve") => {
    const title = step && officers !== undefined && signedAs(officers ?? [], s, `can_${step}`);
    return (
      <span key={s.id} className="block">
        <span className="block text-sm font-semibold text-ink">{who(s.user_id)}</span>
        {title && title !== titles[step!] && <span className={muted}>{title}</span>}
        <span className={`${muted} whitespace-nowrap`}>{kstDate(s.created_at)}</span>
        {s.step !== "reject" && s.reason && <span className={muted}>{s.reason}</span>}
      </span>
    );
  };
  const audits = (signs: Signoff[]) => signs.length > 0 && <><span className={muted}>감사 확인</span>{signs.map((s) => signature(s))}</>;
  const content = ({ state, by, final }: SignBox, step: "confirm" | "approve"): ReactNode => {
    const closing = final && <span className={muted}>확인으로 확정</span>;
    switch (state) {
      case "signed":
        return <>{signature(by[0], step)}{closing}{audits(by.slice(1))}</>;
      case "audited":
        return <><Badge>감사 확인</Badge>{by.map((s) => signature(s))}</>;
      case "waiting":
        return <><Badge tone="warning">대기</Badge>{audits(by)}</>;
      case "rejected":
        return <><Badge tone="danger">반려</Badge>{signature(by[0], step)}{audits(by.slice(1))}</>;
      case "skipped":
        return <span className="bg-card px-1 text-ink-muted">건너뜀{closing}</span>;
      case "unrecorded":
        return <span className={muted}>기록 없음</span>;
      case "none":
        return <span className="text-ink-subtle"><span aria-hidden>—</span><span className="sr-only">서명 없음</span></span>;
    }
  };

  return (
    // The heads share one height, however long a title is, and so do the boxes under them
    <ol aria-label="결재란" className={`grid grid-cols-3 grid-rows-[auto_1fr] text-center text-xs ${className}`}>
      {[
        {
          title: "작성",
          body: (
            <span className="block">
              <span className="block text-sm font-semibold text-ink">{who(tx.author_id)}</span>
              <span className={`${muted} whitespace-nowrap`}>{tx.submitted_at ? kstDate(tx.submitted_at) : NOT_SENT[tx.status]}</span>
            </span>
          ),
        },
        { title: `확인 · ${titles.confirm}`, body: content(boxes.confirm, "confirm"), crossed: boxes.confirm.state === "skipped" },
        { title: `승인 · ${titles.approve}`, body: content(boxes.approve, "approve"), crossed: boxes.approve.state === "skipped" },
      ].map(({ title, body, crossed }, i) => (
        <li key={i} className="row-span-2 grid min-w-0 grid-rows-subgrid border-line not-first:border-l">
          <span className="relative flex items-center justify-center border-b border-line bg-surface px-2 py-1.5 font-medium text-ink-muted">
            {i > 0 && <ChevronRight className="absolute top-1/2 -left-2 h-4 w-4 -translate-y-1/2 bg-surface text-ink-subtle" aria-hidden />}
            <span className="min-w-0">{title}</span>
          </span>
          <span className={`flex min-h-24 flex-col items-center justify-center gap-1.5 px-1 py-3 ${crossed ? "crossed" : ""}`}>{body}</span>
        </li>
      ))}
    </ol>
  );
}
