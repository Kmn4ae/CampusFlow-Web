import { formatWon } from "../../lib/ledgerFormat";
import type { SettlementReport, SettlementSum } from "../../types/settlement";

interface Signer {
  title: string;
  name: string;
}

const TH = "border border-slate-400 bg-slate-100 px-2 py-1 text-center font-semibold";
const TD = "border border-slate-400 px-2 py-1";
const NUM = `${TD} text-right tabular-nums`;
const H2 = "mb-1 mt-5 text-sm font-semibold";
const ROW = "break-inside-avoid";
// A header row is repeated on every printed page.
const HEAD = "print:table-header-group";

function SumTable({ title, rows, side }: { title: string; rows: SettlementSum[]; side: "income" | "expense" }) {
  if (rows.length === 0) return null;
  return (
    <section className="break-inside-avoid">
      <h2 className={H2}>{title}</h2>
      <table className="w-full border-collapse text-xs">
        <thead className={HEAD}>
          <tr>
            <th className={TH}>항목</th>
            <th className={TH}>건수</th>
            <th className={TH}>금액</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={ROW}>
              <td className={TD}>{r.name}</td>
              <td className={NUM}>{r.count}</td>
              <td className={NUM}>{formatWon(r[side])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function ReportSheet({ report, signers }: { report: SettlementReport; signers: Signer[] }) {
  const incomes = report.categories.filter((c) => c.income > 0);
  const expenses = report.categories.filter((c) => c.expense > 0);
  const summary: [string, number][] = [
    ["기초 잔액", report.opening],
    ["기간 수입", report.periodIncome],
    ["기간 지출", report.periodExpense],
    ["기말 잔액", report.closing],
  ];

  return (
    <article className="settlement-sheet mx-auto w-full max-w-[210mm] rounded bg-white p-8 text-slate-900 shadow print:max-w-none print:rounded-none print:p-0 print:shadow-none">
      <header className="text-center">
        <h1 className="text-xl font-bold">
          {report.orgName} {report.year}년도 수지결산서
        </h1>
        {report.cabinetName && <p className="mt-1 text-sm">{report.cabinetName}</p>}
        <p className="mt-2 text-sm">
          결산 기간 {report.period.from} ~ {report.period.to}
        </p>
      </header>

      <section className="break-inside-avoid">
        <h2 className={H2}>요약</h2>
        <table className="w-full border-collapse text-xs">
          <tbody>
            {summary.map(([label, value]) => (
              <tr key={label}>
                <th className={`${TH} w-1/3`} scope="row">
                  {label}
                </th>
                <td className={NUM}>{formatWon(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <SumTable title="수입 항목별 합계" rows={incomes} side="income" />
      <SumTable title="지출 항목별 합계" rows={expenses} side="expense" />

      {report.events.length > 0 && (
        <section className="break-inside-avoid">
          <h2 className={H2}>행사별 합계</h2>
          <table className="w-full border-collapse text-xs">
            <thead className={HEAD}>
              <tr>
                <th className={TH}>행사</th>
                <th className={TH}>건수</th>
                <th className={TH}>수입</th>
                <th className={TH}>지출</th>
              </tr>
            </thead>
            <tbody>
              {report.events.map((e) => (
                <tr key={e.name} className={ROW}>
                  <td className={TD}>{e.name}</td>
                  <td className={NUM}>{e.count}</td>
                  <td className={NUM}>{formatWon(e.income)}</td>
                  <td className={NUM}>{formatWon(e.expense)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h2 className={H2}>거래 내역</h2>
        {report.rows.length === 0 ? (
          <p className="text-sm">이 기간에 승인된 거래가 없습니다.</p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className={HEAD}>
              <tr>
                <th className={TH}>날짜</th>
                <th className={TH}>항목</th>
                <th className={TH}>행사</th>
                <th className={TH}>적요</th>
                <th className={TH}>수입</th>
                <th className={TH}>지출</th>
                <th className={TH}>잔액</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className={ROW}>
                  <td className={`${TD} whitespace-nowrap`}>{r.occurred_on}</td>
                  <td className={TD}>{r.category}</td>
                  <td className={TD}>{r.event}</td>
                  <td className={TD}>
                    {r.summary}
                    {r.counterparty && ` (${r.counterparty})`}
                    {r.prior_year_correction && (
                      <span className="ml-1 rounded border border-slate-500 px-1 text-[10px]">정정</span>
                    )}
                  </td>
                  <td className={NUM}>{r.income > 0 ? formatWon(r.income) : ""}</td>
                  <td className={NUM}>{r.expense > 0 ? formatWon(r.expense) : ""}</td>
                  <td className={NUM}>{formatWon(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {signers.length > 0 && (
        <section className="mt-8 break-inside-avoid" aria-label="결재자 서명란">
          <div className="flex justify-end gap-2">
            {signers.map((s, i) => (
              <div key={i} className="w-28 border border-slate-400 text-center text-xs">
                <div className="border-b border-slate-400 bg-slate-100 py-1 font-semibold">{s.title}</div>
                <div className="py-1">{s.name}</div>
                <div className="h-14 border-t border-slate-400" aria-label="서명 칸" />
              </div>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
