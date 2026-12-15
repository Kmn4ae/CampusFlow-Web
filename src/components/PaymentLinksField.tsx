import { useState } from "react";
import { formatWon, MAX_AMOUNT } from "../lib/ledgerFormat";
import { checkPaymentAgainstCohort, cohortLabel, remaining, STUDENT_STATUS_LABELS, type StudentFee } from "../lib/fees";
import type { Student } from "../types/ledger";

/** One linked student in the form; amount stays the typed text until saved. */
export interface LinkDraft {
  student_id: number;
  amount: string;
}

export const MAX_LINKS = 100;

/** The links as set_payment_links takes them, or an error message (Korean) when one amount or the sum is wrong. */
export function checkLinks(links: LinkDraft[], txAmount: number | null): { error: string | null; sum: number } {
  let sum = 0;
  for (const l of links) {
    const n = /^\d+$/.test(l.amount) ? Number(l.amount) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > MAX_AMOUNT) return { error: "학생별 금액은 1원 이상 1억 원 이하의 정수로 적어 주세요.", sum };
    sum += n;
  }
  if (links.length > MAX_LINKS) return { error: `연결할 학생은 ${MAX_LINKS}명까지입니다.`, sum };
  if (txAmount != null && sum > txAmount) return { error: "연결한 금액의 합이 거래 금액보다 큽니다.", sum };
  return { error: null, sum };
}

/**
 * 학생 연결 on a 학생회비 income row: search by 학번 or name. A new link's amount starts empty (typed from the bank
 * record, so a default cannot hide one student's over- and another's under-payment); what is owed is shown beside it.
 */
export default function PaymentLinksField({
  students,
  fees,
  links,
  txAmount,
  disabled,
  onChange,
}: {
  students: Student[];
  fees: Map<number, StudentFee>;
  links: LinkDraft[];
  txAmount: number | null;
  disabled?: boolean;
  onChange(links: LinkDraft[]): void;
}) {
  const [query, setQuery] = useState("");
  const byId = new Map(students.map((s) => [s.id, s]));
  const linked = new Set(links.map((l) => l.student_id));
  const q = query.trim();
  const matches = q === "" ? [] : students.filter((s) => !linked.has(s.id) && (s.student_no.startsWith(q) || s.name.includes(q))).slice(0, 10);
  const { error, sum } = checkLinks(links, txAmount);
  const field = "rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <fieldset className="space-y-2 rounded border border-slate-200 p-3 text-sm" disabled={disabled}>
      <legend className="px-1 font-medium">학생 연결</legend>
      <label className="block">
        학번·이름 검색
        <input className={`${field} w-full`} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {matches.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded border border-slate-200" aria-label="검색 결과">
          {matches.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1">
                {s.student_no} {s.name}
                <span className="ml-1 text-xs text-slate-500">
                  {cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}
                </span>
              </span>
              <button
                type="button"
                className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                onClick={() => {
                  onChange([...links, { student_id: s.id, amount: "" }]);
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
        <ul className="space-y-2" aria-label="연결한 학생">
          {links.map((l, i) => {
            const s = byId.get(l.student_id);
            const label = s ? `${s.student_no} ${s.name}` : `학생 #${l.student_id}`;
            const parsed = /^\d+$/.test(l.amount) ? Number(l.amount) : null;
            const check = parsed != null && s ? checkPaymentAgainstCohort(fees.get(l.student_id), parsed) : null;
            const cohortText = s ? cohortLabel(s.cohort) : "";
            const f = fees.get(l.student_id);
            const owed = remaining(f);
            const reference =
              f?.due == null ? "회비 기준 없음" : owed! > 0 ? `남은 금액 ${formatWon(owed!)}` : `기준 ${formatWon(f.due)}`;
            return (
              <li key={l.student_id} className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="flex-1">
                    {label}
                    {cohortText && <span className="ml-1 text-xs text-slate-500">({cohortText})</span>}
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
                {!check && s && (
                  <p className="text-xs text-slate-500">
                    {cohortText} · {reference}
                  </p>
                )}
                {check && (
                  <p
                    className={`text-xs ${
                      check.status === "match"
                        ? "text-emerald-700"
                        : check.status === "short"
                          ? "text-amber-700"
                          : check.status === "over"
                            ? "text-rose-700"
                            : "text-slate-500"
                    }`}
                  >
                    {check.due == null
                      ? `${cohortText} 회비 기준 없음`
                      : check.status === "match"
                        ? `${cohortText} 기준 ${formatWon(check.due)} · 기준 일치(완납)`
                        : check.status === "short"
                          ? `${cohortText} 기준 ${formatWon(check.due)} · ${formatWon(check.diff)} 부족(부분 납부)`
                          : `${cohortText} 기준 ${formatWon(check.due)} · ${formatWon(check.diff)} 초과(돌려줄 금액)`}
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
