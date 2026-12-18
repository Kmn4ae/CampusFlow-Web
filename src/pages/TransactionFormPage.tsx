import { useEffect, useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import {
  DUPLICATE_EVIDENCE,
  attachEvidence,
  currentUserId,
  fileSha256,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  listPaymentLinks,
  loadFeeData,
  loadTransactionDetail,
  saveDraft,
  setPaymentLinks,
  submitTransaction,
  uploadEvidence,
} from "../lib/db/ledger";
import { listEventLinks, loadEventData, setEventPayments, type EventData } from "../lib/db/events";
import { ALLOWED_EXTENSIONS, fileError, ocrReceipt } from "../lib/api";
import { KIND_LABELS, canWriteCarryover, counterpartyLabel, formatWon, parseAmount, priorYearForCorrection } from "../lib/ledgerFormat";
import { notify } from "../components/Toast";
import EvidenceView from "../components/EvidenceView";
import PaymentLinksField, { checkLinks, type LinkDraft } from "../components/PaymentLinksField";
import EventPaymentsField from "../components/EventPaymentsField";
import { checkPaymentAgainstCohort, studentFees } from "../lib/fees";
import { checkEventLinks, checkEventPayment, eventPaid, participantViews, type EventLinkDraft } from "../lib/eventFees";
import type {
  Category,
  DraftInput,
  EventPayment,
  EvidenceInput,
  FeeData,
  LedgerEvent,
  StudentPayment,
  Transaction,
  TransactionDetail,
  TransactionKind,
} from "../types/ledger";
import type { FiscalYear, OrgContextValue } from "../types/org";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
  src: TransactionDetail | null; // edit target or the approved row being corrected
  like: Transaction | null; // "같은 항목·행사로 하나 더": its kind, category and event start the new row
  fee: FeeData | null; // roster and payments for 학생 연결; null for whoever cannot read the roster
  links: StudentPayment[]; // the edited row's links, or the corrected original's (a correction starts with them)
  event: EventData | null; // participants and payments of the year's events; null for whoever cannot read the roster
  eventLinks: EventPayment[]; // the same for the row's participant links
}

