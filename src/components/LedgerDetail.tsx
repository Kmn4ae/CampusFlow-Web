import { useState } from "react";
import { axisTicks, byCategory, monthBars, monthly, type BarRow, type MonthRow } from "../lib/ledgerCharts";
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

const monthText = (r: MonthRow) =>
  `${r.label} · 수입 ${formatWon(r.income)} · 지출 ${formatWon(r.expense)} · 월말 잔액 ${formatWon(r.balance)}`;

/**
 * End-of-month balance: amount gridlines, a label under every month, and the month's income, expense and balance
 * on hover or keyboard focus. The SVG line stretches to the plot; labels and dots are HTML so they keep their shape.
 */
function BalanceLine({ rows }: { rows: MonthRow[] }) {
  const [at, setAt] = useState<number | null>(null);
  const values = rows.map((r) => r.balance);
  const ticks = axisTicks(Math.min(0, ...values), Math.max(0, ...values)); // zero always on the axis
  const hi = ticks[0];
  const lo = ticks[ticks.length - 1];
  const top = (v: number) => ((hi - v) / (hi - lo)) * 100; // % from the top of the plot
  const left = (i: number) => ((i + 0.5) / rows.length) * 100; // % from the left: the middle of the month's column
  const last = rows[rows.length - 1];
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm font-medium text-slate-900">월별 누적 잔액</figcaption>
      <div className="relative h-48 pl-24">
        {ticks.map((t) => (
          <div key={t} className="absolute left-0 right-0" style={{ top: `${top(t)}%` }}>
            <span className="absolute left-0 w-[5.5rem] -translate-y-1/2 text-right text-xs text-slate-500">{formatWon(t)}</span>
            <span className={`absolute left-24 right-0 border-t ${t === 0 ? "border-slate-400" : "border-slate-200"}`} />
          </div>
        ))}
        <div className="relative h-full">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            role="img"
            aria-label={`월별 누적 잔액 추이, ${last.label} 말 ${formatWon(last.balance)}`}
          >
            <polyline
              fill="none"
              stroke="#0f172a"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              points={rows.map((r, i) => `${left(i)},${top(r.balance)}`).join(" ")}
            />
          </svg>
          {rows.map((r, i) => (
            <span
              key={r.key}
              className={`absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ${at === i ? "bg-slate-900 ring-4 ring-slate-900/20" : "bg-slate-700"}`}
              style={{ left: `${left(i)}%`, top: `${top(r.balance)}%` }}
            />
          ))}
          <ul aria-label="월별 금액" className="absolute inset-0 flex">
            {rows.map((r, i) => (
              <li
                key={r.key}
                tabIndex={0}
                aria-label={monthText(r)}
                onMouseEnter={() => setAt(i)}
                onMouseLeave={() => setAt(null)}
                onFocus={() => setAt(i)}
                onBlur={() => setAt(null)}
                className={`flex-1 outline-none ${at === i ? "bg-slate-900/5" : ""}`}
              />
            ))}
          </ul>
          {at != null && (
            <div
              role="tooltip"
              className={`pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow ${
                at < rows.length / 2 ? "" : "-translate-x-full"
              }`}
              style={{ left: `${left(at)}%` }}
            >
              <p className="font-medium">{rows[at].label}</p>
              <p>수입 {formatWon(rows[at].income)}</p>
              <p>지출 {formatWon(rows[at].expense)}</p>
              <p>월말 잔액 {formatWon(rows[at].balance)}</p>
            </div>
          )}
        </div>
      </div>
      <div className="flex pl-24 text-xs text-slate-500">
        {rows.map((r) => (
          <span key={r.key} className="flex-1 text-center">
            {r.label}
          </span>
        ))}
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
