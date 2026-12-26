import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import RefundCalculator from "./RefundCalculator";
import StudentPicker from "./StudentPicker";
import Button from "./ui/Button";
import Card from "./ui/Card";
import { openRefundWarning, type StudentFee } from "../lib/fees";
import { formatWon } from "../lib/ledgerFormat";
import { INITIAL_CALC, calcToQuery, calculateRefund, toInput, type CalcState } from "../lib/refund";
import type { FeeData, FeePolicy } from "../types/ledger";

/** 환불 계산기: a student's money and the rules in, the refund and its working out; "환불 지출 작성" opens the form with it filled in. */
export default function RefundCalcTab({
  data,
  fees,
  policy,
  writable,
}: {
  data: FeeData;
  fees: Map<number, StudentFee>;
  policy: FeePolicy | null;
  writable: boolean;
}) {
  const navigate = useNavigate();
  const [studentId, setStudentId] = useState<number | null>(null);
  const [state, setState] = useState<CalcState>(INITIAL_CALC);
  const student = data.students.find((s) => s.id === studentId) ?? null;
  const fee = student ? fees.get(student.id) : undefined;
  const input = useMemo(
    () => (student ? toInput(state, student, { netPaid: fee?.paid ?? 0, due: fee?.due ?? null }, policy?.policy ?? null) : null),
    [state, student, fee, policy],
  );
  const result = input ? calculateRefund(input) : null;
  return (
    <Card className="max-w-xl space-y-3 text-sm">
      <StudentPicker students={data.students} value={studentId} onChange={setStudentId} />
      {student && (
        <RefundCalculator
          student={student}
          fee={fee}
          policy={policy?.policy ?? null}
          state={state}
          result={result}
          warning={openRefundWarning(data, student.id)}
          onChange={setState}
        />
      )}
      {student && writable && (
        <div className="space-y-1">
          <Button
            variant="primary"
            disabled={result == null || result.calculatedAmount < 1}
            onClick={() => navigate(`/ledger/new?${calcToQuery(student.id, state)}`)}
          >
            환불 지출 작성
          </Button>
          {result != null && result.calculatedAmount < 1 && (
            <p className="text-xs text-ink-muted">환불할 금액이 0원이면 지출을 만들 수 없습니다(지출은 1원 이상).</p>
          )}
          {result == null && policy != null && state.reason !== "overpayment" && (
            <p className="text-xs text-warning">환불 계산에 필요한 값을 확인하세요(등록한 학기 수 0~20, 물품 수량 0~100).</p>
          )}
          {result == null && state.reason !== "overpayment" && !policy && (
            <p className="text-xs text-ink-muted">
              세칙 없이 환불하려면 장부에서 '환불' 지출을 직접 작성해 금액과 사유를 적을 수 있습니다.{" "}
              <Button size="sm" onClick={() => navigate(`/ledger/new?${calcToQuery(student.id, state)}`)}>
                직접 작성
              </Button>
            </p>
          )}
        </div>
      )}
      {student && fee && fee.paid > 0 && <p className="text-xs text-ink-muted">순납부액 {formatWon(fee.paid)} 기준</p>}
    </Card>
  );
}
