import { useEffect, useState, type ReactNode } from "react";
import { ChartColumn } from "lucide-react";
import { axisTicks, byCategory, monthBars, monthly, type BarRow, type MonthRow } from "../lib/ledgerCharts";
import { formatWon } from "../lib/ledgerFormat";
import { todayKst } from "../lib/publicSettlement";
import Card from "./ui/Card";
import EmptyState from "./ui/EmptyState";
import { Table, Td, Th } from "./ui/Table";
import type { Category, LedgerTotals, Transaction } from "../types/ledger";
import type { FiscalYear } from "../types/org";

export type Metric = "carryover" | "income" | "expense" | "balance";

const pct = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`); // money was spent: never 0%
const HEADING = "text-base font-semibold text-ink";

/** Up to this month: one that has not come has no 월말 잔액 to show (a transaction dated later still brings its month in). */
function reached(rows: MonthRow[], entries: Transaction[]): MonthRow[] {
  const until = entries.reduce((day, e) => (e.occurred_on > day ? e.occurred_on : day), todayKst()).slice(0, 7);
  return rows.filter((r, i) => i === 0 || r.key <= until);
}

/** Horizontal bars, widths relative to the largest value; amounts and shares stay readable as text. */
function Bars({ title, rows, color }: { title: string; rows: BarRow[]; color: string }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  // One column set for the whole chart: a 0원 row keeps its 0% so the amounts stay aligned
  const shares = rows.some((r) => r.share > 0);
  return (
    <figure className="space-y-2">
      <figcaption><h3 className={HEADING}>{title}</h3></figcaption>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li
            key={r.label}
            className={`grid items-center gap-2 text-xs ${
              shares ? "grid-cols-[4.5rem_1fr_6.5rem_2.25rem] sm:grid-cols-[6rem_1fr_7rem_2.5rem]" : "grid-cols-[4.5rem_1fr_6.5rem] sm:grid-cols-[6rem_1fr_7rem]"
            }`}
          >
            <span className="truncate text-ink-muted">{r.label}</span>
            <span className="h-2 rounded-xs bg-surface-muted">
              <span className={`block h-2 rounded-xs ${color}`} style={{ width: `${(Math.abs(r.value) / max) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums text-ink">{formatWon(r.value)}</span>
            {shares && <span className="text-right tabular-nums text-ink-subtle">{pct(r.share)}</span>}
          </li>
        ))}
      </ul>
    </figure>
  );
}

const monthText = (r: MonthRow) =>
  `${r.label} · 수입 ${formatWon(r.income)} · 지출 ${formatWon(r.expense)} · 월말 잔액 ${formatWon(r.balance)}`;

/**
 * A plot of the year's months: amount gridlines, a label under every month, and the month's income, expense and balance on hover
 * or with the keyboard (one stop of the Tab key, the arrows go from month to month). `children` draws what stands on the grid.
 */
