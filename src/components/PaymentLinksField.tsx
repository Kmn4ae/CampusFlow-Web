import { useState } from "react";
import { formatWon, MAX_AMOUNT } from "../lib/ledgerFormat";
import { checkPaymentAgainstCohort, cohortLabel, remaining, STUDENT_STATUS_LABELS, type StudentFee } from "../lib/fees";
import type { Student } from "../types/ledger";
import Button from "./ui/Button";
import FormField from "./ui/FormField";
import Input from "./ui/Input";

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

  return (
    <fieldset className="min-w-0 space-y-3 border-t border-surface-muted pt-3 text-sm" disabled={disabled}>
      <legend className="pr-2 font-semibold text-ink">학생 연결</legend>
      <FormField label="학번·이름 검색">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} />
      </FormField>
      {matches.length > 0 && (
        <ul className="divide-y divide-surface-muted rounded-lg border border-surface-muted" aria-label="검색 결과">
          {matches.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-2 py-1">
              <span className="min-w-0 flex-1">
                {s.student_no} {s.name}
                <span className="ml-1 text-xs text-ink-muted">
                  {cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}
                </span>
              </span>
              <Button
                size="sm"
                onClick={() => {
                  onChange([...links, { student_id: s.id, amount: "" }]);
                  setQuery("");
                }}
              >
                추가
              </Button>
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
                  <span className="min-w-0 flex-1">
                    {label}
                    {cohortText && <span className="ml-1 text-xs text-ink-muted">({cohortText})</span>}
                  </span>
                  <div className="w-32 shrink-0">
                    <Input
                      aria-label={`${label} 금액`}
                      inputMode="numeric"
                      className="text-right tabular-nums"
                      value={l.amount}
                      onChange={(e) => onChange(links.map((x, j) => (j === i ? { ...x, amount: e.target.value.trim() } : x)))}
                    />
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => onChange(links.filter((_, j) => j !== i))}>
                    빼기
                  </Button>
                </div>
                {!check && s && (
                  <p className="text-xs text-ink-muted">
                    {cohortText} · {reference}
                  </p>
                )}
                {check && (
                  <p
                    className={`text-xs ${
                      check.status === "match"
                        ? "text-success"
                        : check.status === "short"
                          ? "text-warning"
                          : check.status === "over"
                            ? "text-danger"
                            : "text-ink-muted"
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
      <p className="text-xs tabular-nums text-ink-muted">
        연결 {links.length}명 · {formatWon(sum)}
        {txAmount != null && !error && ` · 미연결 ${formatWon(txAmount - sum)}`}
      </p>
      {error && links.length > 0 && <p role="alert" className="text-danger">{error}</p>}
    </fieldset>
  );
}
