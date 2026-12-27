import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Lock } from "lucide-react";
import BudgetNotice from "../components/BudgetNotice";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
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
import {
  addTransactionEvidence,
  getRefundLink,
  listFeePolicies,
  listTransactionEvidences,
  removeTransactionEvidence,
  setRefundLink,
} from "../lib/db/refunds";
import { clearDbCache } from "../lib/db/cache";
import { ALLOWED_EXTENSIONS, ApiError, fileError, heicToJpeg, isHeic, ocrReceipt } from "../lib/api";
import { KIND_LABELS, canWriteCarryover, counterpartyLabel, formatWon, noEvidenceQuestion, parseAmount, priorYearForCorrection } from "../lib/ledgerFormat";
import { notify } from "../components/Toast";
import EvidenceView from "../components/EvidenceView";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Button, { buttonClass } from "../components/ui/Button";
import Card from "../components/ui/Card";
import { confirmDialog, TOO_SOON } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import FileDropzone from "../components/ui/FileDropzone";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Select from "../components/ui/Select";
import Textarea from "../components/ui/Textarea";
import PaymentLinksField, { checkLinks, type LinkDraft } from "../components/PaymentLinksField";
import EventPaymentsField from "../components/EventPaymentsField";
import ExtraEvidencesField, { draftKey, planEvidenceSync, type ExtraDraft } from "../components/ExtraEvidencesField";
import RefundCalculator from "../components/RefundCalculator";
import StudentPicker from "../components/StudentPicker";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { useLeaveWarning } from "../hooks/useLeaveWarning";
import { REFUNDS_UNREAD, checkPaymentAgainstCohort, countedRefunds, openRefundWarning, studentFees } from "../lib/fees";
import { receiptDate } from "../lib/receiptDate";
import { UNANSWERED, UnansweredError } from "../lib/unanswered";
import {
  INITIAL_CALC,
  MAX_ADJUST_REASON,
  buildLink,
  buildManualLink,
  calcFromLink,
  calcFromQuery,
  calculateRefund,
  currentPolicy,
  parseCount,
  toInput,
  type CalcState,
} from "../lib/refund";
import { checkEventLinks, checkEventPayment, eventPaid, participantViews, type EventLinkDraft } from "../lib/eventFees";
import type {
  Category,
  DraftInput,
  EventPayment,
  EvidenceInput,
  FeeData,
  FeePolicy,
  LedgerEvent,
  StudentPayment,
  StudentRefund,
  Transaction,
  TransactionDetail,
  TransactionEvidence,
  TransactionKind,
} from "../types/ledger";
import type { FiscalYear, OrgContextValue } from "../types/org";
import type { ReceiptOut } from "../types/receipt";

