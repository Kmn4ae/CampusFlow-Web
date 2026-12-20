import { PAY_STATE_LABELS, STUDENT_STATUS_LABELS, type StudentFee } from "../lib/fees";
import { formatWon } from "../lib/ledgerFormat";
import { ENTRY_TYPE_LABELS, REFUND_REASON_LABELS, type CalcState, type RefundResult } from "../lib/refund";
import type { FeePolicyBody, RefundReason, Student } from "../types/ledger";

const field = "rounded border border-slate-300 px-2 py-1 text-sm";
const REASONS = Object.keys(REFUND_REASON_LABELS) as RefundReason[];

/**
 * The calculator's inputs and its working, for the fee settings page and the refund form. The arithmetic is
 * calculateRefund's: this shows the student's money, takes the reason / semesters / items received, and lists the lines.
 * `policy` is the one in force (null = none: only an overpayment can be calculated).
 */
export default function RefundCalculator(props: {
  student: Student;
  fee: StudentFee | undefined;
  policy: FeePolicyBody | null;
  state: CalcState;
  result: RefundResult | null;
  disabled?: boolean;
  onChange(s: CalcState): void;
}) {
  const { student, fee, policy, state, result, disabled, onChange } = props;
  const set = (patch: Partial<CalcState>) => onChange({ ...state, ...patch });
  const rules = state.reason !== "overpayment";
  return (
    <fieldset className="space-y-2 text-sm" disabled={disabled}>
      <dl className="grid max-w-md grid-cols-[7rem_1fr] gap-y-0.5">
        <dt className="text-slate-500">순납부액</dt>
        <dd>
          {formatWon(fee?.paid ?? 0)}
          {fee && fee.refunded > 0 && <span className="ml-1 text-xs text-slate-500">(환불 {formatWon(fee.refunded)} 뺌)</span>}
        </dd>
        <dt className="text-slate-500">회비 기준</dt>
        <dd>{fee?.due == null ? <span className="text-amber-700">기준 없음</span> : `${formatWon(fee.due)} · ${PAY_STATE_LABELS[fee.state]}`}</dd>
        <dt className="text-slate-500">입학 구분</dt>
        <dd>{ENTRY_TYPE_LABELS[student.entry_type]}</dd>
        <dt className="text-slate-500">학적</dt>
        <dd>{STUDENT_STATUS_LABELS[student.status]}</dd>
      </dl>
      <label className="block">
        환불 사유
        <select
          aria-label="환불 사유"
          className={`${field} ml-1`}
          value={state.reason}
          onChange={(e) => set({ reason: e.target.value as RefundReason })}
        >
          {REASONS.map((r) => <option key={r} value={r}>{REFUND_REASON_LABELS[r]}</option>)}
        </select>
      </label>
      {rules && (
        <>
          <label className="block">
            등록한 학기 수
            <input
              aria-label="등록한 학기 수"
              inputMode="numeric"
              className={`${field} ml-1 w-16`}
              value={state.consumed}
              onChange={(e) => set({ consumed: e.target.value.trim() })}
            />
          </label>
          {policy && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={state.withinEarly} onChange={(e) => set({ withinEarly: e.target.checked })} />
              신청 기한({policy.early_days}일) 이내 신청 (환불율 100%)
            </label>
          )}
          {policy && policy.personal_items.length > 0 && (
            <fieldset className="space-y-1">
              <legend>이미 받은 개인 물품(수량)</legend>
              {policy.personal_items.map((it) => (
                <label key={it.name} className="mr-3 inline-flex items-center gap-1">
                  {it.name} {formatWon(it.unit_cost)}
                  <input
                    aria-label={`${it.name} 수량`}
                    inputMode="numeric"
                    className={`${field} w-14`}
                    value={state.qty[it.name] ?? ""}
                    onChange={(e) => set({ qty: { ...state.qty, [it.name]: e.target.value.trim() } })}
                  />
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {rules && !policy && (
        <p role="status" className="text-amber-700">
          적용 중인 환불 세칙이 없어 계산할 수 없습니다. 회비 설정의 '환불 세칙'에서 세칙을 요청·승인받거나, 금액을 직접 정하고 사유를 적어 주세요.
        </p>
      )}
      {result && (
        <div role="status" aria-label="계산 근거" className="space-y-0.5 rounded border border-slate-200 bg-slate-50 p-2">
          <p className="font-medium">
            계산된 환불 금액 {formatWon(result.calculatedAmount)} <span className="font-normal text-slate-500">(환불율 {Math.round(result.appliedRate * 1000) / 10}%)</span>
          </p>
          <ul className="list-inside list-disc text-xs text-slate-600">
            {result.basis.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}
    </fieldset>
  );
}
