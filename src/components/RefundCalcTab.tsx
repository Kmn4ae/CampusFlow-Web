import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import RefundCalculator from "./RefundCalculator";
import StudentPicker from "./StudentPicker";
import { btn, primary } from "./FeeTabs";
import type { StudentFee } from "../lib/fees";
import { formatWon } from "../lib/ledgerFormat";
import { INITIAL_CALC, calcToQuery, calculateRefund, toInput, type CalcState } from "../lib/refund";
import type { FeePolicy, Student } from "../types/ledger";

/** 환불 계산기: a student's money and the rules in, the refund and its working out; "환불 지출 작성" opens the form with it filled in. */
export default function RefundCalcTab({
  students,
  fees,
  policy,
  writable,
}: {
  students: Student[];
  fees: Map<number, StudentFee>;
  policy: FeePolicy | null;
  writable: boolean;
}) {
  const navigate = useNavigate();
  const [studentId, setStudentId] = useState<number | null>(null);
  const [state, setState] = useState<CalcState>(INITIAL_CALC);
  const student = students.find((s) => s.id === studentId) ?? null;
  const fee = student ? fees.get(student.id) : undefined;
  const input = useMemo(
    () => (student ? toInput(state, student, { netPaid: fee?.paid ?? 0, due: fee?.due ?? null }, policy?.policy ?? null) : null),
    [state, student, fee, policy],
  );
  const result = input ? calculateRefund(input) : null;
  return (
    <div className="max-w-xl space-y-3 text-sm">
      <StudentPicker students={students} value={studentId} onChange={setStudentId} />
      {student && (
        <RefundCalculator student={student} fee={fee} policy={policy?.policy ?? null} state={state} result={result} onChange={setState} />
      )}
      {student && writable && (
        <div className="space-y-1">
          <button
            type="button"
            className={primary}
            disabled={result == null || result.calculatedAmount < 1}
            onClick={() => navigate(`/ledger/new?${calcToQuery(student.id, state)}`)}
          >
            환불 지출 작성
          </button>
          {result != null && result.calculatedAmount < 1 && (
            <p className="text-xs text-slate-600">환불할 금액이 0원이면 지출을 만들 수 없습니다(지출은 1원 이상).</p>
          )}
          {result == null && policy != null && state.reason !== "overpayment" && (
            <p className="text-xs text-amber-700">환불 계산에 필요한 값을 확인하세요(등록한 학기 수 0~20, 물품 수량 0~100).</p>
          )}
          {result == null && state.reason !== "overpayment" && !policy && (
            <p className="text-xs text-slate-600">
              세칙 없이 환불하려면 장부에서 '환불' 지출을 직접 작성해 금액과 사유를 적을 수 있습니다.{" "}
              <button type="button" className={btn} onClick={() => navigate(`/ledger/new?${calcToQuery(student.id, state)}`)}>
                직접 작성
              </button>
            </p>
          )}
        </div>
      )}
      {student && fee && fee.paid > 0 && <p className="text-xs text-slate-500">순납부액 {formatWon(fee.paid)} 기준</p>}
    </div>
  );
}