interface Loaded {
  categories: Category[];
  events: LedgerEvent[];
  src: TransactionDetail | null; // edit target or the approved row being corrected
  like: Transaction | null; // "같은 항목·행사로 하나 더": its kind, category and event start the new row
  fee: FeeData | null; // roster and payments for 학생 연결; null for whoever cannot read the roster
  links: StudentPayment[]; // the edited row's links, or the corrected original's (a correction starts with them)
  event: EventData | null; // participants and payments of the year's events; null for whoever cannot read the roster
  eventLinks: EventPayment[]; // the same for the row's participant links
  policies: FeePolicy[]; // every version of the refund rules; empty for whoever cannot read the roster
  refundLink: StudentRefund | null; // the edited row's refund link, or the corrected original's (a correction starts with it)
  extras: TransactionEvidence[]; // the same for the row's extra documents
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
  const frozen = useFrozenYear(ctx); // read once on the way in: a request made meanwhile must not take what is being typed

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
      roster ? listFeePolicies(orgId) : [],
      roster && srcId != null ? getRefundLink(srcId) : null,
      roster && srcId != null ? listTransactionEvidences(srcId) : [],
    ]).then(
      ([categories, events, src, like, fee, links, event, eventLinks, policies, refundLink, extras]) =>
        !stale && setData({ categories, events, src, like: like?.tx ?? null, fee, links, event, eventLinks, policies, refundLink, extras }),
      () => !stale && setError("거래 정보를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, orgId, srcId, likeId, roster]);

  if (!year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;
  if (readOnlyReason) return <p className="text-sm text-ink-muted">읽기 전용 연도에서는 거래를 작성할 수 없습니다.</p>;
  if (frozen) {
    return (
      <div className="max-w-2xl space-y-6 break-keep">
        <PageHeader back={{ to: "/ledger", label: "장부" }} title={editing ? "거래 수정" : "거래 작성"} />
        <Card>
          <EmptyState
            icon={Lock}
            title="마감 요청 중이라 거래를 작성하거나 수정할 수 없습니다."
            description="요청을 철회하면 다시 쓸 수 있습니다."
            action={<Link to="/ledger/closing" className={buttonClass()}>연도 마감 화면</Link>}
          />
        </Card>
      </div>
    );
  }
  if (error) return <Alert tone="danger" role="alert">{error}</Alert>;
  if (!data) return <p className="text-sm text-ink-muted">불러오는 중…</p>;
  if (srcId != null && !data.src) return <Alert tone="danger" role="alert">거래를 찾을 수 없습니다.</Alert>;
  if (editing && !data.src?.actions.includes("edit")) return <Alert tone="danger" role="alert">수정할 수 없는 거래입니다.</Alert>;
  // Date range and carryover rules below are the selected year's, so the row must belong to it
  if (data.src && data.src.tx.fiscal_year_id !== year.id) {
    return <Alert tone="danger" role="alert">선택한 회계연도의 거래가 아닙니다. 연도를 바꿔 다시 열어 주세요.</Alert>;
  }

  return <TransactionForm ctx={ctx} year={year} data={data} editing={editing} />;
}

const today = () => new Date().toLocaleDateString("sv-SE"); // local YYYY-MM-DD (toISOString is UTC: yesterday before 9am in Korea)

type Evidence =
  | { kind: "none" }
  | { kind: "keep"; path: string; total: number | null } // the row's own file, or the original's on a correction
  | { kind: "new"; file: File; fingerprint: string; total: number | null };
const NO_EVIDENCE: Evidence = { kind: "none" };
const NOT_ATTACHED = "임시저장은 했지만 증빙은 붙이지 않았습니다.";

/** What became of the last receipt: the line under the file box. "" = nothing to say. */
interface OcrNote {
  head: string; // the fields it filled in, or why it could not be read
  unread: string;
  date: string; // why the date is still today's: said until the user sets it
  kept: string; // fields that already had a value
}

function TransactionForm({ ctx, year, data, editing }: { ctx: OrgContextValue; year: FiscalYear; data: Loaded; editing: boolean }) {
  const navigate = useNavigate();
  const roster = ctx.canReadRoster;
  const tx = data.src?.tx ?? null;
  const like = data.like?.kind === "carryover" ? null : data.like;
  const start = tx ?? like; // kind, category and event; an event belongs to one year
  // A copied row ("하나 더") brings only what can still be picked: not a hidden category or event, nor another year's event
  const likeCategory = like && data.categories.some((c) => c.id === like.category_id && !c.hidden) ? like.category_id : null;
  const likeEvent =
    like && like.fiscal_year_id === year.id && data.events.some((e) => e.id === like.event_id && !e.hidden) ? like.event_id : null;
  const [search] = useSearchParams();
  // From the fee settings page's calculator: ?refund_student=…&r=…&n=…: a new 환불 expense with the calculation filled in
  const prefill = !tx && !like ? calcFromQuery(search) : null;
  const refundCategory = data.categories.find((c) => c.student_refund && !c.hidden);
  const startCategory = tx ? tx.category_id : (likeCategory ?? (prefill ? (refundCategory?.id ?? null) : null));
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
  // The approved row this one replaces: its links and its refund stop counting once this is approved, so they are not "already paid"
  const replacedId = editing ? (tx?.replaces_id ?? null) : (tx?.id ?? null);
  const fees = useMemo(() => {
    if (!fee) return new Map();
    const payments = fee.payments.filter((p) => p.transaction_id == null || p.transaction_id !== replacedId);
    return studentFees(fee.students, fee.fees, payments, new Set(fee.entries.map((e) => e.id)), countedRefunds(fee.refunds, fee.refundEntries, replacedId));
  }, [fee, replacedId]);
  // 학생 환불 (5-2): the student, the calculator's inputs, the amount's own reason, and the extra documents
  const [refundStudent, setRefundStudent] = useState<number | null>(data.refundLink?.student_id ?? prefill?.studentId ?? null);
  const [calc, setCalc] = useState<CalcState>(data.refundLink ? calcFromLink(data.refundLink) : (prefill?.state ?? INITIAL_CALC));
  const [adjust, setAdjust] = useState(typeof data.refundLink?.applied_rule_snapshot.reason === "string" ? data.refundLink.applied_rule_snapshot.reason : "");
  const [amountTouched, setAmountTouched] = useState(tx != null); // a saved row keeps its amount until "계산 금액 넣기"
  const [extras, setExtras] = useState<ExtraDraft[]>(() =>
    data.extras.map((row) => (editing ? { key: draftKey(), kind: "saved", row } : { key: draftKey(), kind: "inherit", row, label: row.label })),
  );
  const uploadedExtras = useRef(new Map<File, { path: string; hash: string }>()); // reused when a save is retried
  const policy = useMemo(() => currentPolicy(data.policies, ctx.years, year), [data.policies, ctx.years, year]);
  const event = data.event;
  // Each participant of the chosen event with the fee that applies to them (the original's own links do not count as paid)
  const eventViews = useMemo(() => {
    if (!event || !fee || eventId === "") return [];
    const students = new Map(fee.students.map((s) => [s.id, s]));
    const mine = event.participants.filter((p) => p.event_id === Number(eventId));
    return participantViews(mine, students, fees, event.fees, eventPaid(event.payments, event.approvedIds, replacedId));
  }, [event, fee, fees, eventId, replacedId]);
  const hadExtras = useRef(data.extras.length > 0); // the row holds extra documents (stored before, or attached by an earlier save of this visit)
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
  const [ocr, setOcr] = useState<OcrNote | null>(null);
  const autoFilled = useRef(new Set<"amount" | "counterparty" | "date">()); // what the attached receipt filled in and nobody has typed over
  const [reading, setReading] = useState(false);
  const [converting, setConverting] = useState(false); // a HEIC is being turned into a JPEG: the evidence is not attached yet
  const [extraBusy, setExtraBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; look?: { to: string; label: string } } | null>(null); // look: where to see what became of a save without an answer
  const [feeEvidenceOpen, setFeeEvidenceOpen] = useState(false); // 학생회비: the optional attachment stays folded
  const [confirming, setConfirming] = useState(false); // 학생회비 제출 확인
  const submitButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    // Back to the button that opened the dialog (the form is inert while it is open)
    if (wasConfirming.current && !confirming) submitButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  // A save that finishes after the user left must not pull them back to its detail page. Known in the very commit that
  // takes the form away: leaving also answers an open question, and what follows the answer runs right after it
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const carryover = kind === "carryover";
  const range = correction && prior ? prior : year;
  const amountResult = parseAmount(amount, kind);
  const actualDate = carryover ? year.starts_on : date;
  const now = { kind, range, amount, counterparty, dateTouched };
  const latest = useRef(now); // read after the OCR await: the user may change them meanwhile
  latest.current = now;
  const evidenceTotal = carryover || evidence.kind === "none" ? null : evidence.total;
  const mismatch = evidenceTotal != null && amountResult.value != null && evidenceTotal !== amountResult.value;
  // Only 학생회비 income rows take links; on any other row save_draft drops them, so nothing is sent
  const isFee = kind === "income" && data.categories.some((c) => String(c.id) === categoryId && c.student_fee);
  const linkError = isFee && fee ? checkLinks(links, amountResult.value).error : null;
  // Only 행사 참가비 income rows take participant links, like the 학생회비 ones
  const isEventFee = kind === "income" && data.categories.some((c) => String(c.id) === categoryId && c.event_fee);
  const eventLinkError = isEventFee && event ? checkEventLinks(eventLinks, amountResult.value).error : null;
  // Only 환불 expense rows take a student and extra documents; like the transfers below they carry no name in the ledger text
  const isRefund = kind === "expense" && data.categories.some((c) => String(c.id) === categoryId && c.student_refund);
  const refundStudentRow = fee?.students.find((s) => s.id === refundStudent) ?? null;
  const refundFee = refundStudentRow ? fees.get(refundStudentRow.id) : undefined;
  const refundWarning = (from: FeeData) => refundStudentRow && openRefundWarning(from, refundStudentRow.id, savedId ?? (editing ? tx!.id : null));
  /** Read again, past the 3 second cache: another officer may have written one since the form was opened. */
  const checkRefunds = () => {
    clearDbCache();
    return loadFeeData(ctx.organization!.id).then(refundWarning, () => REFUNDS_UNREAD);
  };
  const refundInput =
    isRefund && refundStudentRow
      ? toInput(calc, refundStudentRow, { netPaid: refundFee?.paid ?? 0, due: refundFee?.due ?? null }, policy?.policy ?? null)
      : null;
  const refundResult = refundInput ? calculateRefund(refundInput) : null;
  // With no calculation (no policy in force) the amount is the officer's and needs its reason: the calculated amount is then 0
  const manualRefund = isRefund && refundStudentRow != null && refundInput == null && calc.reason !== "overpayment" && !policy;
  const calculated = refundResult?.calculatedAmount ?? 0;
  const needsAdjust = isRefund && amountResult.value != null && amountResult.value !== calculated;
  const adjustError = needsAdjust && (adjust.trim() === "" || [...adjust].length > MAX_ADJUST_REASON);
  const overNet = isRefund && refundFee != null && amountResult.value != null && amountResult.value > Math.max(refundFee.paid, 0);
  const refundError = isRefund
    ? !roster
      ? "학생 환불은 학생 명단을 볼 수 있는 임원만 작성할 수 있습니다."
      : refundStudentRow == null
        ? "환불받는 학생을 고르세요."
        : refundInput == null && !manualRefund
          ? "환불 계산에 필요한 값을 확인하세요(등록한 학기 수 0~20, 물품 수량 0~100)."
          : adjustError
            ? "계산된 금액과 다른 금액입니다. 사유를 적어 주세요(200자까지)."
            : overNet
              ? "환불 금액이 이 학생의 순납부액보다 큽니다."
              : null
    : null;
  // A refund's documents (bank copy, 학적 papers) go only into the extra evidences: the top attachment is readable by every officer of the year, the extras by the roster readers only
  const noEvidence = isRefund && extras.length === 0; // the DB wants one document before a refund is submitted
  // The calculated amount fills the amount until the officer types their own
  useEffect(() => {
    if (isRefund && !amountTouched && refundResult) setAmount(refundResult.calculatedAmount > 0 ? String(refundResult.calculatedAmount) : "");
  }, [isRefund, amountTouched, refundResult?.calculatedAmount]); // eslint-disable-line react-hooks/exhaustive-deps
  // What a reload would lose: whatever was entered since the row was last stored, also a photo still being converted. An amount the
  // calculator filled in is not an entry
  const entered = [
    kind, categoryId, eventId, correction, date, isRefund && !amountTouched ? null : amount, summary, counterparty, memo,
    links, eventLinks, refundStudent, calc, adjust, extras, evidence,
  ];
  const [stored, setStored] = useState(entered);
  useLeaveWarning(busy || converting || extraBusy || entered.some((value, i) => value !== stored[i]));
  // Only the confirm dialog shows these rows: not worked out on every keystroke, and students are looked up in a Map, not scanned per link
  const studentById = useMemo(() => new Map((fee?.students ?? []).map((s) => [s.id, s])), [fee?.students]);
  const dialogRows: DialogRow[] = !confirming
    ? []
    : isRefund
    ? [{ key: refundStudent ?? 0, label: refundStudentRow ? `${refundStudentRow.name} (${refundStudentRow.student_no})` : "학생", amount: amountResult.value ?? 0, badge: null }]
    : isEventFee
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
        const st = studentById.get(l.student_id);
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
  const transfer = isFee || isEventFee || isRefund;
  const feeSummaryText = isRefund
    ? "학생회비 환불"
    : isEventFee
      ? `행사 참가비${eventLinks.length > 0 ? ` (${eventLinks.length}명)` : ""}`
      : `학생회비 납부${links.length > 0 ? ` (${links.length}명)` : ""}`;
  const valid =
    refundError == null &&
    linkError == null &&
    eventLinkError == null &&
    amountResult.value != null &&
    (transfer || summary.trim() !== "") &&
    (!isEventFee || eventId !== "") &&
    (carryover || (categoryId !== "" && actualDate >= range.starts_on && actualDate <= range.ends_on));

  const correctionId = useId();
  const reasonId = useId();
  const invalidReason = () =>
    !carryover && categoryId === ""
      ? "항목을 골라야 저장할 수 있습니다."
      : refundError != null
        ? refundError
        : isEventFee && eventId === ""
          ? "행사를 골라야 저장할 수 있습니다."
          : linkError != null
            ? "연결한 학생의 금액을 확인해야 저장할 수 있습니다."
            : eventLinkError != null
              ? "연결한 참가자의 금액을 확인해야 저장할 수 있습니다."
              : amountResult.value == null
                ? "금액을 바르게 적어야 저장할 수 있습니다."
                : !transfer && summary.trim() === ""
                  ? "적요를 적어야 저장할 수 있습니다."
                  : `날짜가 ${range.starts_on} ~ ${range.ends_on} 안이어야 저장할 수 있습니다.`;
  const draftReason = busy
    ? "저장하는 중입니다."
    : reading
      ? "파일을 처리하는 동안에는 저장할 수 없습니다."
      : extraBusy
        ? "추가 증빙 사진을 변환하는 동안에는 저장할 수 없습니다."
        : valid
          ? null
          : invalidReason();
  const submitReason = draftReason ?? (noEvidence ? "증빙을 붙여야 제출할 수 있습니다. 임시저장은 할 수 있습니다." : null);

  async function pickFile(chosen: File | undefined) {
    if (!chosen) return;
    const bad = fileError(chosen);
    if (bad) {
      setFileNote(bad);
      setFileKey((k) => k + 1);
      return;
    }
    let file = chosen;
    if (isHeic(chosen)) {
      // Storage keeps the picked file and only Safari can draw a HEIC: what gets attached (and read) is the JPEG the server makes
      picked.current = chosen;
      setFileNote("사진을 변환하는 중…");
      setReading(true);
      setConverting(true);
      try {
        file = await heicToJpeg(chosen);
      } catch (e) {
        if (picked.current === chosen) {
          setFileNote(e instanceof Error ? e.message : "사진을 변환하지 못했습니다.");
          setReading(false);
          setConverting(false);
          setFileKey((k) => k + 1);
        }
        return;
      }
      if (picked.current !== chosen) return; // another file was picked, or the evidence removed, meanwhile
    }
    picked.current = file;
    setConverting(false);
    dropAutoFilled();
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
      const r = await ocrReceipt(file, ctx.organization?.id);
      if (picked.current !== file) return;
      setEvidence({ kind: "new", file, fingerprint: r.receipt_fingerprint, total: r.total_amount });
      setOcr(fillFrom(r));
      setFileNote(null);
    } catch (e) {
      if (picked.current !== file) return;
      setOcr({
        head: `자동 입력을 하지 못했습니다.${e instanceof ApiError ? ` ${e.message}` : ""}`,
        unread: "빈 칸은 직접 입력해 주세요",
        date: "날짜는 오늘 날짜 그대로입니다. 확인해 주세요",
        kept: "",
      });
      setFileNote(null);
    } finally {
      if (picked.current === file) setReading(false);
    }
  }

  /** Fills in the fields that are still empty (what the user typed wins) and says what became of each. */
  function fillFrom(r: ReceiptOut): OcrNote {
    const at = latest.current;
    const filled: string[] = [];
    const unread: string[] = [];
    const kept: string[] = [];
    if (at.amount !== "") kept.push("금액");
    else if (r.total_amount == null) unread.push("금액");
    else {
      setAmount(String(r.total_amount));
      autoFilled.current.add("amount");
      filled.push("금액");
    }
    const who = counterpartyLabel(at.kind);
    if (at.counterparty !== "") kept.push(who);
    else if (r.merchant_name === "") unread.push(who);
    else {
      setCounterparty(r.merchant_name);
      autoFilled.current.add("counterparty");
      filled.push(who);
    }
    const day = receiptDate(r.transaction_date);
    let date = "";
    if (at.dateTouched) kept.push("날짜");
    else if (day == null) date = "날짜는 읽지 못해 오늘 날짜 그대로입니다. 확인해 주세요";
    else if (day < at.range.starts_on || day > at.range.ends_on) date = `영수증 날짜(${day})가 이 회계연도 밖이라 오늘 날짜 그대로입니다. 확인해 주세요`;
    else {
      setDate(day);
      autoFilled.current.add("date");
      filled.push("날짜");
    }
    return {
      head: `자동 입력: ${filled.join(" · ") || "없음"}`,
      unread: unread.length > 0 ? `${unread.join(" · ")} 칸은 읽지 못했습니다. 직접 입력해 주세요` : "",
      date,
      kept: kept.length > 0 ? `${kept.join(" · ")} 칸은 이미 적힌 값 그대로입니다` : "",
    };
  }

  /** Another file, or none: the last receipt's values go with it. What the user typed or a saved row holds stays. */
  function dropAutoFilled() {
    const was = autoFilled.current;
    const at = latest.current;
    autoFilled.current = new Set();
    setOcr(null);
    // In the ref too: the next receipt may be read before this is drawn
    if (was.has("amount")) setAmount((at.amount = ""));
    if (was.has("counterparty")) setCounterparty((at.counterparty = ""));
    if (was.has("date") && !at.dateTouched) setDate(today());
  }

  function removeEvidence() {
    picked.current = null;
    dropAutoFilled();
    setEvidence(NO_EVIDENCE);
    setFileNote(null);
    setReading(false);
    setConverting(false);
    setFileKey((k) => k + 1);
  }

  /** Bring the saved row's evidence in line with the form; false = the user declined a duplicate, or left before saying. */
  async function syncEvidence(rowId: number, uid: string | null): Promise<boolean> {
    const ev = carryover || isRefund ? NO_EVIDENCE : evidence;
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
        const ok =
          active.current && // never asked on the screen they went to
          (await confirmDialog({
            title: "이미 장부에 같은 증빙이 있습니다",
            message: "그래도 붙이면 중복 의심으로 표시되고, 해제 전에는 승인할 수 없습니다.",
            confirmLabel: "그래도 붙이기",
          })) &&
          active.current;
        if (!ok) return false; // refused for certain: the row is unchanged
        await attachEvidence(rowId, input, true);
      }
    } catch (e) {
      setAttached(null); // the DB may have applied it before the answer was lost
      throw e;
    }
    setAttached(input?.path ?? "");
    return true;
  }

  function makeLink(studentId: number) {
    if (refundInput && refundResult) {
      return buildLink({ studentId, policyId: policy?.id ?? null, input: refundInput, result: refundResult, adjustment: needsAdjust ? adjust : "" });
    }
    return buildManualLink({
      studentId,
      reason: calc.reason,
      consumedSemesters: parseCount(calc.consumed, 0, 20) ?? 0,
      netPaid: refundFee?.paid ?? 0,
      entryType: refundStudentRow!.entry_type,
      adjustment: adjust,
    });
  }

  /** Make the stored extra documents match the form. It reads what the row holds first, so a retry after a partial failure never meets "이미 붙인 파일입니다". */
  async function syncExtras(rowId: number, uid: string | null, drafts: ExtraDraft[]) {
    const current = await listTransactionEvidences(rowId);
    const plan = planEvidenceSync(current, drafts, (f) => uploadedExtras.current.get(f)?.path);
    for (const row of plan.remove) await removeTransactionEvidence(row.id); // first: it frees room under the limit of ten
    for (const d of plan.add) {
      if (d.kind === "inherit") {
        // A correction takes over the original's document with the original's own hash
        await addTransactionEvidence(rowId, d.row.path, d.row.file_hash, d.label.trim());
        continue;
      }
      let up = uploadedExtras.current.get(d.file);
      if (!up) {
        const [path, hash] = await Promise.all([uploadEvidence(d.file, uid), fileSha256(d.file)]);
        up = { path, hash };
        uploadedExtras.current.set(d.file, up);
      }
      await addTransactionEvidence(rowId, up.path, up.hash, d.label.trim());
    }
  }

  /** 저장 후 제출. Student money has a dialog of its own; an expense with nothing attached is asked about once. */
  async function submit() {
    if (transfer) return setConfirming(true);
    const bare = kind === "expense" && evidence.kind === "none";
    if (bare && !(await confirmDialog(noEvidenceQuestion({ occurred_on: actualDate, amount: amountResult.value!, summary })))) return;
    await save(true);
  }

  async function save(thenSubmit: boolean) {
    if (!valid || amountResult.value == null) return;
    const from = document.activeElement as HTMLElement | null;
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
      event_id: carryover || isFee || isRefund || eventId === "" ? null : Number(eventId),
    };
    setBusy(true);
    setError(null);
    let id = input.id;
    let failed = "거래를 저장하지 못했습니다.";
    try {
      const newFile = (!isRefund && evidence.kind === "new") || (isRefund && extras.some((d) => d.kind === "new"));
      const uid = newFile ? await currentUserId() : null; // the account this save belongs to
      const newId = await saveDraft(input);
      setSavedId(newId);
      id = newId;
      failed = `임시저장은 했지만 ${thenSubmit ? "제출하지" : "연결이나 증빙을 저장하지"} 못했습니다.`;
      // Before the evidence: declining a duplicate stops there, and the links must already be saved
      if (isFee && fee) await setPaymentLinks(newId, links.map((l) => ({ student_id: l.student_id, amount: Number(l.amount) })));
      if (isEventFee && event) {
        await setEventPayments(newId, eventLinks.map((l) => ({ participant_id: l.participant_id, amount: Number(l.amount) })));
      }
      // Never without roster access: null would remove a link the caller cannot see. A row moved out of 환불 loses its link in save_draft
      if (roster && isRefund && refundStudentRow) await setRefundLink(newId, makeLink(refundStudentRow.id));
      // A refund that was saved with extra documents earlier in this visit and is now another kind must drop them too
      if (roster && (isRefund || hadExtras.current)) {
        await syncExtras(newId, uid, isRefund ? extras : []);
        hadExtras.current = isRefund;
      }
      if (!(await syncEvidence(newId, uid))) {
        // The draft is saved; the uploaded file stays for a retry, and nothing is submitted
        if (!active.current) return void notify(NOT_ATTACHED); // no form left to say it in
        setError({ text: `${NOT_ATTACHED} 다른 파일을 고르거나 다시 저장해 중복 의심으로 붙일 수 있습니다.` });
        flushSync(() => setBusy(false)); // the buttons are off while saving: only now can the keyboard go back
        from?.focus();
        return;
      }
      setStored(entered); // the row holds all of it: only its submission can still fail
      if (thenSubmit) await submitTransaction(newId);
      notify(thenSubmit ? "제출했습니다." : "임시저장했습니다.");
      if (active.current) navigate(`/ledger/${newId}`);
    } catch (e) {
      const unanswered = e instanceof UnansweredError;
      const text = unanswered ? UNANSWERED : ledgerErrorMessage(e as Error);
      const look =
        id != null
          ? { to: `/ledger/${id}`, label: `거래 #${id}` }
          : unanswered
            ? { to: "/ledger?status=draft&mine=1", label: "내 임시저장" } // no id came back: at most a new draft of mine was made
            : { to: `/ledger/new?${search}`, label: "거래 작성" }; // nothing was stored
      if (active.current) {
        setError({ text, look: unanswered ? look : undefined });
        setBusy(false);
      } else {
        // The form is gone: without this nobody would know. The year, as another one may be selected by now
        const what = unanswered ? `${year.year}년도 거래 ${thenSubmit ? "제출" : "저장"}:` : failed;
        notify(`${what} ${text}`, { action: { label: `${look.label} 열기`, onClick: () => navigate(look.to) } });
      }
    }
  }

  const kinds = (["income", "expense", "carryover"] as const).filter(
    (k) => k !== "carryover" || kind === "carryover" || canWriteCarryover(ctx.myRoles, ctx.years, year),
  );
  // A hidden category or event stays offered only as the row's saved value, so picking another can be undone
  const categories = data.categories.filter((c) => c.kind === kind && (!c.hidden || c.id === tx?.category_id));
  const events = data.events.filter((e) => !e.hidden || e.id === tx?.event_id);
  const ocrTodo = ocr ? [ocr.unread, dateTouched ? "" : ocr.date].filter(Boolean) : [];
  const ocrRest = ocr ? [...ocrTodo, ocr.kept].filter(Boolean).join(". ") : "";
  const note = fileNote ?? (ocr && (ocrRest ? `${ocr.head} (${ocrRest})` : ocr.head));

  return (
    <>
      <form
        className="max-w-2xl space-y-6 break-words break-keep"
        inert={confirming}
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <PageHeader back={{ to: "/ledger", label: "장부" }} title={editing ? "거래 수정" : tx ? "거래 수정본 작성" : "거래 작성"} />
        {editing && tx?.status === "rejected" && tx.rejected_reason && <Alert tone="danger">반려 사유: {tx.rejected_reason}</Alert>}
        <Card className="space-y-4 text-sm">
          <FormField label="종류">
            <Select value={kind} disabled={tx != null && (!editing || tx.replaces_id != null)} onChange={(e) => { setKind(e.target.value as TransactionKind); setCategoryId(""); }}>
              {kinds.map((k) => (
                <option key={k} value={k}>{KIND_LABELS[k]}</option>
              ))}
            </Select>
          </FormField>
          {!carryover && !isRefund && (
            <div className="space-y-2">
              {transfer && !(feeEvidenceOpen || evidence.kind !== "none") ? (
                <Button size="sm" onClick={() => setFeeEvidenceOpen(true)}>
                  + 거래 내역·증빙 첨부 (선택)
                </Button>
              ) : (
                <FileDropzone
                  key={fileKey}
                  label={transfer ? "거래 내역·증빙" : "영수증·증빙 파일 선택"}
                  hint={transfer ? "사진·PDF, 10MB 이하" : "영수증을 올리면 금액·날짜·지급처가 자동으로 채워집니다 · 사진·PDF, 10MB 이하"}
                  accept={ALLOWED_EXTENSIONS.join(",")}
                  disabled={busy}
                  fileName={evidence.kind === "new" ? `새 증빙: ${evidence.file.name}` : null}
                  onPick={(f) => void pickFile(f)}
                />
              )}
              {evidence.kind === "keep" && (
                <>
                  <p className="text-ink-muted">{editing ? "붙어 있는 증빙" : "원본 거래의 증빙을 그대로 붙입니다"}</p>
                  <EvidenceView path={evidence.path} />
                </>
              )}
              {(evidence.kind !== "none" || converting) && (
                <Button size="sm" onClick={removeEvidence} disabled={busy}>
                  증빙 떼기
                </Button>
              )}
              {note && <p role="status" className={fileNote != null || ocrTodo.length > 0 ? "text-warning" : "text-ink-muted"}>{note}</p>}
              {mismatch && (
                <p role="status" className="text-warning">
                  영수증 합계 {formatWon(evidenceTotal)}과 금액이 다릅니다. 그대로 저장할 수 있습니다.
                </p>
              )}
            </div>
          )}
          {!carryover && (
            <FormField label="항목" required>
              <Select required={false} aria-required="true" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">선택</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </FormField>
          )}
          {isFee && fee && (
            <PaymentLinksField students={fee.students} fees={fees} links={links} txAmount={amountResult.value} disabled={busy} onChange={setLinks} />
          )}
          {isRefund && (
            <fieldset className="min-w-0 space-y-3 border-t border-surface-muted pt-3" disabled={busy}>
              <legend className="pr-2 font-semibold text-ink">학생 환불</legend>
              {!roster || !fee ? (
                <p role="alert" className="text-warning">학생 환불은 학생 명단을 볼 수 있는 임원만 작성할 수 있습니다.</p>
              ) : (
                <>
                  <StudentPicker students={fee.students} value={refundStudent} onChange={setRefundStudent} disabled={busy} />
                  {refundStudentRow && (
                    <RefundCalculator
                      student={refundStudentRow}
                      fee={refundFee}
                      policy={policy?.policy ?? null}
                      state={calc}
                      result={refundResult}
                      warning={refundWarning(fee)}
                      disabled={busy}
                      onChange={setCalc}
                    />
                  )}
                </>
              )}
            </fieldset>
          )}
          {isRefund && roster && fee && <ExtraEvidencesField drafts={extras} disabled={busy} onChange={setExtras} onBusyChange={setExtraBusy} />}
          {isRefund && attached && (
            <Alert tone="warning" role="status">
              이 거래에는 예전에 붙인 기본 증빙이 있습니다. 환불 서류는 추가 증빙으로만 받으므로 저장하면 떼어집니다. 필요한 서류는 추가 증빙으로 다시 올려 주세요.
            </Alert>
          )}
          {!carryover && !isFee && !isRefund && (events.length > 0 || isEventFee || eventId !== "") && (eventOpen || isEventFee || eventId !== "" ? (
            <FormField label="행사" required={isEventFee}>
              <Select
                required={false}
                aria-required={isEventFee}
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
              </Select>
            </FormField>
          ) : (
            <Button size="sm" onClick={() => setEventOpen(true)}>
              + 행사 연결
            </Button>
          ))}
          {isEventFee && events.length === 0 && (
            <p className="text-warning">이 연도에 행사가 없습니다. 설정의 항목·행사에서 행사를 추가해 주세요.</p>
          )}
          {isEventFee && event && eventId !== "" && (
            <EventPaymentsField views={eventViews} links={eventLinks} txAmount={amountResult.value} disabled={busy} onChange={setEventLinks} />
          )}
          {!carryover && prior && (
            <label className="flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                id={correctionId}
                name={correctionId}
                className="h-4 w-4 accent-brand"
                checked={correction}
                onChange={(e) => { setCorrection(e.target.checked); setDate(e.target.checked ? prior.ends_on : today()); setDateTouched(true); }}
              />
              전년도 정정
            </label>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="날짜" required={!carryover}>
              <Input type="date" required={false} aria-required={!carryover} value={actualDate} disabled={carryover} min={range.starts_on} max={range.ends_on} onChange={(e) => { setDate(e.target.value); setDateTouched(true); }} />
            </FormField>
            <FormField label="금액" required error={amount !== "" ? amountResult.error : null}>
              <Input inputMode="numeric" required={false} aria-required="true" className="text-right tabular-nums" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); autoFilled.current.delete("amount"); }} />
            </FormField>
          </div>
          {kind === "expense" && (
            <BudgetNotice
              yearId={year.id}
              categoryId={categoryId === "" ? null : Number(categoryId)}
              eventId={isRefund || eventId === "" ? null : Number(eventId)}
              amount={amountResult.value}
              original={editing ? null : tx}
              originalId={replacedId}
            />
          )}
          {isRefund && refundResult && (
            <p className="flex flex-wrap items-center gap-2 tabular-nums text-ink-muted">
              계산된 환불 금액 {formatWon(refundResult.calculatedAmount)}
              {amountResult.value !== refundResult.calculatedAmount && (
                <Button size="sm" onClick={() => { setAmountTouched(false); setAmount(refundResult.calculatedAmount > 0 ? String(refundResult.calculatedAmount) : ""); }}>
                  계산 금액 넣기
                </Button>
              )}
            </p>
          )}
          {needsAdjust && refundStudentRow && (
            <FormField label="금액 조정 사유 (계산 금액과 다른 금액입니다 · 200자까지, 학생 이름·계좌는 적지 마세요)" required>
              <Textarea required={false} aria-required="true" aria-label="조정 사유" maxLength={MAX_ADJUST_REASON} value={adjust} onChange={(e) => setAdjust(e.target.value)} />
            </FormField>
          )}
          {noEvidence && <p role="status" className="text-warning">제출하려면 이체확인증·학적변동확인서 등 증빙을 1건 이상 붙여 주세요(임시저장은 증빙 없이도 됩니다).</p>}
          {!transfer && (
            <>
              <FormField label="적요" required>
                <Input required={false} aria-required="true" value={summary} onChange={(e) => setSummary(e.target.value)} />
              </FormField>
              <FormField label={counterpartyLabel(kind)}>
                <Input value={counterparty} onChange={(e) => { setCounterparty(e.target.value); autoFilled.current.delete("counterparty"); }} />
              </FormField>
            </>
          )}
          <FormField label="메모">
            <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} />
          </FormField>
        </Card>
        {error && (
          <Alert
            tone="danger"
            role="alert"
            action={error.look && <Link to={error.look.to} target="_blank" className="focus-ring shrink-0 rounded font-medium underline">{error.look.label} 새 탭에서 열기</Link>}
          >
            {error.text}
          </Alert>
        )}
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button type="submit" disabled={!valid || busy || reading || extraBusy} aria-describedby={draftReason ? reasonId : undefined}>
              임시저장
            </Button>
            <Button
              ref={submitButton}
              variant="primary"
              disabled={!valid || busy || reading || extraBusy || noEvidence}
              aria-describedby={submitReason ? reasonId : undefined}
              onClick={() => void submit()}
            >
              저장 후 제출
            </Button>
          </div>
          {submitReason && <p id={reasonId} className="text-sm text-ink-muted">{submitReason}</p>}
        </div>
      </form>
      {confirming && amountResult.value != null && (
        <SubmitDialog
          title={isRefund ? "학생 환불 제출 확인" : isEventFee ? "행사 참가비 제출 확인" : "학생회비 제출 확인"}
          listLabel={isRefund ? "환불받는 학생" : isEventFee ? "연결된 참가자" : "연결된 학생"}
          emptyText={isEventFee ? "연결된 참가자가 없습니다." : "연결된 학생이 없습니다."}
          note={needsAdjust ? `계산 금액 ${formatWon(calculated)}과 다른 금액입니다.` : undefined}
          check={isRefund ? checkRefunds : undefined}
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
  note?: string;
  check?(): Promise<string | null>; // asked once, when the dialog opens: a warning to read before submitting, or null
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  const { busy, onCancel } = props;
  const [shownAt] = useState(() => performance.now());
  const [warning, setWarning] = useState<string | null | undefined>(props.check ? undefined : null); // undefined = still being read
  useEffect(() => {
    let stale = false;
    void props.check?.().then((w) => !stale && setWarning(w));
    return () => {
      stale = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the form behind is inert: nothing it asks about can change
  const card = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Only the form behind is inert, not the menu around it: Tab goes round in here, and while it saves (no button is on) nowhere
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
      if (e.key !== "Tab") return;
      e.preventDefault();
      // A list longer than its box is a stop too: the keyboard must get there to scroll it. Asked at every press, as a narrower window makes it longer
      const stops = [...card.current!.querySelectorAll<HTMLElement>("ul, button:enabled")].filter((el) => el.tagName !== "UL" || el.scrollHeight > el.clientHeight);
      const at = stops.indexOf(document.activeElement as HTMLElement);
      stops.at(e.shiftKey ? Math.max(at, 0) - 1 : (at + 1) % stops.length)?.focus();
    };
    // Focus can also land behind without Tab (back from the address bar). The question about the same evidence, asked while
    // it saves, lies on top and keeps the focus itself: two guards would take it from each other for ever
    const onFocus = (e: FocusEvent) => {
      if (busy || document.querySelector('[role="alertdialog"]:not([inert])')) return;
      if (!card.current!.contains(e.target as Node)) cancel.current!.focus();
    };
    window.addEventListener("keydown", onKey); // not in the capture phase: a question on top stops its own keys before they get here
    document.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
    };
  }, [busy, onCancel]);
  const linked = props.rows.reduce((a, r) => a + r.amount, 0);
  const rest = props.amount - linked;
  // Per row, so a +50,000 and a -50,000 that cancel out in the total still show
  const off = props.rows.filter((r) => r.badge).length;
  return (
    <div
      onMouseDown={(e) => e.preventDefault()} // the keyboard stays on the buttons wherever the mouse goes
      // The second click of a double click on 저장 후 제출 lands here too: it does not cancel
      onClick={(e) => e.target === e.currentTarget && !busy && performance.now() - shownAt > TOO_SOON && onCancel()}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-contain bg-ink/40 p-4 print:hidden"
    >
      <div ref={card} role="dialog" aria-modal="true" aria-labelledby="fee-submit-title" className="max-h-[90dvh] w-full max-w-md space-y-3 overflow-y-auto overscroll-contain rounded-lg border border-line bg-card p-5 text-sm text-ink shadow-xl">
        <h3 id="fee-submit-title" className="text-base font-semibold text-ink">{props.title}</h3>
        <p className="tabular-nums">
          {props.date} · {formatWon(props.amount)}
        </p>
        {props.rows.length > 0 ? (
          <ul tabIndex={0} aria-label={props.listLabel} className="focus-ring max-h-60 space-y-1 overflow-y-auto rounded-md border border-line px-3 py-2 text-ink-muted">
            {props.rows.map((r) => (
              <li key={r.key} className="flex justify-between gap-2">
                <span>{r.label}</span>
                <span className="whitespace-nowrap tabular-nums">
                  {formatWon(r.amount)}
                  {r.badge && (
                    <Badge tone={r.badge.tone === "over" ? "danger" : "warning"} className="ml-1">
                      {r.badge.text}
                    </Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted">{props.emptyText}</p>
        )}
        {off > 0 && <p className="text-warning">기준과 다른 금액이 {off}명 있습니다.</p>}
        {props.note && <p className="text-warning">{props.note}</p>}
        {warning !== null && (
          <div role="status">
            {warning === undefined ? <p className="text-ink-muted">이 학생의 다른 환불을 확인하는 중…</p> : <Alert tone="warning">{warning}</Alert>}
          </div>
        )}
        {props.rows.length > 0 && rest > 0 && <p className="text-warning">미연결 {formatWon(rest)}</p>}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} autoFocus disabled={busy} onClick={onCancel}>
            취소
          </Button>
          <Button variant="primary" disabled={busy || warning === undefined} onClick={props.onConfirm}>
            {warning ? "그래도 제출" : "제출"}
          </Button>
        </div>
      </div>
    </div>
  );
}