function MonthPlot({ title, legend, rows, come = rows.length, values, children }: {
  title: string;
  legend?: ReactNode;
  rows: MonthRow[];
  /** How many of the months have come. The others keep their place, with nothing in it and nothing to point at. */
  come?: number;
  /** What the axis has to hold. */
  values: number[];
  children: (plot: { top: (won: number) => number; left: (month: number) => number; at: number | null }) => ReactNode;
}) {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (at == null) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAt(null); // what it says lies over other months
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [at]);
  const ticks = axisTicks(Math.min(0, ...values), Math.max(0, ...values)); // zero always on the axis
  const hi = ticks[0];
  const lo = ticks[ticks.length - 1];
  const top = (v: number) => ((hi - v) / (hi - lo)) * 100; // % from the top of the plot
  const left = (i: number) => ((i + 0.5) / rows.length) * 100; // % from the left: the middle of the month's column
  return (
    <figure className="space-y-1">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-4">
        <h3 className={HEADING}>{title}</h3>
        {legend}
      </figcaption>
      <div className="relative h-56 pl-24">
        {ticks.map((t) => (
          <div key={t} className="absolute left-0 right-0" style={{ top: `${top(t)}%` }}>
            <span className="absolute left-0 w-[5.5rem] -translate-y-1/2 text-right text-xs tabular-nums text-ink-muted">{formatWon(t)}</span>
            <span className={`absolute left-24 right-0 border-t ${t === 0 ? "border-line-strong" : "border-surface-muted"}`} />
          </div>
        ))}
        <div className="relative h-full">
          {children({ top, left, at })}
          <ul aria-label="월별 금액" className="absolute inset-y-0 left-0 flex" style={{ width: `${(come / rows.length) * 100}%` }}>
            {rows.slice(0, come).map((r, i) => (
              <li
                key={r.key}
                tabIndex={i === (at ?? 0) ? 0 : -1}
                aria-label={monthText(r)}
                onMouseEnter={() => setAt(i)}
                onMouseLeave={() => setAt(null)}
                onFocus={() => setAt(i)}
                onBlur={() => setAt(null)}
                onKeyDown={({ key, currentTarget: li }) => {
                  const next = key === "ArrowRight" ? li.nextElementSibling : key === "ArrowLeft" ? li.previousElementSibling : null;
                  (next as HTMLElement | null)?.focus();
                }}
                className={`focus-ring -outline-offset-2! flex-1 ${at === i ? "bg-brand/5" : ""}`}
              />
            ))}
          </ul>
          {/* Another year can have fewer months than the one the pointer was on */}
          {at != null && rows[at] && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs tabular-nums text-white shadow"
              // To the side with more room, and inside the plot of a phone too (it is up to 9.5rem wide)
              style={{ [at < rows.length / 2 ? "left" : "right"]: `min(${at < rows.length / 2 ? left(at) : 100 - left(at)}%, 100% - 9.5rem)` }}
            >
              <p className="font-medium">{rows[at].label}</p>
              <p>수입 {formatWon(rows[at].income)}</p>
              <p>지출 {formatWon(rows[at].expense)}</p>
              <p>월말 잔액 {formatWon(rows[at].balance)}</p>
            </div>
          )}
        </div>
      </div>
      <div className="flex pl-24 text-xs text-ink-muted">
        {rows.map((r, i) => (
          <span key={r.key} className={`flex-1 whitespace-nowrap text-center ${i < come ? "" : "text-ink-subtle"}`}>
            {r.label.replace("월", "")}
            <span className="max-sm:hidden">월</span>
          </span>
        ))}
      </div>
    </figure>
  );
}

/** End-of-month balance. The SVG line stretches to the plot; the dots are HTML so they keep their shape. */
function BalanceLine({ rows }: { rows: MonthRow[] }) {
  const last = rows[rows.length - 1];
  return (
    <MonthPlot title="월별 누적 잔액" rows={rows} values={rows.map((r) => r.balance)}>
      {({ top, left, at }) => (
        <>
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
            role="img"
            aria-label={`월별 누적 잔액 추이, ${last.label} 말 ${formatWon(last.balance)}`}
          >
            <polyline
              fill="none"
              className="stroke-brand"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              points={rows.map((r, i) => `${left(i)},${top(r.balance)}`).join(" ")}
            />
          </svg>
          {rows.map((r, i) => (
            <span
              key={r.key}
              className={`absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ${at === i ? "bg-brand ring-4 ring-brand/20" : "bg-brand"}`}
              style={{ left: `${left(i)}%`, top: `${top(r.balance)}%` }}
            />
          ))}
        </>
      )}
    </MonthPlot>
  );
}

const SIDES = [["income", "수입", "bg-income"], ["expense", "지출", "bg-expense"]] as const;

/** What the dashboard shows until one of the amounts over it is pressed: the year's income and expense side by side for each
 * month, and where the money went. entries: ledger_entries of the year (approved). */
