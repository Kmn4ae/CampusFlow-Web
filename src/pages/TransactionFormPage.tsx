import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { ledgerErrorMessage, listCategories, listEvents, loadTransactionDetail, saveDraft, submitTransaction } from "../lib/db/ledger";
import { KIND_LABELS, canWriteCarryover, counterpartyLabel, parseAmount, priorYearForCorrection } from "../lib/ledgerFormat";
import { notify } from "../components/Toast";
import type { Category, DraftInput, LedgerEvent, TransactionDetail, TransactionKind } from "../types/ledger";
import type { FiscalYear, OrgContextValue } from "../types/org";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
  src: TransactionDetail | null; // edit target or the approved row being corrected
}

export default function TransactionFormPage({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization, readOnlyReason } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const { id } = useParams();
  const [search] = useSearchParams();
  const editing = id != null;
  const srcId = editing ? Number(id) : search.get("replaces") ? Number(search.get("replaces")) : null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setData(null);
    setError(null);
    Promise.all([listCategories(orgId), listEvents(yearId), srcId == null ? null : loadTransactionDetail(srcId)]).then(
      ([categories, events, src]) => !stale && setData({ categories, events, src }),
      () => !stale && setError("거래 정보를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId, srcId]);

  if (!year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (readOnlyReason) return <p className="text-slate-500">읽기 전용 연도에서는 거래를 작성할 수 없습니다.</p>;
  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (!data) return <p className="text-slate-500">불러오는 중…</p>;
  if (srcId != null && !data.src) return <p role="alert" className="text-red-600">거래를 찾을 수 없습니다.</p>;
  if (editing && !data.src?.actions.includes("edit")) return <p role="alert" className="text-red-600">수정할 수 없는 거래입니다.</p>;
  // Date range and carryover rules below are the selected year's, so the row must belong to it
  if (data.src && data.src.tx.fiscal_year_id !== year.id) {
    return <p role="alert" className="text-red-600">선택한 회계연도의 거래가 아닙니다. 연도를 바꿔 다시 열어 주세요.</p>;
  }

  return <TransactionForm ctx={ctx} year={year} data={data} editing={editing} />;
}

const today = () => new Date().toLocaleDateString("sv-SE"); // local YYYY-MM-DD (toISOString is UTC: yesterday before 9am in Korea)

function TransactionForm({ ctx, year, data, editing }: { ctx: OrgContextValue; year: FiscalYear; data: Loaded; editing: boolean }) {
  const navigate = useNavigate();
  const tx = data.src?.tx ?? null;
  const prior = priorYearForCorrection(ctx.years, year);
  const [kind, setKind] = useState<TransactionKind>(tx?.kind ?? "expense");
  const [categoryId, setCategoryId] = useState(tx?.category_id == null ? "" : String(tx.category_id));
  const [eventId, setEventId] = useState(tx?.event_id == null ? "" : String(tx.event_id)); // a correction keeps the original's event
  const [eventOpen, setEventOpen] = useState(tx?.event_id != null); // most rows have no event: the select stays folded
  const [correction, setCorrection] = useState(tx?.prior_year_correction ?? false);
  const [date, setDate] = useState(tx?.occurred_on ?? today());
  const [amount, setAmount] = useState(tx ? String(tx.amount) : "");
  const [summary, setSummary] = useState(tx?.summary ?? "");
  const [counterparty, setCounterparty] = useState(tx?.counterparty ?? "");
  const [memo, setMemo] = useState(tx?.memo ?? "");
  const [savedId, setSavedId] = useState<number | null>(null); // a failed submit must not create a second draft on retry
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A save that finishes after the user left must not pull them back to its detail page
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const carryover = kind === "carryover";
  const range = correction && prior ? prior : year;
  const amountResult = parseAmount(amount, kind);
  const actualDate = carryover ? year.starts_on : date;
  const valid =
    amountResult.value != null &&
    summary.trim() !== "" &&
    (carryover || (categoryId !== "" && actualDate >= range.starts_on && actualDate <= range.ends_on));

  async function save(thenSubmit: boolean) {
    if (!valid || amountResult.value == null) return;
    const input: DraftInput = {
      id: savedId ?? (editing ? tx!.id : null),
      fiscal_year_id: tx && editing ? tx.fiscal_year_id : year.id,
      replaces_id: editing ? (tx?.replaces_id ?? null) : (tx?.id ?? null),
      kind,
      category_id: carryover ? null : Number(categoryId),
      occurred_on: actualDate,
      amount: amountResult.value,
      summary,
      counterparty,
      memo,
      prior_year_correction: !carryover && correction,
      event_id: carryover || eventId === "" ? null : Number(eventId),
    };
    setBusy(true);
    setError(null);
    try {
      const newId = await saveDraft(input);
      setSavedId(newId);
      if (thenSubmit) await submitTransaction(newId);
      notify(thenSubmit ? "제출했습니다." : "임시저장했습니다.");
      if (active.current) navigate(`/ledger/${newId}`);
    } catch (e) {
      setError(ledgerErrorMessage(e as Error));
      setBusy(false);
    }
  }

  const field = "w-full rounded border border-slate-300 px-2 py-1 text-sm";
  const kinds = (["income", "expense", "carryover"] as const).filter(
    (k) => k !== "carryover" || kind === "carryover" || canWriteCarryover(ctx.myRoles, ctx.years, year),
  );
  // A hidden category or event stays offered only as the row's saved value, so picking another can be undone
  const categories = data.categories.filter((c) => c.kind === kind && (!c.hidden || c.id === tx?.category_id));
  const events = data.events.filter((e) => !e.hidden || e.id === tx?.event_id);

  return (
    <form
      className="max-w-lg space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <h2 className="text-xl font-semibold text-slate-900">
        {editing ? "거래 수정" : tx ? "거래 수정본 작성" : "거래 작성"}
      </h2>
      <label className="block text-sm">
        종류
        <select className={field} value={kind} disabled={tx != null && (!editing || tx.replaces_id != null)} onChange={(e) => { setKind(e.target.value as TransactionKind); setCategoryId(""); }}>
          {kinds.map((k) => (
            <option key={k} value={k}>{KIND_LABELS[k]}</option>
          ))}
        </select>
      </label>
      {!carryover && (
        <label className="block text-sm">
          항목
          <select className={field} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">선택</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      )}
      {!carryover && events.length > 0 && (eventOpen ? (
        <label className="block text-sm">
          행사
          <select className={field} value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">선택 안 함</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        </label>
      ) : (
        <button type="button" onClick={() => setEventOpen(true)} className="text-sm text-slate-600 underline">
          + 행사 연결
        </button>
      ))}
      {!carryover && prior && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={correction}
            onChange={(e) => { setCorrection(e.target.checked); setDate(e.target.checked ? prior.ends_on : today()); }}
          />
          전년도 정정
        </label>
      )}
      <label className="block text-sm">
        날짜
        <input type="date" className={field} value={actualDate} disabled={carryover} min={range.starts_on} max={range.ends_on} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="block text-sm">
        금액
        <input inputMode="numeric" className={field} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      {amount !== "" && amountResult.error && <p role="alert" className="text-sm text-red-600">{amountResult.error}</p>}
      <label className="block text-sm">
        적요
        <input className={field} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </label>
      <label className="block text-sm">
        {counterpartyLabel(kind)}
        <input className={field} value={counterparty} onChange={(e) => setCounterparty(e.target.value)} />
      </label>
      <label className="block text-sm">
        메모
        <textarea className={field} value={memo} onChange={(e) => setMemo(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={!valid || busy} className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
          임시저장
        </button>
        <button type="button" disabled={!valid || busy} onClick={() => void save(true)} className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50">
          저장 후 제출
        </button>
      </div>
    </form>
  );
}
