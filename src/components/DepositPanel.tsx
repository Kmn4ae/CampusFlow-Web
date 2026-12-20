import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { notify } from "./Toast";
import type { DepositMatch } from "../lib/bankMatch";
import { kstText } from "../lib/bank";
import { createFromDeposit } from "../lib/db/deposits";
import { listCategories } from "../lib/db/ledger";
import { formatWon } from "../lib/ledgerFormat";
import type { OrgContextValue } from "../types/org";

const th = "border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600";
const td = "border border-slate-200 px-2 py-1";

/**
 * 입금 정리: student deposits turned into 학생회비 transactions in one go. The table is the preview: 확실 rows are
 * ticked, 확인 필요 rows only when the officer ticks them (and picks the student when several fit). Nothing is created
 * before that, so nothing is left half-made. Approval stays with 총무·학회장, one transaction at a time.
 */
export default function DepositPanel({ ctx, matches, onChanged }: { ctx: OrgContextValue; matches: DepositMatch[] | null; onChanged(): void }) {
  const [ticked, setTicked] = useState<Map<number, boolean>>(new Map()); // row id → the officer's choice
  const [chosen, setChosen] = useState<Map<number, number>>(new Map()); // row id → student id, when several fit
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The list a run was made from: its rows stay locked until the reload brings a new list, or a second click would
  // make the same deposit again
  const [spent, setSpent] = useState<DepositMatch[] | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false; // leaving the page stops a run between two deposits (never in the middle of one)
    };
  }, []);
  // After a partial failure the reload can empty the list: the message about what was and was not made stays
  if ((!matches || matches.length === 0) && !error) return null;
  const rows = matches ?? [];

  const studentOf = (m: DepositMatch) => (m.candidates.length === 1 ? m.candidates[0] : m.candidates.find((c) => c.student.id === chosen.get(m.row.id)));
  const existingOf = (m: DepositMatch) => studentOf(m)?.existing ?? [];
  const isOn = (m: DepositMatch) => existingOf(m).length === 0 && studentOf(m) != null && (ticked.get(m.row.id) ?? m.kind === "sure");
  const locked = busy || spent === matches;
  const todo = rows.filter(isOn);
  const sure = rows.filter((m) => m.kind === "sure").length;

  const run = async () => {
    const orgId = ctx.organization?.id;
    const yearId = ctx.year?.id;
    if (orgId == null || yearId == null) return;
    if (!window.confirm(`선택한 ${todo.length}건의 학생회비 거래를 만들어 제출하고 은행 입금과 연결합니다. 계속할까요?`)) return;
    setBusy(true);
    setError(null);
    let done = 0;
    let at: DepositMatch | null = null;
    try {
      const fee = (await listCategories(orgId)).find((c) => c.student_fee);
      if (!fee) throw new Error("학생회비 항목을 찾지 못했습니다.");
      for (const m of todo) {
        if (!mounted.current) break;
        at = m;
        await createFromDeposit({ yearId, feeCategoryId: fee.id, row: m.row, student: studentOf(m)!.student });
        done++;
      }
      notify(mounted.current ? `${done}건의 학생회비 거래를 만들어 제출했습니다.` : `화면을 벗어나 ${done}건에서 멈췄습니다.`);
    } catch (e) {
      const where = at ? `${kstText(at.row.occurred_at)} ${at.row.counterparty} 입금에서 멈췄습니다. ` : "";
      setError(`${done}건을 처리했습니다. ${where}${e instanceof Error ? e.message : "요청을 처리하지 못했습니다."}`);
    } finally {
      setBusy(false);
      setSpent(matches);
      onChanged(); // reload either way: what was made leaves the list, a submitted transaction shows up as a pairing candidate
    }
  };

  return (
    <section aria-label="입금 정리" className="space-y-2 rounded border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-slate-900">
        입금 정리 · 확실 {sure}건 · 확인 필요 {rows.length - sure}건
      </h3>
      <p className="text-xs text-slate-600">
        이름과 학번 뒤 3자리(또는 전체 학번)가 맞는 학생회비 입금입니다. 체크한 입금마다 학생회비 거래를 만들어 제출하고 은행 입금과 연결하며, 승인은 건마다 총무·학회장이 합니다.
      </p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows.length > 0 && (
        <>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {["", "일시", "보낸분/받는분", "입금", "학생", "기준 회비", "상태"].map((h, i) => (
                  <th key={i} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const picked = studentOf(m);
                const existing = existingOf(m);
                const blocked = existing.length > 0;
                return (
                  <tr key={m.row.id} className="align-top">
                    <td className={td}>
                      <input
                        type="checkbox"
                        aria-label={`${m.row.counterparty} 입금 선택`}
                        checked={isOn(m)}
                        disabled={locked || blocked || picked == null}
                        onChange={(e) => setTicked(new Map(ticked).set(m.row.id, e.target.checked))}
                      />
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{kstText(m.row.occurred_at)}</td>
                    <td className={td}>
                      {m.row.counterparty}
                      {m.row.remit_memo && <span className="block text-xs text-slate-500">{m.row.remit_memo}</span>}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{formatWon(m.row.in_amount)}</td>
                    <td className={td}>
                      {m.candidates.length === 1 ? (
                        `${m.candidates[0].student.name}(${m.candidates[0].student.student_no})`
                      ) : (
                        <select
                          aria-label={`${m.row.counterparty} 학생 선택`}
                          className="rounded border border-slate-300 px-1 py-0.5 text-sm"
                          value={chosen.get(m.row.id) ?? ""}
                          disabled={locked}
                          onChange={(e) => setChosen(new Map(chosen).set(m.row.id, Number(e.target.value)))}
                        >
                          <option value="">학생 선택</option>
                          {m.candidates.map((c) => (
                            <option key={c.student.id} value={c.student.id}>{c.student.name}({c.student.student_no})</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{picked?.due != null ? formatWon(picked.due) : "—"}</td>
                    <td className={td}>
                      {blocked ? (
                        <span className="text-xs text-amber-700">
                          이 학생의 같은 금액 거래가 이미 제출되어 있습니다(
                          {existing.map((t, i) => (
                            <span key={t.id}>
                              {i > 0 && ", "}
                              <Link to={`/ledger/${t.id}`} className="underline">거래 #{t.id}</Link>
                            </span>
                          ))}
                          ). 아래 목록의 '거래 찾기'로 연결해 주세요.
                        </span>
                      ) : m.kind === "sure" ? (
                        <span className="text-xs text-green-700">확실</span>
                      ) : (
                        <span className="text-xs text-amber-700">확인 필요 · {m.reason}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button type="button" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={locked || todo.length === 0} onClick={() => void run()}>
          {busy ? "만드는 중…" : `선택한 ${todo.length}건 만들기`}
        </button>
        </>
      )}
    </section>
  );
}
