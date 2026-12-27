import { Loader2, Printer } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import BrandMark from "../components/ui/BrandMark";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import Stats from "../components/ui/Stats";
import { Table, Td, Th, TOTAL } from "../components/ui/Table";
import { useSecretAddress } from "../hooks/useSecretAddress";
import { getPublicSettlement } from "../lib/db/publicSettlement";
import { kstDate } from "../lib/bank";
import { formatWon } from "../lib/ledgerFormat";
import { filterLedger } from "../lib/publicSettlement";
import type { PublicCategorySum, PublicSettlement } from "../types/publicSettlement";

const NOT_FOUND = "공개 결산을 찾을 수 없거나 기간이 만료·폐기되었습니다.";
// Paper keeps the look of the printed sheets (components/print/tableStyle): the same sizes, and separate borders so that
// Chrome does not lose a line at a page break
const BOX = "print:overflow-visible print:rounded-none print:border-0 print:shadow-none";
const PAPER = "print:border-separate print:border-spacing-0 print:border-l print:border-t print:border-slate-400 print:text-xs";
const CELL = "print:border-b print:border-r print:border-slate-400 print:px-2 print:py-0.5";
const HEAD = `${CELL} print:bg-slate-100 print:text-center print:font-semibold print:text-ink`;
const TD = `${CELL} print:align-middle`;
const SHORT = `${TD} whitespace-nowrap`;
// A phone shows the date, the item (with the rest of the row under it) and one signed amount; paper always has every column
const WIDE = "max-sm:hidden print:table-cell";
const PHONE = "sm:hidden print:hidden";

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

  useSecretAddress();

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
      <main className="flex min-h-screen items-center justify-center bg-surface text-sm text-ink-muted">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
      </main>
    );
  }
  if ("error" in current) {
    return (
      <Notice>
        <Alert tone="danger" role="alert">{current.error} 잠시 후 다시 시도해 주세요.</Alert>
        <Button onClick={() => setAttempt((n) => n + 1)}>다시 시도</Button>
      </Notice>
    );
  }
  if (!data) {
    return (
      <Notice>
        <Alert tone="warning" role="alert">{NOT_FOUND}</Alert>
        <p className="text-sm text-ink-muted">학생회에 새 링크를 요청해 주세요.</p>
      </Notice>
    );
  }

  const s = data.summary;
  const filtered = category !== "" || query.trim() !== "";

  return (
    // The body keeps the app's gray: on paper it would show under a short report
    <main className="min-h-screen bg-surface p-4 text-ink print:min-h-0 print:bg-white print:p-0 print:[body:has(&)]:bg-white">
      <article className="mx-auto w-full max-w-5xl space-y-5 break-words break-keep print:max-w-none print:break-normal">
        <header className="space-y-1 not-print:rounded-lg not-print:border not-print:border-line not-print:bg-card not-print:px-4 not-print:pb-4 sm:not-print:px-5">
          <div className="-mx-4 mb-4 flex items-center gap-2 border-b border-line px-4 py-3 sm:-mx-5 sm:px-5 print:hidden">
            <BrandMark className="h-7 w-7 text-sm" />
            <span className="font-semibold">CampusFlow</span>
            <Badge tone="brand" className="ml-auto">학우 공개 결산</Badge>
          </div>
          <p className="text-sm text-ink-muted">
            {s.org_name} · {s.year}년도{s.cabinet_name ? ` · ${s.cabinet_name}` : ""}
          </p>
          <h1 className="break-words text-2xl font-semibold">{data.title}</h1>
          <p className="text-sm tabular-nums">
            기간 {data.period_starts_on} ~ {data.period_ends_on}
          </p>
          <p className="text-xs text-ink-muted">
            {kstDate(data.published_at)} 발행{data.expires_at ? ` · ${kstDate(data.expires_at)}까지 공개` : ""}. 발행 뒤 장부가 바뀌어도 이 화면은 바뀌지 않습니다.
          </p>
        </header>

        {/* On paper four boxes apart from each other, as they were laid out */}
        <Stats
          className="grid-cols-2 sm:grid-cols-4 print:gap-3 print:overflow-visible print:rounded-none print:border-0 print:bg-transparent"
          cellClassName="print:rounded print:border print:border-slate-200/80 print:p-3"
          items={[
            { label: "기초 잔액", value: formatWon(s.opening_balance) },
            { label: "기간 수입", value: formatWon(s.period_income), color: "text-ink not-print:text-income" },
            { label: "기간 지출", value: formatWon(s.period_expense), color: "text-ink not-print:text-expense" },
            { label: "기말 잔액", value: formatWon(s.closing_balance), total: true },
          ]}
        />

        <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2">
          <CategoryTable title="수입 항목" rows={s.categories.filter((c) => c.kind === "income")} />
          <CategoryTable title="지출 항목" rows={s.categories.filter((c) => c.kind === "expense")} />
        </div>

        {s.events.length > 0 && (
          <section className="break-inside-avoid">
            <h2 className="mb-2 text-sm font-semibold">행사별</h2>
            <Table wrapperClassName={BOX} className={PAPER}>
              <thead>
                <tr>
                  <Th className={HEAD}>행사</Th>
                  <Th numeric className={`${HEAD} ${WIDE}`}>건수</Th>
                  <Th numeric className={HEAD}>수입</Th>
                  <Th numeric className={HEAD}>지출</Th>
                  <Th numeric className={`${HEAD} ${WIDE}`}>차액</Th>
                </tr>
              </thead>
              <tbody>
                {s.events.map((e) => (
                  <tr key={e.name}>
                    <Td className={SHORT}>{e.name}</Td>
                    <Td numeric className={`${TD} ${WIDE}`}>{e.count}</Td>
                    <Td numeric className={`${TD} text-income print:text-ink`}>{formatWon(e.income)}</Td>
                    <Td numeric className={`${TD} text-expense print:text-ink`}>{formatWon(e.expense)}</Td>
                    <Td numeric className={`${TD} ${WIDE}`}>{formatWon(e.net)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-sm font-semibold">거래 내역</h2>
          <div className="flex flex-wrap items-end gap-3 text-sm sm:items-center print:hidden">
            <FormField label="항목" labelAt="side" className="max-sm:w-36">
              <Select className="sm:w-36" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">전체</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="검색" labelAt="side" className="max-sm:w-48">
              <Input type="search" className="sm:w-56" placeholder="거래처·적요·행사" value={query} onChange={(e) => setQuery(e.target.value)} />
            </FormField>
            <Button onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden />
              인쇄
            </Button>
            <span className="tabular-nums text-ink-muted max-sm:pb-2.5" aria-live="polite">
              {filtered ? `${rows.length}건 / 전체 ${data.ledger.length}건` : `${data.ledger.length}건`}
            </span>
          </div>
          {filtered && (
            <p className="hidden text-xs print:block">
              걸러서 인쇄: 항목 {category || "전체"}{query.trim() ? ` · 검색 "${query.trim()}"` : ""} · {rows.length}건 / 전체 {data.ledger.length}건
            </p>
          )}
          {filtered && <p className="text-xs text-ink-muted print:hidden">잔액은 기간 전체를 날짜순으로 이어 계산한 값이라, 걸러 보아도 그대로입니다.</p>}
          <Table wrapperClassName={BOX} className={PAPER}>
            <thead className="print:table-header-group">
              <tr>
                <Th numeric className={`${HEAD} ${WIDE}`}>번호</Th>
                <Th numeric className={HEAD}>날짜</Th>
                <Th className={`${HEAD} ${WIDE}`}>구분</Th>
                <Th className={HEAD}>항목</Th>
                <Th className={`${HEAD} ${WIDE} print:w-[11%]`}>행사</Th>
                <Th className={`${HEAD} ${WIDE} print:w-[14%]`}>거래처</Th>
                <Th className={`${HEAD} ${WIDE} print:w-[22%]`}>적요</Th>
                <Th numeric className={`${HEAD} ${PHONE}`}>금액</Th>
                <Th numeric className={`${HEAD} ${WIDE}`}>수입</Th>
                <Th numeric className={`${HEAD} ${WIDE}`}>지출</Th>
                <Th numeric className={`${HEAD} ${WIDE}`}>잔액</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.no} className="break-inside-avoid">
                  <Td numeric className={`${TD} ${WIDE}`}>{r.no}</Td>
                  <Td numeric className={TD}>{r.date}</Td>
                  <Td className={`${SHORT} ${WIDE}`}>
                    {r.kind === "income" ? "수입" : "지출"}
                    {r.prior_year_correction && <Badge tone="warning" className="ml-1 print:px-1 print:text-[10px]">전년도 정정</Badge>}
                  </Td>
                  <Td className={SHORT}>
                    {r.category}
                    <span className={`block whitespace-normal text-xs text-ink-muted ${PHONE}`}>
                      {[r.prior_year_correction && "전년도 정정", r.event, r.counterparty, r.summary !== r.category && r.summary].filter(Boolean).join(" · ")}
                    </span>
                  </Td>
                  <Td className={`${SHORT} ${WIDE} print:whitespace-normal`}>{r.event}</Td>
                  <Td className={`${TD} ${WIDE} min-w-24 print:min-w-0`}>{r.counterparty}</Td>
                  <Td className={`${TD} ${WIDE} min-w-32 print:min-w-0`}>{r.summary}</Td>
                  <Td numeric className={`${TD} ${PHONE} ${r.income ? "text-income" : "text-expense"}`}>
                    {r.income ? `+${formatWon(r.income)}` : `−${formatWon(r.expense ?? 0)}`}
                  </Td>
                  <Td numeric className={`${TD} ${WIDE} text-income print:text-ink`}>{r.income ? formatWon(r.income) : ""}</Td>
                  <Td numeric className={`${TD} ${WIDE} text-expense print:text-ink`}>{r.expense ? formatWon(r.expense) : ""}</Td>
                  <Td numeric className={`${TD} ${WIDE}`}>{formatWon(r.balance)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {rows.length === 0 && <p className="text-sm text-ink-muted">{data.ledger.length === 0 ? "이 기간에는 거래가 없습니다." : "조건에 맞는 거래가 없습니다."}</p>}
        </section>

        <p className="text-xs text-ink-muted">학생회비·환불·행사 참가비는 학생 개인정보 보호를 위해 거래처를 비우고 적요를 항목 이름으로 표시합니다.</p>
      </article>
    </main>
  );
}

/** A link that does not work has only its message to show. */
function Notice({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <Card className="flex w-full max-w-sm flex-col gap-4 break-words break-keep">
        <BrandMark />
        {children}
      </Card>
    </main>
  );
}

function CategoryTable({ title, rows }: { title: string; rows: PublicCategorySum[] }) {
  return (
    <section className="min-w-0 break-inside-avoid">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">없음</p>
      ) : (
        <Table wrapperClassName={BOX} className={PAPER}>
          <thead>
            <tr>
              <Th className={HEAD}>항목</Th>
              <Th numeric className={HEAD}>건수</Th>
              <Th numeric className={HEAD}>금액</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <Td className={SHORT}>{r.name}</Td>
                <Td numeric className={TD}>{r.count}</Td>
                <Td numeric className={TD}>{formatWon(r.total)}</Td>
              </tr>
            ))}
            <tr className={`${TOTAL} print:bg-slate-50`}>
              <Th scope="row" className={HEAD}>합계</Th>
              <Td numeric className={TD}>{rows.reduce((n, r) => n + r.count, 0)}</Td>
              <Td numeric className={TD}><span className="total-rule">{formatWon(rows.reduce((n, r) => n + r.total, 0))}</span></Td>
            </tr>
          </tbody>
        </Table>
      )}
    </section>
  );
}
