import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams } from "react-router";
import {
  cancelTransaction,
  clearDuplicate,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  listPaymentLinks,
  loadFeeData,
  loadTransactionDetail,
  myInbox,
  rejectTransaction,
  requestVoid,
  signTransaction,
  studentsByIds,
  submitTransaction,
} from "../lib/db/ledger";
import {
  ACTION_LABELS,
  KIND_LABELS,
  SIGNOFF_LABELS,
  STATUS_LABELS,
  auditChanges,
  correctionChanges,
  counterpartyLabel,
  describeLinkAudit,
  formatWon,
  isBlankReason,
  lacksEvidence,
  noEvidenceQuestion,
} from "../lib/ledgerFormat";
import { auditable, waitOf } from "../lib/approval";
import { seatTitles } from "../lib/closing";
import { clearDbCache } from "../lib/db/cache";
import { listEventLinks, participantsByIds } from "../lib/db/events";
import { getRefundLink, listLinkHistory, listTransactionEvidences } from "../lib/db/refunds";
import { kstDate, kstText } from "../lib/bank";
import { REFUNDS_UNREAD, openRefundWarning } from "../lib/fees";
import { ENTRY_TYPE_LABELS, REFUND_REASON_LABELS } from "../lib/refund";
import { notify } from "../components/Toast";
import EvidenceView from "../components/EvidenceView";
import SignBoxes from "../components/SignBoxes";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import Button, { buttonClass } from "../components/ui/Button";
import Card from "../components/ui/Card";
import Facts, { PAIRS, type Fact } from "../components/ui/Facts";
import { confirmDialog } from "../components/ui/ConfirmDialog";
import FormField from "../components/ui/FormField";
import PageHeader from "../components/ui/PageHeader";
import { Table, Td, Th } from "../components/ui/Table";
import Textarea from "../components/ui/Textarea";
import { STATUS_TONES } from "../components/statusTones";
import { useYearOfficers } from "../hooks/useYearOfficers";
import type {
  AuditLogEntry,
  Category,
  EventParticipant,
  EventPayment,
  LedgerEvent,
  Student,
  StudentPayment,
  StudentRefund,
  Transaction,
  TransactionAction,
  TransactionDetail,
  TransactionEvidence,
} from "../types/ledger";

/** A row's student links with the linked students (both only for whoever can read the roster). */
async function loadLinks(id: number): Promise<{ links: StudentPayment[]; students: Map<number, Student> }> {
  const links = await listPaymentLinks(id);
  const students = await studentsByIds(links.map((l) => l.student_id));
  return { links, students: new Map(students.map((s) => [s.id, s])) };
}

/** A row's participant links with who they are (a student by 학번·이름, others by name), roster readers only. */
async function loadEventLinks(id: number): Promise<{ links: EventPayment[]; labels: Map<number, string> }> {
  const links = await listEventLinks(id);
  const participants = await participantsByIds(links.map((l) => l.participant_id));
  const students = await studentsByIds(participants.flatMap((p: EventParticipant) => (p.student_id == null ? [] : [p.student_id])));
  const byId = new Map(students.map((s) => [s.id, s]));
  const labels = new Map(
    participants.map((p) => [p.id, p.student_id == null ? (p.name ?? "") : (byId.get(p.student_id) ? `${byId.get(p.student_id)!.student_no} ${byId.get(p.student_id)!.name}` : `학생 #${p.student_id}`)]),
  );
  return { links, labels };
}
import type { OrgContextValue } from "../types/org";

/** A row's refund link, extra documents and their history, with the refunded student; roster readers only. Throws when any read fails. */
async function loadRefund(id: number): Promise<{
  refund: StudentRefund | null;
  evidences: TransactionEvidence[];
  history: AuditLogEntry[];
  student: Student | null;
}> {
  const [refund, evidences, history] = await Promise.all([getRefundLink(id), listTransactionEvidences(id), listLinkHistory(id)]);
  const student = refund ? ((await studentsByIds([refund.student_id]))[0] ?? null) : null;
  return { refund, evidences, history, student };
}

const day = kstDate; // timestamptz comes back in UTC: cut after converting to Korean time

