import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  cancelTransaction,
  clearDuplicate,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  listPaymentLinks,
  loadTransactionDetail,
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
  counterpartyLabel,
  describeLinkAudit,
  formatWon,
  isBlankReason,
} from "../lib/ledgerFormat";
import { listEventLinks, participantsByIds } from "../lib/db/events";
import { getRefundLink, listLinkHistory, listTransactionEvidences } from "../lib/db/refunds";
import { kstDate, kstText } from "../lib/bank";
import { ENTRY_TYPE_LABELS, REFUND_REASON_LABELS } from "../lib/refund";
import { notify } from "../components/Toast";
import EvidenceView from "../components/EvidenceView";
import type {
  AuditLogEntry,
  Category,
  EventParticipant,
  EventPayment,
  LedgerEvent,
  Student,
  StudentPayment,
  StudentRefund,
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

  // The page's id changed: drop the previous row so its buttons cannot act on the new one.
  useEffect(() => {
    setDetail(undefined);
    setReason("");
    setActionError(null);
  }, [id]);

  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (detail === undefined) return <p className="text-slate-500">불러오는 중…</p>;
  if (detail === null) return <p role="alert" className="text-red-600">거래를 찾을 수 없습니다.</p>;

  const { tx, signoffs, history, revisions, names } = detail;
  // The record is opened by id, so it may belong to another organization or year than the one selected above
  if (tx.org_id !== orgId || tx.fiscal_year_id !== ctx.year?.id) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-red-600">선택한 조직·연도의 거래가 아닙니다.</p>
        <Link className="text-sm text-blue-600 underline" to="/ledger">장부 목록으로 돌아가기</Link>
      </div>
    );
  }
  const actions = ctx.readOnlyReason ? [] : detail.actions;
  const catNames = new Map(categories.map((c) => [c.id, c.name]));
  const eventNames = new Map(events.map((e) => [e.id, e.name]));
  const who = (uid: string | null) => (uid == null ? "운영자" : (names.get(uid) ?? "이름 미등록"));

  async function run(action: TransactionAction) {
    if (action === "edit" || action === "revise") {
      navigate(action === "edit" ? `/ledger/${tx.id}/edit` : `/ledger/new?replaces=${tx.id}`);
      return;
    }
    if (action === "cancel" && !window.confirm("이 거래 작성을 취소할까요?")) return;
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
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
    }
    setBusy(false);
  }

  async function clear() {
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
  const rows: [string, string][] = [
    ["종류", KIND_LABELS[tx.kind]],
    ["항목", tx.category_id == null ? "" : (catNames.get(tx.category_id) ?? "")],
    ["행사", tx.event_id == null ? "" : (eventNames.get(tx.event_id) ?? "")],
    ["발생일", tx.occurred_on],
    ["금액", formatWon(tx.amount)],
    ["적요", tx.summary],
    [counterpartyLabel(tx.kind), tx.counterparty],
    ["메모", tx.memo],
    ["작성자", who(tx.author_id)],
    ["상태", STATUS_LABELS[tx.status]],
  ];
  if (tx.prior_year_correction) {
    rows.push(["기록일", day(tx.created_at)]);
    if (tx.decided_at) rows.push(["승인일", day(tx.decided_at)]);
  }

  return (
    <div className="space-y-5">
      <Link to="/ledger" className="inline-block text-sm text-slate-600 underline">← 장부</Link>
      <h2 className="text-xl font-semibold text-slate-900">
        거래 상세
        {tx.action === "void" && <span className="ml-2 text-sm text-slate-500">(취소 요청)</span>}
        {tx.prior_year_correction && (
          <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800">전년도 정정</span>
        )}
      </h2>
      <dl className="grid max-w-lg grid-cols-[6rem_1fr] gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {tx.rejected_reason && <p className="text-sm text-red-600">반려 사유: {tx.rejected_reason}</p>}
      {tx.duplicate_suspect && (
        <div role="alert" className="max-w-lg space-y-1 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">중복 의심: 장부에 같은 증빙이 이미 있습니다.</p>
          <p>작성자가 중복 의심을 해제해야 최종 승인할 수 있습니다.</p>
          {canClear && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={false} disabled={busy} onChange={() => void clear()} />
              중복이 아님을 확인합니다
            </label>
          )}
        </div>
      )}
      {tx.evidence_path && (
        <section className="space-y-1">
          <h3 className="font-medium text-slate-900">증빙</h3>
          <EvidenceView path={tx.evidence_path} />
        </section>
      )}
      {refundError && <p role="alert" className="text-sm text-red-600">환불 정보를 불러오지 못했습니다.</p>}
      {refundInfo && tx.action === "record" && (refundInfo.refund || refundInfo.evidences.length > 0) && (
        <RefundSection info={refundInfo} amount={tx.amount} />
      )}
      {tx.evidence_total != null && tx.evidence_total !== tx.amount && (
        <p role="status" className="text-sm text-amber-700">
          영수증 합계 {formatWon(tx.evidence_total)}과 거래 금액 {formatWon(tx.amount)}이 다릅니다.
        </p>
      )}
      {/* A void row (취소 요청) never has links: "없습니다" there would read as if the original had none */}
      {links && tx.action === "record" && (links.links.length > 0 || categories.some((c) => c.id === tx.category_id && c.student_fee)) && (
        <section className="max-w-lg space-y-1 text-sm">
          <h3 className="font-medium text-slate-900">연결된 학생</h3>
          {links.links.length === 0 ? (
            <p className="text-slate-500">연결된 학생이 없습니다.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded border border-slate-200">
              {links.links.map((l) => {
                const s = links.students.get(l.student_id);
                return (
                  <li key={l.id} className="flex justify-between px-2 py-1">
                    <span>{s ? `${s.student_no} ${s.name}` : `학생 #${l.student_id}`}</span>
                    <span>{formatWon(l.amount)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {links.links.length > 0 && (
            <p className="text-xs text-slate-600">
              합계 {formatWon(links.links.reduce((a, l) => a + l.amount, 0))} · 미연결{" "}
              {formatWon(tx.amount - links.links.reduce((a, l) => a + l.amount, 0))}
            </p>
          )}
        </section>
      )}
      {eventLinks && tx.action === "record" && (eventLinks.links.length > 0 || categories.some((c) => c.id === tx.category_id && c.event_fee)) && (
        <section className="max-w-lg space-y-1 text-sm">
          <h3 className="font-medium text-slate-900">연결된 참가자</h3>
          {eventLinks.links.length === 0 ? (
            <p className="text-slate-500">연결된 참가자가 없습니다.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded border border-slate-200">
              {eventLinks.links.map((l) => (
                <li key={l.id} className="flex justify-between px-2 py-1">
                  <span>{eventLinks.labels.get(l.participant_id) || `참가자 #${l.participant_id}`}</span>
                  <span>{formatWon(l.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {eventLinks.links.length > 0 && (
            <p className="text-xs text-slate-600">
              합계 {formatWon(eventLinks.links.reduce((a, l) => a + l.amount, 0))} · 미연결{" "}
              {formatWon(tx.amount - eventLinks.links.reduce((a, l) => a + l.amount, 0))}
            </p>
          )}
        </section>
      )}
      {(tx.replaces_id != null || revisions.length > 0) && (
        <p className="space-x-3 text-sm">
          {tx.replaces_id != null && (
            <Link className="text-blue-600 underline" to={`/ledger/${tx.replaces_id}`}>원본 보기</Link>
          )}
          {revisions.map((r) => (
            <Link key={r.id} className="text-blue-600 underline" to={`/ledger/${r.id}`}>
              수정본 #{r.id} ({STATUS_LABELS[r.status]})
            </Link>
          ))}
        </p>
      )}
      {needsReason && (
        <label className="block max-w-lg text-sm">
          사유
          <textarea className="w-full rounded border border-slate-300 px-2 py-1" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      <div className="flex flex-wrap gap-2">
        {!ctx.readOnlyReason && tx.kind !== "carryover" && tx.action === "record" && (
          <button
            type="button"
            onClick={() => navigate(`/ledger/new?like=${tx.id}`)}
            className="rounded border border-slate-300 px-3 py-1.5 text-sm"
          >
            같은 항목·행사로 하나 더
          </button>
        )}
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            disabled={busy || ((a === "reject" || a === "void") && isBlankReason(reason))}
            onClick={() => void run(a)}
            className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {ACTION_LABELS[a]}
          </button>
        ))}
      </div>
      <section>
        <h3 className="mb-1 font-medium text-slate-900">서명 이력</h3>
        <ul className="space-y-1 text-sm">
          {signoffs.map((s) => (
            <li key={s.id}>
              {day(s.created_at)} {SIGNOFF_LABELS[s.step]} · {who(s.user_id)}
              {s.reason && ` · ${s.reason}`}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 font-medium text-slate-900">변경 이력</h3>
        <ul className="space-y-2 text-sm">
          {refundInfo?.history.map((h) => (
            <li key={`l${h.id}`}>
              {kstText(h.created_at)} · {who(h.actor)} · {describeLinkAudit(h)}
            </li>
          ))}
          {history.map((h) => (
            <li key={h.id}>
              {kstText(h.created_at)} · {who(h.actor)}
              <ul className="ml-4 list-disc">
                {auditChanges(h, catNames, eventNames).map((c) => (
                  <li key={c.field}>
                    {c.label}: {c.before || "없음"} → {c.after || "없음"}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** The refund: who, why, the calculation against the amount actually paid, and the extra documents. */
function RefundSection({ info, amount }: { info: Awaited<ReturnType<typeof loadRefund>>; amount: number }) {
  const { refund, evidences, student } = info;
  const snap = refund?.applied_rule_snapshot ?? {};
  const adjustment = typeof snap.reason === "string" ? snap.reason : "";
  return (
    <section aria-label="학생 환불" className="max-w-lg space-y-2 text-sm">
      {refund && (
        <>
          <h3 className="font-medium text-slate-900">학생 환불</h3>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
            <dt className="text-slate-500">환불받는 학생</dt>
            <dd>{student ? `${student.student_no} ${student.name} (${ENTRY_TYPE_LABELS[student.entry_type]})` : `학생 #${refund.student_id}`}</dd>
            <dt className="text-slate-500">사유</dt>
            <dd>{REFUND_REASON_LABELS[refund.reason]}</dd>
            <dt className="text-slate-500">등록한 학기 수</dt>
            <dd>{refund.consumed_semesters}</dd>
            <dt className="text-slate-500">환불율</dt>
            <dd>{Math.round(Number(refund.applied_rate) * 1000) / 10}%</dd>
            <dt className="text-slate-500">뺀 개인 물품</dt>
            <dd>{refund.deducted_items.length === 0 ? "없음" : refund.deducted_items.map((i) => `${i.name} ${i.qty}개(${formatWon(i.unit_cost)})`).join(", ")}</dd>
            <dt className="text-slate-500">계산 금액</dt>
            <dd>{formatWon(refund.calculated_amount)}</dd>
            <dt className="text-slate-500">실제 지급</dt>
            <dd>{formatWon(amount)}</dd>
            {amount !== refund.calculated_amount && (
              <>
                <dt className="text-slate-500">조정 사유</dt>
                <dd>{adjustment || "(없음)"}</dd>
              </>
            )}
          </dl>
        </>
      )}
      {evidences.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-medium text-slate-900">추가 증빙 ({evidences.length})</h3>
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
    </section>
  );
}