export default function TransactionFormPage({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization, readOnlyReason } = ctx;
  const yearId = year?.id;
  const orgId = organization?.id;
  const { id } = useParams();
  const [search] = useSearchParams();
  const editing = id != null;
  const srcId = editing ? Number(id) : search.get("replaces") ? Number(search.get("replaces")) : null;
  const likeId = srcId == null && search.get("like") ? Number(search.get("like")) : null;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const roster = ctx.canReadRoster;

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let stale = false;
    setData(null);
    setError(null);
    Promise.all([
      listCategories(orgId),
      listEvents(yearId),
      srcId == null ? null : loadTransactionDetail(srcId),
      likeId == null ? null : loadTransactionDetail(likeId),
      roster ? loadFeeData(orgId) : null,
      // A failed load stops the form: saving would otherwise replace the row's links with an empty list
      roster && srcId != null ? listPaymentLinks(srcId) : [],
      roster ? loadEventData(orgId, yearId, true) : null,
      roster && srcId != null ? listEventLinks(srcId) : [],
    ]).then(
      ([categories, events, src, like, fee, links, event, eventLinks]) =>
        !stale && setData({ categories, events, src, like: like?.tx ?? null, fee, links, event, eventLinks }),
      () => !stale && setError("거래 정보를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId, srcId, likeId, roster]);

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

type Evidence =
  | { kind: "none" }
  | { kind: "keep"; path: string; total: number | null } // the row's own file, or the original's on a correction
  | { kind: "new"; file: File; fingerprint: string; total: number | null };
const NO_EVIDENCE: Evidence = { kind: "none" };
const NO_TOTAL = "합계를 읽지 못했습니다. 금액을 직접 입력해 주세요.";
const CONFIRM_DUPLICATE =
  "이미 장부에 같은 증빙이 있습니다. 그래도 붙일까요? 중복 의심으로 표시되고, 해제 전에는 승인할 수 없습니다.";

function TransactionForm({ ctx, year, data, editing }: { ctx: OrgContextValue; year: FiscalYear; data: Loaded; editing: boolean }) {
  const navigate = useNavigate();
  const tx = data.src?.tx ?? null;
  const like = data.like?.kind === "carryover" ? null : data.like;
  const start = tx ?? like; // kind, category and event; an event belongs to one year
  // A copied row ("하나 더") brings only what can still be picked: not a hidden category or event, nor another year's event
  const likeCategory = like && data.categories.some((c) => c.id === like.category_id && !c.hidden) ? like.category_id : null;
  const likeEvent =
    like && like.fiscal_year_id === year.id && data.events.some((e) => e.id === like.event_id && !e.hidden) ? like.event_id : null;
  const startCategory = tx ? tx.category_id : likeCategory;
  const startEvent = tx ? tx.event_id : likeEvent;
  const prior = priorYearForCorrection(ctx.years, year);
  const [kind, setKind] = useState<TransactionKind>(start?.kind ?? "expense");
  const [categoryId, setCategoryId] = useState(startCategory == null ? "" : String(startCategory));
  const [eventId, setEventId] = useState(startEvent == null ? "" : String(startEvent)); // a correction keeps the original's event
  const [eventOpen, setEventOpen] = useState(startEvent != null); // most rows have no event: the select stays folded
  const [correction, setCorrection] = useState(tx?.prior_year_correction ?? false);
  const [date, setDate] = useState(tx?.occurred_on ?? today());
  const [dateTouched, setDateTouched] = useState(tx != null); // OCR may replace only the untouched default date
  const [amount, setAmount] = useState(tx ? String(tx.amount) : "");
  const [summary, setSummary] = useState(tx?.summary ?? "");
  const [counterparty, setCounterparty] = useState(tx?.counterparty ?? "");
  const [memo, setMemo] = useState(tx?.memo ?? "");
  const [links, setLinks] = useState<LinkDraft[]>(data.links.map((l) => ({ student_id: l.student_id, amount: String(l.amount) })));
  const [eventLinks, setEventLinks] = useState<EventLinkDraft[]>(
    data.eventLinks.map((l) => ({ participant_id: l.participant_id, amount: String(l.amount) })),
  );
  const fee = data.fee;
  // The approved row this one replaces: its links stop counting once this is approved, so they are not "already paid"
  const replacedId = editing ? (tx?.replaces_id ?? null) : (tx?.id ?? null);
  const fees = useMemo(() => {
    if (!fee) return new Map();
    const payments = fee.payments.filter((p) => p.transaction_id == null || p.transaction_id !== replacedId);
    return studentFees(fee.students, fee.fees, payments, new Set(fee.entries.map((e) => e.id)));
  }, [fee, replacedId]);
  const event = data.event;
  // Each participant of the chosen event with the fee that applies to them (the original's own links do not count as paid)
  const eventViews = useMemo(() => {
    if (!event || !fee || eventId === "") return [];
    const students = new Map(fee.students.map((s) => [s.id, s]));
    const mine = event.participants.filter((p) => p.event_id === Number(eventId));
    return participantViews(mine, students, fees, event.fees, eventPaid(event.payments, event.approvedIds, replacedId));
  }, [event, fee, fees, eventId, replacedId]);
  const [savedId, setSavedId] = useState<number | null>(null); // a failed submit must not create a second draft on retry
  const [evidence, setEvidence] = useState<Evidence>(
    tx?.evidence_path ? { kind: "keep", path: tx.evidence_path, total: tx.evidence_total } : NO_EVIDENCE,
  );
  // What the saved row holds now; null = unknown (an attach call failed without a clear answer), so the next save sends again
  const [attached, setAttached] = useState<string | null>(editing ? (tx?.evidence_path ?? "") : "");
  const uploaded = useRef<{ file: File; path: string; hash: string } | null>(null); // reused when a save is retried
  const picked = useRef<File | null>(null); // an older file's late OCR result must not fill the form
  const [fileKey, setFileKey] = useState(0); // remounts the file input when the evidence is removed
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feeEvidenceOpen, setFeeEvidenceOpen] = useState(false); // 학생회비: the optional attachment stays folded
  const [confirming, setConfirming] = useState(false); // 학생회비 제출 확인
  const submitButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    // Back to the button that opened the dialog (the form is inert while it is open)
    if (wasConfirming.current && !confirming) submitButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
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
  const latest = useRef({ dateTouched, range }); // read after the OCR await: the user may change them meanwhile
  latest.current = { dateTouched, range };
  const evidenceTotal = carryover || evidence.kind === "none" ? null : evidence.total;
  const mismatch = evidenceTotal != null && amountResult.value != null && evidenceTotal !== amountResult.value;
  // Only 학생회비 income rows take links; on any other row save_draft drops them, so nothing is sent
  const isFee = kind === "income" && data.categories.some((c) => String(c.id) === categoryId && c.student_fee);
  const linkError = isFee && fee ? checkLinks(links, amountResult.value).error : null;
  // Only 행사 참가비 income rows take participant links, like the 학생회비 ones
  const isEventFee = kind === "income" && data.categories.some((c) => String(c.id) === categoryId && c.event_fee);
  const eventLinkError = isEventFee && event ? checkEventLinks(eventLinks, amountResult.value).error : null;
  const dialogRows: DialogRow[] = isEventFee
    ? eventLinks.map((l) => {
        const v = eventViews.find((x) => x.participant.id === l.participant_id);
        const c = checkEventPayment(v?.due ?? null, v?.paid ?? 0, Number(l.amount));
        const text = c.status === "no_fee" ? "기준 없음" : c.status === "short" ? `${formatWon(c.diff)} 부족` : `차액 ${formatWon(c.diff)}`; // a surplus is a plain difference: event fees are not refunded
        return {
          key: l.participant_id,
          label: v?.label ?? `참가자 #${l.participant_id}`,
          amount: Number(l.amount),
          badge: c.status === "match" ? null : { tone: c.status === "short" ? "short" : "over", text },
        };
      })
    : links.map((l) => {
        const st = fee?.students.find((x) => x.id === l.student_id);
        const c = checkPaymentAgainstCohort(fees.get(l.student_id), Number(l.amount));
        return {
          key: l.student_id,
          label: st ? `${st.name} (${st.student_no})` : `학생 #${l.student_id}`,
          amount: Number(l.amount),
          badge: c.status === "match" ? null : { tone: c.status === "over" ? "over" : "short", text: c.status === "no_fee" ? "기준 없음" : `${formatWon(c.diff)} ${c.status === "over" ? "초과" : "부족"}` },
        };
      });
  // 학생회비 and 참가비 deposits come by bank transfer: no receipt or depositor; the summary names no one (the ledger
  // is read beyond the roster's readers), and who paid is in the links
  const transfer = isFee || isEventFee;
  const feeSummaryText = isEventFee
    ? `행사 참가비${eventLinks.length > 0 ? ` (${eventLinks.length}명)` : ""}`
    : `학생회비 납부${links.length > 0 ? ` (${links.length}명)` : ""}`;
  const valid =
    linkError == null &&
    eventLinkError == null &&
    amountResult.value != null &&
    (transfer || summary.trim() !== "") &&
    (!isEventFee || eventId !== "") &&
    (carryover || (categoryId !== "" && actualDate >= range.starts_on && actualDate <= range.ends_on));

  async function pickFile(file: File | undefined) {
    if (!file) return;
    const bad = fileError(file);
    if (bad) {
      setFileNote(bad);
      setFileKey((k) => k + 1);
      return;
    }
    picked.current = file;
    setEvidence({ kind: "new", file, fingerprint: "", total: null });
    if (transfer) {
      setFileNote(null); // a transfer capture: no OCR, so no receipt server needed
      setReading(false); // an earlier file's OCR may still be running: its finally no longer clears this
      return;
    }
    setFileNote("영수증을 읽는 중…");
    setReading(true);
    try {
      // Read-only OCR: nothing is saved to the personal receipts; the photo is attached either way
      const r = await ocrReceipt(file);
      if (picked.current !== file) return;
      setEvidence({ kind: "new", file, fingerprint: r.receipt_fingerprint, total: r.total_amount });
      if (r.total_amount == null) {
        setFileNote(NO_TOTAL);
        return;
      }
      setFileNote(null);
      // Only fields still empty: what the user typed wins
      setAmount((a) => (a === "" ? String(r.total_amount) : a));
      setCounterparty((c) => (c === "" ? r.merchant_name : c));
      const d = r.transaction_date.slice(0, 10);
      const now = latest.current;
      if (!now.dateTouched && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= now.range.starts_on && d <= now.range.ends_on) setDate(d);
    } catch {
      if (picked.current === file) setFileNote(NO_TOTAL);
    } finally {
      if (picked.current === file) setReading(false);
    }
  }

  function removeEvidence() {
    picked.current = null;
    setEvidence(NO_EVIDENCE);
    setFileNote(null);
    setReading(false);
    setFileKey((k) => k + 1);
  }

  /** Bring the saved row's evidence in line with the form; false = the user declined a duplicate. */
  async function syncEvidence(rowId: number, uid: string | null): Promise<boolean> {
    const ev = carryover ? NO_EVIDENCE : evidence;
    let input: EvidenceInput | null = null;
    if (ev.kind === "keep") {
      if (ev.path === attached) return true;
      input = { path: ev.path, hash: "", fingerprint: "", total: null }; // a correction inherits: the DB copies the original's values
    } else if (ev.kind === "new") {
      // shortcut: a file replaced, removed or declined as a duplicate stays unattached in the owner's folder; clean up if storage grows
      let up = uploaded.current;
      if (up?.file !== ev.file) {
        const [path, hash] = await Promise.all([uploadEvidence(ev.file, uid), fileSha256(ev.file)]);
        up = uploaded.current = { file: ev.file, path, hash };
      }
      if (up.path === attached) return true;
      input = { path: up.path, hash: up.hash, fingerprint: ev.fingerprint, total: ev.total };
    } else if (attached === "") {
      return true;
    }
    try {
      try {
        await attachEvidence(rowId, input);
      } catch (e) {
        if (!(e as Error).message.includes(DUPLICATE_EVIDENCE)) throw e;
        if (!window.confirm(CONFIRM_DUPLICATE)) return false; // refused for certain: the row is unchanged
        await attachEvidence(rowId, input, true);
      }
    } catch (e) {
      setAttached(null); // the DB may have applied it before the answer was lost
      throw e;
    }
    setAttached(input?.path ?? "");
    return true;
  }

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
      summary: transfer ? feeSummaryText : summary,
      counterparty: transfer ? "" : counterparty,
      memo,
      prior_year_correction: !carryover && correction,
      event_id: carryover || isFee || eventId === "" ? null : Number(eventId),
    };
    setBusy(true);
    setError(null);
    try {
      const uid = evidence.kind === "new" ? await currentUserId() : null; // the account this save belongs to
      const newId = await saveDraft(input);
      setSavedId(newId);
      // Before the evidence: declining a duplicate stops there, and the links must already be saved
      if (isFee && fee) await setPaymentLinks(newId, links.map((l) => ({ student_id: l.student_id, amount: Number(l.amount) })));
      if (isEventFee && event) {
        await setEventPayments(newId, eventLinks.map((l) => ({ participant_id: l.participant_id, amount: Number(l.amount) })));
      }
      if (!(await syncEvidence(newId, uid))) {
        // The draft is saved; the uploaded file stays for a retry, and nothing is submitted
        setError("임시저장은 했지만 증빙은 붙이지 않았습니다. 다른 파일을 고르거나 다시 저장해 중복 의심으로 붙일 수 있습니다.");
        setBusy(false);
        return;
      }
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
    <>
      <form
        className="max-w-lg space-y-3"
        inert={confirming}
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
          <div className="space-y-1 text-sm">
            {transfer ? (
              feeEvidenceOpen || evidence.kind !== "none" ? (
                <label className="block">
                  거래 내역·증빙
                  <input
                    key={fileKey}
                    type="file"
                    accept={ALLOWED_EXTENSIONS.join(",")}
                    className={field}
                    disabled={busy}
                    onChange={(e) => void pickFile(e.target.files?.[0])}
                  />
                </label>
              ) : (
                <button type="button" onClick={() => setFeeEvidenceOpen(true)} className="text-slate-600 underline">
                  + 거래 내역·증빙 첨부 (선택)
                </button>
              )
            ) : (
            /* The whole card is the file input's label, so a click anywhere opens the picker */
            <label
              className={`flex flex-col items-center gap-1 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center focus-within:ring-2 focus-within:ring-slate-900 ${
                busy ? "opacity-50" : "cursor-pointer hover:border-slate-500 hover:bg-white"
              }`}
            >
              <Upload className="h-6 w-6 text-slate-500" aria-hidden />
              <span className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white">영수증·증빙 파일 선택</span>
              <span className="text-xs text-slate-500">
                영수증을 올리면 금액·날짜·지급처가 자동으로 채워집니다 · 사진·PDF, 10MB 이하
              </span>
              <input
                key={fileKey}
                type="file"
                accept={ALLOWED_EXTENSIONS.join(",")}
                className="sr-only"
                disabled={busy}
                onChange={(e) => void pickFile(e.target.files?.[0])}
              />
            </label>
            )}
            {evidence.kind === "keep" && (
              <>
                <p className="text-slate-600">{editing ? "붙어 있는 증빙" : "원본 거래의 증빙을 그대로 붙입니다"}</p>
                <EvidenceView path={evidence.path} />
              </>
            )}
            {evidence.kind === "new" && <p className="text-slate-600">새 증빙: {evidence.file.name}</p>}
            {evidence.kind !== "none" && (
              <button type="button" onClick={removeEvidence} disabled={busy} className="text-slate-600 underline disabled:opacity-50">
                증빙 떼기
              </button>
            )}
            {fileNote && <p role="status" className="text-amber-700">{fileNote}</p>}
            {mismatch && (
              <p role="status" className="text-amber-700">
                영수증 합계 {formatWon(evidenceTotal)}과 금액이 다릅니다. 그대로 저장할 수 있습니다.
              </p>
            )}
          </div>
        )}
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
        {isFee && fee && (
          <PaymentLinksField students={fee.students} fees={fees} links={links} txAmount={amountResult.value} disabled={busy} onChange={setLinks} />
        )}
        {!carryover && !isFee && (events.length > 0 || isEventFee || eventId !== "") && (eventOpen || isEventFee || eventId !== "" ? (
          <label className="block text-sm">
            행사
            <select
              className={field}
              value={eventId}
              onChange={(e) => {
                setEventId(e.target.value);
                setEventLinks([]); // participants belong to one event, whatever the category is now
              }}
            >
              <option value="">{isEventFee ? "선택" : "선택 안 함"}</option>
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
        {isEventFee && events.length === 0 && (
          <p className="text-sm text-amber-700">이 연도에 행사가 없습니다. 설정의 항목·행사에서 행사를 추가해 주세요.</p>
        )}
        {isEventFee && event && eventId !== "" && (
          <EventPaymentsField views={eventViews} links={eventLinks} txAmount={amountResult.value} disabled={busy} onChange={setEventLinks} />
        )}
        {!carryover && prior && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={correction}
              onChange={(e) => { setCorrection(e.target.checked); setDate(e.target.checked ? prior.ends_on : today()); setDateTouched(true); }}
            />
            전년도 정정
          </label>
        )}
        <label className="block text-sm">
          날짜
          <input type="date" className={field} value={actualDate} disabled={carryover} min={range.starts_on} max={range.ends_on} onChange={(e) => { setDate(e.target.value); setDateTouched(true); }} />
        </label>
        <label className="block text-sm">
          금액
          <input inputMode="numeric" className={field} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {amount !== "" && amountResult.error && <p role="alert" className="text-sm text-red-600">{amountResult.error}</p>}
        {!transfer && (
          <>
            <label className="block text-sm">
              적요
              <input className={field} value={summary} onChange={(e) => setSummary(e.target.value)} />
            </label>
            <label className="block text-sm">
              {counterpartyLabel(kind)}
              <input className={field} value={counterparty} onChange={(e) => setCounterparty(e.target.value)} />
            </label>
          </>
        )}
        <label className="block text-sm">
          메모
          <textarea className={field} value={memo} onChange={(e) => setMemo(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={!valid || busy || reading} className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50">
            임시저장
          </button>
          <button
            ref={submitButton}
            type="button"
            disabled={!valid || busy || reading}
            onClick={() => (transfer ? setConfirming(true) : void save(true))}
            className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            저장 후 제출
          </button>
        </div>
      </form>
      {confirming && amountResult.value != null && (
        <SubmitDialog
          title={isEventFee ? "행사 참가비 제출 확인" : "학생회비 제출 확인"}
          listLabel={isEventFee ? "연결된 참가자" : "연결된 학생"}
          emptyText={isEventFee ? "연결된 참가자가 없습니다." : "연결된 학생이 없습니다."}
          date={actualDate}
          amount={amountResult.value}
          rows={dialogRows}
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void save(true).finally(() => setConfirming(false))}
        />
      )}
    </>
  );
}

/** One line of the submit dialog: who, how much, and a badge when the amount is off the standard. */
interface DialogRow {
  key: number;
  label: string;
  amount: number;
  badge: { tone: "over" | "short"; text: string } | null;
}

/** 제출 확인 for 학생회비 and 행사 참가비: the deposit and who it is linked to, before it goes to the approvers. */
function SubmitDialog(props: {
  title: string;
  listLabel: string;
  emptyText: string;
  date: string;
  amount: number;
  rows: DialogRow[];
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  const { busy, onCancel } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  const linked = props.rows.reduce((a, r) => a + r.amount, 0);
  const rest = props.amount - linked;
  // Per row, so a +50,000 and a -50,000 that cancel out in the total still show
  const off = props.rows.filter((r) => r.badge).length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="fee-submit-title" className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 text-sm shadow-lg">
        <h3 id="fee-submit-title" className="text-base font-semibold text-slate-900">{props.title}</h3>
        <p>
          {props.date} · {formatWon(props.amount)}
        </p>
        {props.rows.length > 0 ? (
          <ul aria-label={props.listLabel} className="max-h-60 space-y-0.5 overflow-y-auto rounded border border-slate-200 p-2 text-slate-600">
            {props.rows.map((r) => (
              <li key={r.key} className="flex justify-between gap-2">
                <span>{r.label}</span>
                <span>
                  {formatWon(r.amount)}
                  {r.badge && (
                    <span className={`ml-1 rounded px-1 text-xs ${r.badge.tone === "over" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                      {r.badge.text}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-600">{props.emptyText}</p>
        )}
        {off > 0 && <p className="text-amber-700">기준과 다른 금액이 {off}명 있습니다.</p>}
        {props.rows.length > 0 && rest > 0 && <p className="text-amber-700">미연결 {formatWon(rest)}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" autoFocus disabled={busy} onClick={onCancel} className="rounded border border-slate-300 px-3 py-1.5 disabled:opacity-50">
            취소
          </button>
          <button type="button" disabled={busy} onClick={props.onConfirm} className="rounded bg-slate-900 px-3 py-1.5 text-white disabled:opacity-50">
            제출
          </button>
        </div>
      </div>
    </div>
  );
}