export default function TransactionDetailPage({ ctx }: { ctx: OrgContextValue }) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const { id } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<TransactionDetail | null | undefined>(undefined); // undefined = loading, null = missing
  const [categories, setCategories] = useState<Category[]>([]);
  const [events, setEvents] = useState<LedgerEvent[]>([]);
  const [links, setLinks] = useState<Awaited<ReturnType<typeof loadLinks>> | null>(null);
  const [eventLinks, setEventLinks] = useState<Awaited<ReturnType<typeof loadEventLinks>> | null>(null);
  const [refundInfo, setRefundInfo] = useState<Awaited<ReturnType<typeof loadRefund>> | null>(null);
  const [refundError, setRefundError] = useState(false);
  const roster = ctx.canReadRoster;
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (orgId == null) return;
    let stale = false;
    setError(null);
    Promise.all([
      loadTransactionDetail(Number(id)),
      listCategories(orgId),
      yearId == null ? [] : listEvents(yearId),
      roster ? loadLinks(Number(id)) : null, // RLS gives others no links at all: "none" would be false, so nothing is shown
      roster ? loadEventLinks(Number(id)) : null,
      // A failed refund read only blanks its own section: the rest of the page still works
      roster ? loadRefund(Number(id)).then((r) => ({ r }), () => ({ r: null })) : { r: null },
    ]).then(
      ([d, cats, evs, ls, els, ref]) => {
        if (stale) return;
        setRefundInfo(ref.r);
        setRefundError(roster && ref.r == null);
        setDetail(d);
        setCategories(cats);
        setEvents(evs);
        setLinks(ls);
        setEventLinks(els);
      },
      () => !stale && setError("거래를 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [id, orgId, yearId, tick, roster]);

  // How long a submitted row has waited, and until when. Who holds the seats matters only once it is overdue, or signed (did they
  // stand in for another?)
  const overdueDays = ctx.organization?.overdue_days ?? 0;
  const wait = detail ? waitOf(detail.tx, overdueDays) : null;
  const officers = useYearOfficers(ctx, wait?.late === true || detail?.signoffs.some((s) => s.step !== "audit") === true);

  // A refund under review: the same student's other refunds, which the paid amount does not show. Apart from the row, which does not wait for it
  const reviewed =
    detail?.tx.action === "record" && (detail.tx.status === "confirming" || detail.tx.status === "approving") ? refundInfo?.refund?.student_id : undefined;
  const [otherRefunds, setOtherRefunds] = useState<string | null>(null);
  useEffect(() => {
    setOtherRefunds(null);
    if (orgId == null || reviewed == null) return;
    let stale = false;
    loadFeeData(orgId)
      .then((d) => openRefundWarning(d, reviewed, Number(id)), () => REFUNDS_UNREAD)
      .then((warning) => !stale && setOtherRefunds(warning));
    return () => {
      stale = true;
    };
  }, [orgId, id, reviewed]);

  // A correction's original, to say what was changed. Nothing is said when it cannot be read
  const originalId = detail?.tx.action === "record" ? detail.tx.replaces_id : null;
  const [original, setOriginal] = useState<Transaction | null>(null);
  useEffect(() => {
    setOriginal(null);
    if (originalId == null) return;
    let stale = false;
    loadTransactionDetail(originalId).then((d) => !stale && setOriginal(d?.tx ?? null), () => undefined);
    return () => {
      stale = true;
    };
  }, [originalId]);

  // What still waits for me once I have signed or rejected this row; null = I have not
  const [left, setLeft] = useState<Transaction[] | null>(null);
  const nextLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (left && document.activeElement === document.body) nextLink.current?.focus(); // the pressed button is off or gone: the keyboard goes on from here
  }, [left, detail]); // either can come last: the button goes with the row that is read again

  // Another token with every row, organization and year, and once the screen is left: what was read for one is never asked on the next
  const here = useRef({});
  useLayoutEffect(() => {
    here.current = {};
    return () => {
      here.current = {};
    };
  }, [id, orgId, yearId]);

  // The page's id changed: drop the previous row so its buttons cannot act on the new one.
  useEffect(() => {
    setDetail(undefined);
    setReason("");
    setActionError(null);
    setLeft(null);
  }, [id]);

  if (error) return <Alert tone="danger" role="alert">{error}</Alert>;
  if (detail === undefined) return <p className="text-sm text-ink-muted">불러오는 중…</p>;
  if (detail === null) return <Alert tone="danger" role="alert">거래를 찾을 수 없습니다.</Alert>;

  const { tx, signoffs, history, revisions, names } = detail;
  // The record is opened by id, so it may belong to another organization or year than the one selected above
  if (tx.org_id !== orgId || tx.fiscal_year_id !== ctx.year?.id) {
    return (
      <div className="space-y-2">
        <Alert tone="danger" role="alert">선택한 조직·연도의 거래가 아닙니다.</Alert>
        <Link className="focus-ring rounded text-sm text-brand-strong underline" to="/ledger">장부 목록으로 돌아가기</Link>
      </div>
    );
  }
  const actions = ctx.readOnlyReason ? [] : detail.actions;
  const isRefund = tx.action === "record" && categories.some((c) => c.id === tx.category_id && c.student_refund);
  const bare = lacksEvidence(tx, categories) && !refundInfo?.evidences.length;
  const row = `${tx.occurred_on} · ${formatWon(tx.amount)}\n${tx.summary}`; // which row a question is about
  // What the last signature does
  const titles = seatTitles(ctx.roles);
  const effect = tx.action === "void" ? "원본 거래가 장부에서 제외됩니다" : tx.replaces_id != null ? "원본 대신 장부에 반영됩니다" : "장부에 반영됩니다";
  const catNames = new Map(categories.map((c) => [c.id, c.name]));
  const eventNames = new Map(events.map((e) => [e.id, e.name]));
  const who = (uid: string | null) => (uid == null ? "운영자" : (names.get(uid) ?? "이름 미등록"));

  async function run(action: TransactionAction) {
    if (action === "edit" || action === "revise") {
      navigate(action === "edit" ? `/ledger/${tx.id}/edit` : `/ledger/new?replaces=${tx.id}`);
      return;
    }
    const [at, from] = [here.current, document.activeElement as HTMLElement | null];
    setBusy(true); // no second click while it is worked out what to ask
    const question = await questionFor(action);
    if (here.current !== at) return setBusy(false);
    if (question) {
      flushSync(() => setBusy(false)); // the dialog gives the keyboard back to the button: it must be on again
      from?.focus();
      if (!(await confirmDialog(question))) return;
    }
    setBusy(true);
    setActionError(null);
    try {
      if (action === "submit") await submitTransaction(tx.id);
      else if (action === "cancel") await cancelTransaction(tx.id);
      else if (action === "reject") await rejectTransaction(tx, reason);
      else if (action === "void") await requestVoid(tx.id, reason);
      else await signTransaction(tx);
      notify(`${ACTION_LABELS[action]}했습니다.`); // 제출·작성 취소·반려·취소 요청·확인·승인·감사 확인
      setReason("");
      setTick((t) => t + 1);
      if (action === "confirm" || action === "approve" || action === "reject" || action === "audit") {
        // Unreadable: the way back to the list is still offered. This row can wait for me again (one person in two seats): its button is right here
        void myInbox(tx.fiscal_year_id).catch(() => []).then((rows) => here.current === at && setLeft(rows.filter((t) => t.id !== tx.id)));
      }
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
    }
    setBusy(false);
  }

  /** What the user has to say yes to first; null = nothing. */
  async function questionFor(action: TransactionAction): Promise<Parameters<typeof confirmDialog>[0] | null> {
    if (action === "cancel") {
      return { title: "거래 작성을 취소할까요?", message: `${row}\n\n취소하면 되돌릴 수 없습니다.`, confirmLabel: "작성 취소", cancelLabel: "닫기", tone: "danger" };
    }
    if (action === "void") {
      return { title: "이 거래의 취소를 요청할까요?", message: `${row}\n사유: ${reason.trim()}\n\n승인되면 원본 거래가 장부에서 제외됩니다.`, confirmLabel: "취소 요청", cancelLabel: "닫기", tone: "danger" };
    }
    if (action === "audit") {
      return {
        title: "이 거래를 감사 확인할까요?",
        message: `${row}\n\n기한 초과 거래를 감사 확인하며, 첫 확인 시 ${titles.approve}에게 지연 경고가 기록됩니다. ${titles.confirm}·${titles.proxy} 두 사람이 모두 확인하면 ${effect}.`,
        confirmLabel: "감사 확인",
        tone: "danger",
      };
    }
    if (action === "submit" && bare) return noEvidenceQuestion(tx);
    if (action === "submit" && isRefund) {
      const student = refundInfo?.refund?.student_id;
      clearDbCache(); // read now, past the 3 second cache: another officer may have written one since the page was opened
      const warning = student != null ? await loadFeeData(tx.org_id).then((d) => openRefundWarning(d, student, tx.id), () => REFUNDS_UNREAD) : refundError ? REFUNDS_UNREAD : null;
      if (warning) return { title: "이 환불을 제출할까요?", message: `${row}\n\n${warning}`, confirmLabel: "그래도 제출", tone: "danger" };
    }
    return null;
  }

  async function clear() {
    const ok = await confirmDialog({
      title: "중복 의심을 해제할까요?",
      message: `${row}\n\n장부에 이미 있는 증빙과 같은 증빙입니다. 중복이 아닌 것을 확인했을 때만 해제해 주세요. 해제하면 최종 승인할 수 있고, 해제한 사람은 변경 이력에 남습니다.`,
      confirmLabel: "중복 의심 해제",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setActionError(null);
    try {
      await clearDuplicate(tx);
      notify("중복 의심을 해제했습니다.");
      setTick((t) => t + 1);
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
    }
    setBusy(false);
  }

  const needsReason = actions.includes("reject") || actions.includes("void");
  const canClear =
    detail.isAuthor && !ctx.readOnlyReason && ["draft", "confirming", "approving", "rejected"].includes(tx.status);
  const state = (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge tone={STATUS_TONES[tx.status]}>{STATUS_LABELS[tx.status]}</Badge>
      {wait && (
        <span className="text-ink-muted">
          {wait.elapsed} · {wait.deadline ? <>기한 {overdueDays}일 <span className="whitespace-nowrap">({kstText(wait.deadline)}까지)</span></> : `기한 ${overdueDays}일은 승인 대기부터 셉니다`}
        </span>
      )}
      {wait?.late && <Badge tone="danger">기한 지남</Badge>}
    </span>
  );
  const rows: Fact[] = [
    ["상태", state, true],
    ["발생일", tx.occurred_on],
    ["항목", tx.category_id == null ? "" : (catNames.get(tx.category_id) ?? "")],
    ["행사", tx.event_id == null ? "" : (eventNames.get(tx.event_id) ?? "")],
    [counterpartyLabel(tx.kind), tx.counterparty],
    [tx.action === "void" ? "취소 사유" : "메모", tx.memo, true], // the reason of a request is kept in its memo
  ];
  if (tx.prior_year_correction) {
    rows.push(["기록일", day(tx.created_at), !tx.decided_at]);
    if (tx.decided_at) rows.push(["승인일", day(tx.decided_at)]);
  }

  // Moving on to another row (no change to this one) is kept apart from what is done to this row
  const movesOn = (a: TransactionAction) => a === "revise";
  const stateActions = actions.filter((a) => !movesOn(a));
  // A rejected row has to be corrected before it is submitted again
  const primary = tx.status === "rejected" && actions.includes("edit") ? "edit" : stateActions.find((a) => a === "submit" || a === "confirm" || a === "approve" || a === "audit");
  const copyable = !ctx.readOnlyReason && tx.kind !== "carryover" && tx.action === "record";
  const actionButton = (a: TransactionAction) => (
    <Button
      key={a}
      variant={a === "reject" || a === "void" ? "danger" : a === primary ? "primary" : "secondary"}
      disabled={busy || ((a === "reject" || a === "void") && isBlankReason(reason))}
      onClick={() => void run(a)}
    >
      {ACTION_LABELS[a]}
    </Button>
  );
  const changes = original && tx.replaces_id != null ? correctionChanges(original, tx, catNames, eventNames) : null;
  const heading = "text-base font-semibold text-ink";
  const amountColor = tx.kind === "expense" ? "text-expense" : tx.kind === "income" ? "text-income" : "text-ink";
  const link = "focus-ring rounded text-sm text-brand-strong underline";

  return (
    <div className="max-w-4xl space-y-6 break-words break-keep">
      <PageHeader back={{ to: "/ledger", label: "장부" }} title="거래 상세" />
      {tx.action === "void" && !["approved", "cancelled"].includes(tx.status) && (
        <Alert tone="warning">이 요청이 승인되면 원본 거래가 장부에서 제외됩니다.</Alert>
      )}
      <Card padded={false} className="overflow-hidden">
        {/* The head of the voucher: which one, for what, how much, and the boxes of those who sign it */}
        <div className="lg:flex lg:items-start lg:justify-between lg:gap-6 lg:p-5">
          <div className="min-w-0 max-lg:p-4">
            <dl className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <dt className="sr-only">거래 번호</dt>
              <dd className="font-medium text-ink-muted">전표 <span>{`#${tx.id}`}</span></dd>
              <dt className="sr-only">종류</dt>
              <dd className="flex flex-wrap gap-x-2 gap-y-1">
                <Badge>{KIND_LABELS[tx.kind]}</Badge>
                {tx.action === "void" ? <Badge tone="danger">취소 요청</Badge> : tx.replaces_id != null && <Badge tone="brand">수정본</Badge>}
                {tx.prior_year_correction && <Badge tone="warning">전년도 정정</Badge>}
              </dd>
            </dl>
            <h3 className="mt-2 text-lg font-semibold text-ink">{tx.summary}</h3>
            <p className={`mt-3 text-3xl font-semibold tabular-nums tracking-tight ${amountColor}`}>
              <span className="sr-only">금액</span> <span className="total-rule">{formatWon(tx.amount)}</span>
            </p>
          </div>
          <SignBoxes detail={detail} roles={ctx.roles} officers={officers} who={who} className="border-line max-lg:border-t lg:w-96 lg:shrink-0 lg:overflow-hidden lg:rounded-md lg:border" />
        </div>
        <Facts rows={rows} className={`border-t border-line ${PAIRS}`} />
        {/* The signatures, one box each, as on a paper voucher. Only the ones that were given: a step can be skipped or stood in for */}
        <section className="grid grid-cols-[6rem_1fr] gap-px border-t border-surface-muted bg-surface-muted text-sm">
          <h3 className="bg-surface px-3 py-2 text-ink-muted">서명 이력</h3>
          {signoffs.length === 0 ? (
            <p className="bg-card px-3 py-2 text-ink-muted">아직 서명이 없습니다.</p>
          ) : (
            <ol className="flex flex-wrap bg-card">
              {signoffs.map((s) => (
                <li key={s.id} className="border-r border-surface-muted px-3 py-2 max-sm:w-1/2 max-sm:even:border-r-0 max-sm:nth-[n+3]:border-t sm:min-w-32">
                  <span className="block text-xs text-ink-muted">{SIGNOFF_LABELS[s.step]}</span>
                  <span className="block font-medium text-ink">{who(s.user_id)}</span>
                  <span className="block text-xs tabular-nums text-ink-muted">{day(s.created_at)}</span>
                  {s.reason && <span className="block max-w-64 text-xs text-ink">{s.reason}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
        <div className="space-y-3 border-t border-surface-muted p-3 empty:hidden">
          {wait?.late && officers && auditable(tx, officers) && (
            <Alert tone="warning">승인 기한을 넘겨 감사 확인 대상입니다. {titles.confirm}·{titles.proxy} 두 사람이 모두 감사 확인하면 {effect}.</Alert>
          )}
          {tx.rejected_reason && <Alert tone="danger">반려 사유: {tx.rejected_reason}</Alert>}
          {tx.evidence_total != null && tx.evidence_total !== tx.amount && (
            <p role="status" className="text-sm text-warning">
              영수증 합계 {formatWon(tx.evidence_total)}과 거래 금액 {formatWon(tx.amount)}이 다릅니다.
            </p>
          )}
        </div>
      </Card>
      {changes && (
        <Card as="section" aria-label="원본과 달라진 점" className="space-y-2">
          <h3 className={heading}>원본과 달라진 점</h3>
          {changes.length === 0 ? (
            <p className="text-sm text-ink-muted">날짜·금액·항목·행사·적요·{counterpartyLabel(tx.kind)}·메모는 원본과 같습니다.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {changes.map((c) => (
                <li key={c.field}>
                  {c.label}: {c.before || "없음"} → {c.after || "없음"}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {tx.duplicate_suspect && (
        <Alert tone="danger" role="alert">
          <div className="space-y-1">
            <p className="font-medium">중복 의심: 장부에 같은 증빙이 이미 있습니다.</p>
            <p>작성자가 중복 의심을 해제해야 최종 승인할 수 있습니다.</p>
            {canClear && <Button size="sm" disabled={busy} onClick={() => void clear()}>중복 의심 해제</Button>}
          </div>
        </Alert>
      )}
      {tx.evidence_path && (
        <Card as="section" className="space-y-2">
          <h3 className={heading}>증빙</h3>
          <EvidenceView path={tx.evidence_path} />
        </Card>
      )}
      {bare && <Alert tone="warning"><b className="font-medium">증빙 없음</b> · 이 지출에는 영수증 등 증빙이 붙어 있지 않습니다.</Alert>}
      {refundError && <Alert tone="danger" role="alert">환불 정보를 불러오지 못했습니다.</Alert>}
      {refundInfo && tx.action === "record" && (refundInfo.refund || refundInfo.evidences.length > 0) && (
        <RefundSection info={refundInfo} amount={tx.amount} warning={otherRefunds} />
      )}
      {/* A void row (취소 요청) never has links: "없습니다" there would read as if the original had none */}
      {links && tx.action === "record" && (links.links.length > 0 || categories.some((c) => c.id === tx.category_id && c.student_fee)) && (
        <Card as="section" className="space-y-2 text-sm">
          <h3 className={heading}>연결된 학생</h3>
          {links.links.length === 0 ? (
            <p className="text-ink-muted">연결된 학생이 없습니다.</p>
          ) : (
            <ul className="divide-y divide-surface-muted">
              {links.links.map((l) => {
                const s = links.students.get(l.student_id);
                return (
                  <li key={l.id} className="flex justify-between gap-3 py-1.5">
                    <span>{s ? `${s.student_no} ${s.name}` : `학생 #${l.student_id}`}</span>
                    <span className="whitespace-nowrap tabular-nums">{formatWon(l.amount)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {links.links.length > 0 && (
            <p className="text-xs tabular-nums text-ink-muted">
              합계 {formatWon(links.links.reduce((a, l) => a + l.amount, 0))} · 미연결{" "}
              {formatWon(tx.amount - links.links.reduce((a, l) => a + l.amount, 0))}
            </p>
          )}
        </Card>
      )}
      {eventLinks && tx.action === "record" && (eventLinks.links.length > 0 || categories.some((c) => c.id === tx.category_id && c.event_fee)) && (
        <Card as="section" className="space-y-2 text-sm">
          <h3 className={heading}>연결된 참가자</h3>
          {eventLinks.links.length === 0 ? (
            <p className="text-ink-muted">연결된 참가자가 없습니다.</p>
          ) : (
            <ul className="divide-y divide-surface-muted">
              {eventLinks.links.map((l) => (
                <li key={l.id} className="flex justify-between gap-3 py-1.5">
                  <span>{eventLinks.labels.get(l.participant_id) || `참가자 #${l.participant_id}`}</span>
                  <span className="whitespace-nowrap tabular-nums">{formatWon(l.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {eventLinks.links.length > 0 && (
            <p className="text-xs tabular-nums text-ink-muted">
              합계 {formatWon(eventLinks.links.reduce((a, l) => a + l.amount, 0))} · 미연결{" "}
              {formatWon(tx.amount - eventLinks.links.reduce((a, l) => a + l.amount, 0))}
            </p>
          )}
        </Card>
      )}
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      {left && (
        <Link ref={nextLink} to={left.length > 0 ? `/ledger/${left[0].id}` : "/inbox"} className={buttonClass(left.length > 0 ? "primary" : "secondary")}>
          {left.length > 0 ? `다음 승인 건 보기 (${left.length}건 남음)` : "승인 요청 목록으로"}
        </Link>
      )}
      {(stateActions.length > 0 || needsReason) && (
        <Card as="section" aria-label="이 거래 처리" className="space-y-3">
          <h3 className={heading}>이 거래 처리</h3>
          {needsReason && (
            <FormField label="사유" help={actions.includes("reject") ? "반려할 때만 필요합니다. 사유를 적어야 반려할 수 있습니다." : "사유를 적어야 취소를 요청할 수 있습니다."}>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          )}
          {actions.includes("approve") && <p className="text-sm text-ink-muted">승인하면 {effect}.</p>}
          {actions.includes("confirm") && <p className="text-sm text-ink-muted">확인하면 승인자에게 넘어갑니다. 따로 승인할 사람이 없으면 바로 {effect}.</p>}
          <div className="flex flex-wrap gap-2">{stateActions.map(actionButton)}</div>
        </Card>
      )}
      {(copyable || actions.some(movesOn) || tx.replaces_id != null || revisions.length > 0) && (
        <section aria-label="이어서 하는 작업" className="space-y-2">
          <h3 className={heading}>이어서 하는 작업</h3>
          <div className="flex flex-wrap items-center gap-2">
            {actions.filter(movesOn).map(actionButton)}
            {copyable && <Button onClick={() => navigate(`/ledger/new?like=${tx.id}`)}>같은 항목·행사로 하나 더</Button>}
          </div>
          {(tx.replaces_id != null || revisions.length > 0) && (
            <p className="flex flex-wrap gap-3">
              {tx.replaces_id != null && <Link className={link} to={`/ledger/${tx.replaces_id}`}>원본 보기</Link>}
              {revisions.map((r) => (
                <Link key={r.id} className={link} to={`/ledger/${r.id}`}>
                  {r.action === "void" ? "취소 요청" : "수정본"} #{r.id} ({STATUS_LABELS[r.status]})
                </Link>
              ))}
            </p>
          )}
        </section>
      )}
      <section className="space-y-2">
        <h3 className={heading}>변경 이력</h3>
        <Table className="max-sm:[&_td]:px-2 max-sm:[&_th]:px-2" aria-label="변경 이력">
          <thead>
            <tr><Th>일시 · 사람</Th><Th className="w-full">내용</Th></tr>
          </thead>
          <tbody>
            {refundInfo?.history.map((h) => (
              <tr key={`l${h.id}`}>
                <Td className="tabular-nums max-sm:min-w-26 sm:whitespace-nowrap">
                  {kstText(h.created_at)} <span className="text-ink-muted sm:ml-3">{who(h.actor)}</span>
                </Td>
                <Td>{describeLinkAudit(h)}</Td>
              </tr>
            ))}
            {history.map((h) => (
              <tr key={h.id}>
                <Td className="tabular-nums max-sm:min-w-26 sm:whitespace-nowrap">
                  {kstText(h.created_at)} <span className="text-ink-muted sm:ml-3">{who(h.actor)}</span>
                </Td>
                <Td>
                  <ul className="space-y-0.5 break-words tabular-nums">
                    {auditChanges(h, catNames, eventNames).map((c) => (
                      <li key={c.field}>
                        {c.label}: {c.before || "없음"} → {c.after || "없음"}
                      </li>
                    ))}
                  </ul>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </div>
  );
}

/** The refund: who, why, the calculation against the amount actually paid, the student's other refunds, and the extra documents. */
function RefundSection({ info, amount, warning }: { info: Awaited<ReturnType<typeof loadRefund>>; amount: number; warning: string | null }) {
  const { refund, evidences, student } = info;
  const snap = refund?.applied_rule_snapshot ?? {};
  const adjustment = typeof snap.reason === "string" ? snap.reason : "";
  return (
    <Card as="section" aria-label="학생 환불" className="space-y-2 text-sm">
      {refund && (
        <>
          <h3 className="text-base font-semibold text-ink">학생 환불</h3>
          <Facts
            className="grid-cols-[7.5rem_1fr] overflow-hidden rounded-md border border-line sm:grid-cols-[7.5rem_1fr_7.5rem_1fr]"
            rows={[
              ["환불받는 학생", student ? `${student.student_no} ${student.name} (${ENTRY_TYPE_LABELS[student.entry_type]})` : `학생 #${refund.student_id}`, true],
              ["사유", REFUND_REASON_LABELS[refund.reason]],
              ["등록한 학기 수", String(refund.consumed_semesters)],
              ["환불율", `${Math.round(Number(refund.applied_rate) * 1000) / 10}%`],
              ["뺀 개인 물품", refund.deducted_items.length === 0 ? "없음" : refund.deducted_items.map((i) => `${i.name} ${i.qty}개(${formatWon(i.unit_cost)})`).join(", ")],
              ["계산 금액", formatWon(refund.calculated_amount)],
              ["실제 지급", formatWon(amount)],
              ...(amount !== refund.calculated_amount ? [["조정 사유", adjustment || "(없음)", true] satisfies Fact] : []),
            ]}
          />
          {warning && <Alert tone="warning" role="status">{warning}</Alert>}
        </>
      )}
      {evidences.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-semibold text-ink">추가 증빙 ({evidences.length})</h3>
          <ul className="space-y-2">
            {evidences.map((e) => (
              <li key={e.id} className="space-y-1">
                <p className="font-medium">{e.label || "(이름 없음)"}</p>
                <EvidenceView path={e.path} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