export function LedgerOverview({ entries, categories, year }: { entries: Transaction[]; categories: Category[]; year: FiscalYear }) {
  if (entries.every((e) => e.kind === "carryover")) {
    return (
      <Card as="section" aria-label="수입·지출 개요" padded={false}>
        <EmptyState icon={ChartColumn} title="그래프로 보일 거래가 아직 없습니다." description="거래가 승인되면 월별 수입·지출과 항목별 지출이 여기에 나옵니다." />
      </Card>
    );
  }
  const months = monthly(entries, year);
  const spent = byCategory(entries, "expense", new Map(categories.map((c) => [c.id, c.name])));
  const rest = spent.length > 6 ? spent.slice(5) : []; // one left over is named like the others
  const add = (key: "value" | "share") => rest.reduce((sum, r) => sum + r[key], 0);
  const rows = rest.length > 0 ? [...spent.slice(0, 5), { label: `그 밖 ${rest.length}개`, value: add("value"), share: add("share") }] : spent;
  return (
    <Card as="section" aria-label="수입·지출 개요" padded={false} className="grid lg:grid-cols-[2fr_1fr]">
      <div className="min-w-0 p-4 sm:p-5">
        <MonthPlot
          title="월별 수입·지출"
          rows={months}
          come={reached(months, entries).length}
          values={months.flatMap((r) => [r.income, r.expense])}
          legend={
            <span className="flex gap-4 text-xs text-ink-muted">
              {SIDES.map(([side, label, color]) => (
                <span key={side}><i aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-xs ${color}`} />{label}</span>
              ))}
            </span>
          }
        >
          {({ top }) => (
            <div role="img" aria-label="월별 수입·지출 막대그래프" className="absolute inset-0 flex">
              {months.map((r) => (
                <span key={r.key} className="flex flex-1 items-end justify-center gap-0.5">
                  {SIDES.map(([side, , color]) => (
                    // However small beside the largest month, an amount is seen
                    <span key={side} className={`w-1/3 max-w-4 rounded-t-xs ${color} ${r[side] > 0 ? "min-h-0.5" : ""}`} style={{ height: `${100 - top(r[side])}%` }} />
                  ))}
                </span>
              ))}
            </div>
          )}
        </MonthPlot>
      </div>
      <figure className="min-w-0 border-line p-4 max-lg:border-t sm:p-5 lg:border-l">
        <figcaption><h3 className={HEADING}>항목별 지출</h3></figcaption>
        {rows.length === 0 ? (
          <p className="mt-4 text-sm text-ink-muted">승인된 지출이 없습니다.</p>
        ) : (
          <ul className="mt-4 space-y-3 text-sm">
            {rows.map((r) => (
              <li key={r.label}>
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-ink">{r.label}</span>
                  <span className="font-medium tabular-nums text-ink">{formatWon(r.value)}</span>
                  <span className="w-9 text-right text-xs tabular-nums text-ink-muted">{pct(r.share)}</span>
                </span>
                <span aria-hidden className="mt-1.5 block h-1.5 rounded-xs bg-surface-muted">
                  <span className="block h-full rounded-xs bg-expense" style={{ width: `${r.share * 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </figure>
    </Card>
  );
}

const Empty = ({ text }: { text: string }) => <p className="text-sm text-ink-muted">{text}</p>;

/** The panel under the dashboard cards for the selected card, in the place of the overview. entries: ledger_entries of the year (approved). */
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
  const months = reached(monthly(entries, year), entries);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  let body;
  let summary; // the month table brings its own box, so it sits outside the card
  if (metric === "carryover") {
    const rows = entries.filter((e) => e.kind === "carryover");
    body = (
      <>
        {rows.length === 0 ? (
          <Empty text="승인된 이월금이 없습니다." />
        ) : (
          <ul className="space-y-1 text-sm tabular-nums text-ink">
            {rows.map((e) => (
              <li key={e.id}>
                {e.occurred_on} · {e.summary} · {formatWon(e.amount)}
              </li>
            ))}
          </ul>
        )}
        <Bars
          title="자금 구성"
          color="bg-ink-muted"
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
    const color = metric === "income" ? "bg-income" : "bg-expense";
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
    body = entries.length === 0 ? <Empty text="승인된 거래가 없습니다." /> : <BalanceLine rows={months} />;
    summary = entries.length > 0 && (
      <Table className="max-sm:[&_td]:px-2 max-sm:[&_th]:px-2" aria-label="월별 수입·지출 요약">
        <thead>
          <tr>
            <Th>월</Th>
            <Th numeric>수입</Th>
            <Th numeric>지출</Th>
            <Th numeric>월말 잔액</Th>
          </tr>
        </thead>
        <tbody>
          {months.map((r) => (
            <tr key={r.key}>
              <Td className="whitespace-nowrap">{r.label}</Td>
              <Td numeric className="text-income">{formatWon(r.income)}</Td>
              <Td numeric className="text-expense">{formatWon(r.expense)}</Td>
              <Td numeric>{formatWon(r.balance)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    );
  }
  return (
    <section aria-label="상세 그래프" className="space-y-3">
      <Card className="space-y-4">{body}</Card>
      {summary}
    </section>
  );
}
