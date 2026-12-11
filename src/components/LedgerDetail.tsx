import { byCategory, monthBars, monthly, type BarRow, type MonthRow } from "../lib/ledgerCharts";
import { formatWon } from "../lib/ledgerFormat";
import type { Category, LedgerTotals, Transaction } from "../types/ledger";
import type { FiscalYear } from "../types/org";

export type Metric = "carryover" | "income" | "expense" | "balance";

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Horizontal bars, widths relative to the largest value; amounts and shares stay readable as text. */
function Bars({ title, rows, color }: { title: string; rows: BarRow[]; color: string }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm font-medium text-slate-900">{title}</figcaption>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[6rem_1fr_9rem] items-center gap-2 text-xs">
            <span className="truncate text-slate-600">{r.label}</span>
            <span className="h-3 rounded bg-slate-100">
              <span className={`block h-3 rounded ${color}`} style={{ width: `${(Math.abs(r.value) / max) * 100}%` }} />
            </span>
            <span className="text-right text-slate-700">
              {formatWon(r.value)}
              {r.share > 0 && <span className="ml-1 text-slate-400">{pct(r.share)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** End-of-month balance as an SVG line (stretched to the panel width), with a zero line when it goes negative. */
function BalanceLine({ rows }: { rows: MonthRow[] }) {
  const values = rows.map((r) => r.balance);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values, lo + 1); // zero stays inside, so an all-negative year still shows the zero line
  const x = (i: number) => (rows.length === 1 ? 50 : (i / (rows.length - 1)) * 100);
  const y = (v: number) => 38 - ((v - lo) / (hi - lo)) * 36;
  const last = rows[rows.length - 1];
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm font-medium text-slate-900">월별 누적 잔액</figcaption>
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        className="h-32 w-full rounded bg-slate-50"
        role="img"
        aria-label={`월별 누적 잔액 추이, ${last.label} 말 ${formatWon(last.balance)}`}
      >
        {lo < 0 && <line x1="0" x2="100" y1={y(0)} y2={y(0)} stroke="#cbd5e1" strokeWidth="0.3" />}
        <polyline
          fill="none"
          stroke="#0f172a"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
          points={rows.map((r, i) => `${x(i)},${y(r.balance)}`).join(" ")}
        />
      </svg>
      <div className="flex justify-between text-xs text-slate-500">
        <span>{rows[0].label}</span>
        <span>{last.label}</span>
      </div>
    </figure>
  );
}

const Empty = ({ text }: { text: string }) => <p className="text-sm text-slate-500">{text}</p>;

/** The panel under the dashboard cards for the selected card. entries: ledger_entries of the year (approved). */
export default function LedgerDetail({
  metric,
  entries,
  categories,
  totals,
  year,
}: {
  metric: Metric;
  entries: Transaction[];
  categories: Category[];
  totals: LedgerTotals;
  year: FiscalYear;
}) {
  const months = monthly(entries, year);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  let body;
  if (metric === "carryover") {
    const rows = entries.filter((e) => e.kind === "carryover");
    body = (
      <>
        {rows.length === 0 ? (
          <Empty text="승인된 이월금이 없습니다." />
        ) : (
          <ul className="text-sm">
            {rows.map((e) => (
              <li key={e.id}>
                {e.occurred_on} · {e.summary} · {formatWon(e.amount)}
              </li>
            ))}
          </ul>
        )}
        <Bars
          title="자금 구성"
          color="bg-slate-700"
          rows={[
            { label: "이월금", value: totals.carryover, share: 0 },
            { label: "수입", value: totals.income, share: 0 },
            { label: "지출", value: totals.expense, share: 0 },
            { label: "현재 잔액", value: totals.balance, share: 0 },
          ]}
        />
      </>
    );
  } else if (metric === "income" || metric === "expense") {
    const word = metric === "income" ? "수입" : "지출";
    const color = metric === "income" ? "bg-emerald-600" : "bg-rose-600";
    const cats = byCategory(entries, metric, names);
    body =
      cats.length === 0 ? (
        <Empty text={`승인된 ${word}이 없습니다.`} />
      ) : (
        <>
          <Bars title={`항목별 ${word}`} rows={cats} color={color} />
          <Bars title={`월별 ${word}`} rows={monthBars(months, metric)} color={color} />
        </>
      );
  } else {
    body =
      entries.length === 0 ? (
        <Empty text="승인된 거래가 없습니다." />
      ) : (
        <>
          <BalanceLine rows={months} />
          <table className="w-full text-xs" aria-label="월별 수입·지출 요약">
            <thead className="text-slate-500">
              <tr>
                <th className="text-left font-normal">월</th>
                <th className="text-right font-normal">수입</th>
                <th className="text-right font-normal">지출</th>
                <th className="text-right font-normal">월말 잔액</th>
              </tr>
            </thead>
            <tbody>
              {months.map((r) => (
                <tr key={r.key} className="border-t border-slate-100">
                  <td>{r.label}</td>
                  <td className="text-right text-emerald-700">{formatWon(r.income)}</td>
                  <td className="text-right text-rose-700">{formatWon(r.expense)}</td>
                  <td className="text-right">{formatWon(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      );
  }
  return (
    <section aria-label="상세 그래프" className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      {body}
    </section>
  );
}
