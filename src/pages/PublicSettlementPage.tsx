import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { TABLE, NUM, SHORT, TD, TH } from "../components/print/tableStyle";
import { getPublicSettlement } from "../lib/db/publicSettlement";
import { kstDate } from "../lib/bank";
import { formatWon } from "../lib/ledgerFormat";
import { filterLedger } from "../lib/publicSettlement";
import type { PublicCategorySum, PublicSettlement } from "../types/publicSettlement";

const NOT_FOUND = "공개 결산을 찾을 수 없거나 기간이 만료·폐기되었습니다.";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";
const HEAD = `${TH} text-center`;

type Loaded = { slug: string; result: { data: PublicSettlement | null } | { error: string } };

/** What a link makes visible to students: the masked copy the officers published, read without logging in. This page is
 * outside the sign-in gate, so it never touches the session or the organization context. A link that does not work is one
 * message whatever the reason (unknown, withdrawn, expired): the database does not say which. */
export default function PublicSettlementPage() {
  const { slug = "" } = useParams();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    setLoaded(null);
    setCategory("");
    setQuery("");
    getPublicSettlement(slug).then(
      (data) => live && setLoaded({ slug, result: { data } }),
      (e) => live && setLoaded({ slug, result: { error: e instanceof Error ? e.message : "공개 결산을 불러오지 못했습니다." } }),
    );
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  // The address carries the secret: keep it out of search engines and out of the Referer of anything this page opens
  useEffect(() => {
    const metas = [
      ["robots", "noindex,nofollow"],
      ["referrer", "no-referrer"],
    ].map(([name, content]) => {
      const m = document.createElement("meta");
      m.name = name;
      m.content = content;
      document.head.appendChild(m);
      return m;
    });
    return () => metas.forEach((m) => m.remove());
  }, []);

  const current = loaded?.slug === slug ? loaded.result : null; // a slug that changed never shows the previous one's result
  const data = current && "data" in current ? current.data : null;
  useEffect(() => {
    if (!data) return;
    const before = document.title;
    document.title = data.title;
    return () => {
      document.title = before;
    };
  }, [data]);

  const categories = useMemo(() => [...new Set((data?.ledger ?? []).map((r) => r.category))].sort((a, b) => a.localeCompare(b, "ko")), [data]);
  const rows = useMemo(() => (data ? filterLedger(data.ledger, category, query) : []), [data, category, query]);

  if (!current) {
    return (
      <main className="flex min-h-screen items-center justify-center text-slate-500">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
      </main>
    );
  }
  if ("error" in current) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-4 text-sm text-slate-700">
        <p role="alert">{current.error} 잠시 후 다시 시도해 주세요.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">
          다시 시도
        </button>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4 text-sm text-slate-700">
        <p role="alert">{NOT_FOUND}</p>
      </main>
    );
  }

  const s = data.summary;
  const filtered = category !== "" || query.trim() !== "";
  const cards: [string, number][] = [
    ["기초 잔액", s.opening_balance],
    ["기간 수입", s.period_income],
    ["기간 지출", s.period_expense],
    ["기말 잔액", s.closing_balance],
  ];

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 print:bg-white print:p-0">
      <article className="mx-auto w-full max-w-5xl space-y-5 rounded bg-white p-6 shadow print:max-w-none print:rounded-none print:p-0 print:shadow-none">
        <header className="space-y-1">
          <p className="text-sm text-slate-600">
            {s.org_name} · {s.year}년도{s.cabinet_name ? ` · ${s.cabinet_name}` : ""}
          </p>
          <h1 className="text-2xl font-semibold">{data.title}</h1>
          <p className="text-sm text-slate-700">
            기간 {data.period_starts_on} ~ {data.period_ends_on}
          </p>
          <p className="text-xs text-slate-500">
            {kstDate(data.published_at)} 발행{data.expires_at ? ` · ${kstDate(data.expires_at)}까지 공개` : ""}. 발행 뒤 장부가 바뀌어도 이 화면은 바뀌지 않습니다.
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {cards.map(([label, n]) => (
            <div key={label} className="rounded border border-slate-200 p-3">
              <dt className="text-xs text-slate-600">{label}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{formatWon(n)}</dd>
            </div>
          ))}
        </dl>

        <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2">
          <CategoryTable title="수입 항목" rows={s.categories.filter((c) => c.kind === "income")} />
          <CategoryTable title="지출 항목" rows={s.categories.filter((c) => c.kind === "expense")} />
        </div>

        {s.events.length > 0 && (
          <section className="break-inside-avoid">
            <h2 className="mb-1 text-sm font-semibold">행사별</h2>
            <div className="overflow-x-auto print:overflow-visible">
              <table className={`${TABLE} w-full`}>
                <thead>
                  <tr>
                    <th className={HEAD}>행사</th>
                    <th className={HEAD}>건수</th>
                    <th className={HEAD}>수입</th>
                    <th className={HEAD}>지출</th>
                    <th className={HEAD}>차액</th>
                  </tr>
                </thead>
                <tbody>
                  {s.events.map((e) => (
                    <tr key={e.name}>
                      <td className={SHORT}>{e.name}</td>
                      <td className={NUM}>{e.count}</td>
                      <td className={NUM}>{formatWon(e.income)}</td>
                      <td className={NUM}>{formatWon(e.expense)}</td>
                      <td className={NUM}>{formatWon(e.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h2 className="text-sm font-semibold">거래 내역</h2>
          <div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
            <label>
              항목
              <select className={`${input} ml-2`} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">전체</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              검색
              <input type="search" className={`${input} ml-2`} placeholder="거래처·적요·행사" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button type="button" className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50" onClick={() => window.print()}>
              인쇄
            </button>
            <span className="text-slate-600" aria-live="polite">
              {filtered ? `${rows.length}건 / 전체 ${data.ledger.length}건` : `${data.ledger.length}건`}
            </span>
          </div>
          {filtered && (
            <p className="hidden text-xs text-slate-700 print:block">
              걸러서 인쇄: 항목 {category || "전체"}{query.trim() ? ` · 검색 "${query.trim()}"` : ""} · {rows.length}건 / 전체 {data.ledger.length}건
            </p>
          )}
          {filtered && <p className="text-xs text-slate-500 print:hidden">잔액은 기간 전체를 날짜순으로 이어 계산한 값이라, 걸러 보아도 그대로입니다.</p>}
          <div className="overflow-x-auto print:overflow-visible">
            <table className={`${TABLE} w-full`}>
              <thead className="print:table-header-group">
                <tr>
                  <th className={HEAD}>번호</th>
                  <th className={HEAD}>날짜</th>
                  <th className={HEAD}>구분</th>
                  <th className={HEAD}>항목</th>
                  <th className={HEAD}>행사</th>
                  <th className={HEAD}>거래처</th>
                  <th className={HEAD}>적요</th>
                  <th className={HEAD}>수입</th>
                  <th className={HEAD}>지출</th>
                  <th className={HEAD}>잔액</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.no} className="break-inside-avoid">
                    <td className={NUM}>{r.no}</td>
                    <td className={SHORT}>{r.date}</td>
                    <td className={SHORT}>
                      {r.kind === "income" ? "수입" : "지출"}
                      {r.prior_year_correction && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-800">전년도 정정</span>}
                    </td>
                    <td className={SHORT}>{r.category}</td>
                    <td className={SHORT}>{r.event}</td>
                    <td className={TD}>{r.counterparty}</td>
                    <td className={TD}>{r.summary}</td>
                    <td className={NUM}>{r.income ? formatWon(r.income) : ""}</td>
                    <td className={NUM}>{r.expense ? formatWon(r.expense) : ""}</td>
                    <td className={NUM}>{formatWon(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <p className="text-sm text-slate-600">{data.ledger.length === 0 ? "이 기간에는 거래가 없습니다." : "조건에 맞는 거래가 없습니다."}</p>}
        </section>

        <p className="text-xs text-slate-500">학생회비·환불·행사 참가비는 학생 개인정보 보호를 위해 거래처를 비우고 적요를 항목 이름으로 표시합니다.</p>
      </article>
    </main>
  );
}

function CategoryTable({ title, rows }: { title: string; rows: PublicCategorySum[] }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-600">없음</p>
      ) : (
        <table className={`${TABLE} w-full`}>
          <thead>
            <tr>
              <th className={HEAD}>항목</th>
              <th className={HEAD}>건수</th>
              <th className={HEAD}>금액</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td className={SHORT}>{r.name}</td>
                <td className={NUM}>{r.count}</td>
                <td className={NUM}>{formatWon(r.total)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <th scope="row" className={HEAD}>
                합계
              </th>
              <td className={NUM}>{rows.reduce((n, r) => n + r.count, 0)}</td>
              <td className={NUM}>{formatWon(rows.reduce((n, r) => n + r.total, 0))}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
