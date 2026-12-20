import { formatWon } from "../../lib/ledgerFormat";
import type { SettlementReport, SettlementSum } from "../../types/settlement";
import { NUM, SHORT, TABLE, TD, TH } from "./tableStyle";

interface Signer {
  title: string;
  name: string;
}

const HEADER = `${TH} text-center`;
const TOTAL = "bg-slate-50 font-semibold";
const H2 = "mb-1 mt-5 text-sm font-semibold print:mt-3";
const ROW = "break-inside-avoid";
// A header row is repeated on every printed page.
const HEAD = "print:table-header-group";

function SumTable({ title, rows, side }: { title: string; rows: SettlementSum[]; side: "income" | "expense" }) {
  if (rows.length === 0) return null;
  return (
    <section className="break-inside-avoid">
      <h2 className={H2}>{title}</h2>
      <table className={`${TABLE} w-full`}>
        <thead className={HEAD}>
          <tr>
            <th className={HEADER}>항목</th>
            <th className={HEADER}>건수</th>
            <th className={HEADER}>금액</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={ROW}>
              <td className={SHORT}>{r.name}</td>
              <td className={NUM}>{r.count}</td>
              <td className={NUM}>{formatWon(r[side])}</td>
            </tr>
          ))}
          <tr className={`${ROW} ${TOTAL}`}>
            <th scope="row" className={`${HEADER} text-center`}>합계</th>
            <td className={NUM}>{rows.reduce((n, r) => n + r.count, 0)}</td>
            <td className={NUM}>{formatWon(rows.reduce((n, r) => n + r[side], 0))}</td>
          </tr>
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
        <table className={`${TABLE} w-full`}>
          <tbody>
            {summary.map(([label, value]) => (
              <tr key={label} className={ROW}>
                <th className={`${HEADER} w-1/3`} scope="row">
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
          <table className={`${TABLE} w-full`}>
            <thead className={HEAD}>
              <tr>
                <th className={HEADER}>행사</th>
                <th className={HEADER}>건수</th>
                <th className={HEADER}>수입</th>
                <th className={HEADER}>지출</th>
              </tr>
            </thead>
            <tbody>
              {report.events.map((e) => (
                <tr key={e.name} className={ROW}>
                  <td className={SHORT}>{e.name}</td>
                  <td className={NUM}>{e.count}</td>
                  <td className={NUM}>{formatWon(e.income)}</td>
                  <td className={NUM}>{formatWon(e.expense)}</td>
                </tr>
              ))}
              <tr className={`${ROW} ${TOTAL}`}>
                <th scope="row" className={HEADER}>합계</th>
                <td className={NUM}>{report.events.reduce((n, e) => n + e.count, 0)}</td>
                <td className={NUM}>{formatWon(report.events.reduce((n, e) => n + e.income, 0))}</td>
                <td className={NUM}>{formatWon(report.events.reduce((n, e) => n + e.expense, 0))}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h2 className={H2}>거래 내역</h2>
        {report.rows.length === 0 ? (
          <p className="text-sm">이 기간에 승인된 거래가 없습니다.</p>
        ) : (
          <table className={`${TABLE} w-full`}>
            <thead className={HEAD}>
              <tr>
                <th className={HEADER}>날짜</th>
                <th className={HEADER}>항목</th>
                <th className={HEADER}>행사</th>
                <th className={HEADER}>적요</th>
                <th className={HEADER}>수입</th>
                <th className={HEADER}>지출</th>
                <th className={HEADER}>잔액</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className={ROW}>
                  <td className={SHORT}>{r.occurred_on}</td>
                  <td className={SHORT}>{r.category}</td>
                  <td className={SHORT}>{r.event}</td>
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
        <section className="mt-8 break-inside-avoid print:mt-5" aria-label="결재자 서명란">
          {/* One table with the same border model as the others, so no edge is clipped at the page's right side */}
          <table className={`${TABLE} ml-auto`}>
            <thead>
              <tr>
                {signers.map((s, i) => (
                  <th key={i} className={`${HEADER} w-28 text-center`}>{s.title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {signers.map((s, i) => (
                  <td key={i} className={`${TD} h-8 text-center`}>{s.name}</td>
                ))}
              </tr>
              <tr>
                {signers.map((_, i) => (
                  <td key={i} className={`${TD} h-14`} aria-label="서명 칸" />
                ))}
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </article>
  );
}
