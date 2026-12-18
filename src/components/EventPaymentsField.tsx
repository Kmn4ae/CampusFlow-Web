import { useState } from "react";
import { MAX_EVENT_LINKS, checkEventLinks, checkEventPayment, type EventLinkDraft, type ParticipantView } from "../lib/eventFees";
import { EVENT_FEE_KIND_LABELS, formatWon } from "../lib/ledgerFormat";

/** The wording of a participant's amount against the standard, shared with the submit dialog. Event fees are not
 * refunded, so a surplus is a plain difference, never 돌려줄 금액. */
export function eventCheckText(check: ReturnType<typeof checkEventPayment>): string {
  if (check.status === "no_fee") return "참가비 기준 없음";
  if (check.status === "match") return `기준 ${formatWon(check.due!)} · 기준 일치`;
  return check.status === "short"
    ? `기준 ${formatWon(check.due!)} · ${formatWon(check.diff)} 부족(부분 납부)`
    : `기준 ${formatWon(check.due!)} · 차액 ${formatWon(check.diff)} 발생`;
}

/**
 * 참가자 연결 on a 행사 참가비 income row: one transfer may pay for several participants. A new link's amount starts
 * empty (typed from the bank record); the standard that applies to the participant is shown beside it.
 */
export default function EventPaymentsField({
  views,
  links,
  txAmount,
  disabled,
  onChange,
}: {
  views: ParticipantView[];
  links: EventLinkDraft[];
  txAmount: number | null;
  disabled?: boolean;
  onChange(links: EventLinkDraft[]): void;
}) {
  const [query, setQuery] = useState("");
  const byId = new Map(views.map((v) => [v.participant.id, v]));
  const linked = new Set(links.map((l) => l.participant_id));
  const q = query.trim();
  const matches = q === "" ? [] : views.filter((v) => !linked.has(v.participant.id) && v.label.includes(q)).slice(0, 10);
  const { error, sum } = checkEventLinks(links, txAmount);
  const field = "rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <fieldset className="space-y-2 rounded border border-slate-200 p-3 text-sm" disabled={disabled}>
      <legend className="px-1 font-medium">참가자 연결</legend>
      {views.length === 0 && <p className="text-slate-500">이 행사에 등록된 참가자가 없습니다. 행사 화면에서 먼저 등록해 주세요.</p>}
      <label className="block">
        참가자 검색 (학번·이름)
        <input className={`${field} w-full`} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {matches.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded border border-slate-200" aria-label="참가자 검색 결과">
          {matches.map((v) => (
            <li key={v.participant.id} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1">
                {v.label}
                <span className="ml-1 text-xs text-slate-500">{EVENT_FEE_KIND_LABELS[v.feeKind]}</span>
              </span>
              <button
                type="button"
                className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                disabled={links.length >= MAX_EVENT_LINKS}
                onClick={() => {
                  onChange([...links, { participant_id: v.participant.id, amount: "" }]);
                  setQuery("");
                }}
              >
                추가
              </button>
            </li>
          ))}
        </ul>
      )}
      {links.length > 0 && (
        <ul className="space-y-2" aria-label="연결한 참가자">
          {links.map((l, i) => {
            const v = byId.get(l.participant_id);
            const label = v?.label ?? `참가자 #${l.participant_id}`;
            const parsed = /^\d+$/.test(l.amount) ? Number(l.amount) : null;
            const owed = v?.due == null ? null : Math.max(v.due - v.paid, 0);
            return (
              <li key={l.participant_id} className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="flex-1">
                    {label}
                    {v?.noCohortFee && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">회비 기준 없음</span>}
                  </span>
                  <input
                    aria-label={`${label} 금액`}
                    inputMode="numeric"
                    className={`${field} w-32`}
                    value={l.amount}
                    onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, amount: e.target.value.trim() } : x)))}
                  />
                  <button type="button" className="text-xs text-slate-600 underline" onClick={() => onChange(links.filter((_, j) => j !== i))}>
                    빼기
                  </button>
                </div>
                {v && (
                  <p className="text-xs text-slate-500">
                    {EVENT_FEE_KIND_LABELS[v.feeKind]} ·{" "}
                    {parsed != null
                      ? eventCheckText(checkEventPayment(v.due, v.paid, parsed))
                      : v.due == null
                        ? "참가비 기준 없음"
                        : owed! > 0
                          ? `남은 금액 ${formatWon(owed!)}`
                          : `기준 ${formatWon(v.due)}`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-slate-600">
        연결 {links.length}명 · {formatWon(sum)}
        {txAmount != null && !error && ` · 미연결 ${formatWon(txAmount - sum)}`}
      </p>
      {error && links.length > 0 && <p role="alert" className="text-red-600">{error}</p>}
    </fieldset>
  );
}
