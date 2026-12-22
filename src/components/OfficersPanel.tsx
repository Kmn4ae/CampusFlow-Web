import { useCallback, useEffect, useRef, useState } from "react";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { kstDate, kstText } from "../lib/bank";
import { clearDbCache } from "../lib/db/cache";
import { loadWarningCounts } from "../lib/db/ledger";
import {
  approveMembershipRemoval, cancelMembershipRemoval, listMembershipRemovals, requestMembershipRemoval, resignMembership, type RemovalList,
} from "../lib/db/officers";
import { listYearOfficers } from "../lib/db/org";
import {
  approvalBlock, canApproveRemoval, canChangeOfficers, canRequestRemoval, canResign, canWithdrawRemoval, isValidReason, MAX_OFFICER_REASON,
  MIN_OFFICERS_FOR_REMOVAL, officerCount, openRemoval, reasonLength, removedUsers,
} from "../lib/officers";
import type { MembershipRemoval } from "../types/officers";
import type { FiscalYear, Officer, OrgContextValue } from "../types/org";
import OfficerInvites from "./OfficerInvites";
import { notify } from "./Toast";

const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const small = "rounded border border-slate-300 px-2 py-1 text-xs text-red-700 hover:bg-slate-50 disabled:opacity-50";

export default function OfficersPanel({ ctx }: { ctx: OrgContextValue }) {
  if (!ctx.year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  // A year has a panel of its own: no list, half-written reason, error or late answer reaches the next one
  return <YearOfficers key={ctx.year.id} ctx={ctx} year={ctx.year} />;
}

const nameOf = (o: Officer) => o.fullName ?? "이름 미등록";
const brief = (reason: string) => {
  const chars = [...reason];
  return chars.length > 100 ? `${chars.slice(0, 100).join("")}…` : reason;
};

function YearOfficers({ ctx, year }: { ctx: OrgContextValue; year: FiscalYear }) {
  const { roles, userId } = ctx;
  const [tick, setTick] = useState(0);
  const [officers, setOfficers] = useState<Officer[] | null>(null);
  const [error, setError] = useState(false);
  const [removals, setRemovals] = useState<RemovalList | { error: string } | null>(null);
  const [warnings, setWarnings] = useState<Map<number, number> | null>(null);
  const [warnError, setWarnError] = useState(false);
  const [formId, setFormId] = useState<number | null>(null); // the membership the reason is being written for
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const frozen = useFrozenYear(ctx, tick) !== null;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // write() forgets the cache only on success; after a refusal the state may have changed under us too
  const reload = useCallback(() => {
    clearDbCache();
    setTick((n) => n + 1);
  }, []);

  // Read again under what is on the screen: emptying it would take away the invite link that is shown only once.
  // Officers and removals are set together, so the invites never see a seat emptied without the removal that emptied it.
  useEffect(() => {
    let stale = false;
    void Promise.allSettled([listYearOfficers(year.id, roles), listMembershipRemovals(year.id)]).then(([o, r]) => {
      if (stale) return;
      setRemovals(r.status === "fulfilled" ? r.value : { error: "해임 요청을 불러오지 못했습니다." });
      setError(o.status === "rejected");
      if (o.status === "rejected") return;
      setOfficers(o.value);
      loadWarningCounts(o.value.filter((x) => x.membership.status === "active").map((x) => x.membership.id)).then(
        (counts) => {
          if (stale) return;
          setWarnings(counts);
          setWarnError(false);
        },
        () => !stale && setWarnError(true),
      );
    });
    return () => {
      stale = true;
    };
  }, [year.id, roles, tick]);

  const loadError = error && (
    <p role="alert" className="text-sm text-red-600">
      임원 목록을 불러오지 못했습니다.{" "}
      <button type="button" className="underline" onClick={reload}>다시 시도</button>
    </p>
  );
  if (!officers) return loadError || <p className="text-slate-500">불러오는 중…</p>;

  const active = officers.filter((o) => o.membership.status === "active");
  const revoked = officers.filter((o) => o.membership.status === "revoked");
  const known = removals && "removals" in removals ? removals : null;
  const rows = known?.removals ?? [];
  const open = rows.filter((r) => r.status === "requested");
  const ended = rows.filter((r) => r.status !== "requested");
  const who = (id: string | null) => (id && known?.names.get(id)) || "알 수 없음";
  const seatOf = (r: MembershipRemoval) => officers.find((o) => o.membership.id === r.target_membership_id)?.role.name ?? "알 수 없는 역할";

  const mine = active.some((o) => o.membership.user_id === userId);
  const changeable = canChangeOfficers(year.status, frozen);
  const mayResign = (o: Officer) => changeable && canResign(o, userId);
  const mayRequest = (o: Officer) => changeable && known !== null && canRequestRemoval(o, userId, officers, known.removals);
  // A seat that can no longer be acted on (given up or asked about meanwhile) takes its form with it
  const target = active.find((o) => o.membership.id === formId && (mayResign(o) || mayRequest(o)));

  async function run(action: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await action();
      if (mounted.current) {
        setFormId(null);
        notify(done);
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "요청을 처리하지 못했습니다.");
    } finally {
      setBusy(false);
      // The caller's own roles too: they gave up a seat, or the refusal means that somebody else took it away
      ctx.reload();
      reload();
    }
  }

  function submit(o: Officer, reason: string) {
    const { id } = o.membership;
    if (canResign(o, userId)) {
      const ask = `${year.year}년도 ${o.role.name} 자리에서 사직합니다. 이 역할의 권한이 즉시 회수되며 되돌릴 수 없습니다.\n\n사유: ${brief(reason)}\n\n사직할까요?`;
      if (window.confirm(ask)) void run(() => resignMembership(id, reason), `${o.role.name} 자리에서 사직했습니다.`);
    } else {
      const ask = `${nameOf(o)}님의 ${o.role.name} 자리 해임을 요청합니다. 다른 임원 1명이 승인하면 확정됩니다.\n\n사유: ${brief(reason)}\n\n요청할까요?`;
      if (window.confirm(ask)) void run(() => requestMembershipRemoval(id, reason), "해임을 요청했습니다. 다른 임원의 승인을 기다립니다.");
    }
  }

  function approve(r: MembershipRemoval) {
    const ask = `${who(r.target_user_id)}님을 ${seatOf(r)} 자리에서 해임합니다. 승인하면 권한이 즉시 회수되며 되돌릴 수 없습니다. 승인할까요?`;
    if (window.confirm(ask)) void run(() => approveMembershipRemoval(r.id), "해임을 승인했습니다.");
  }

  function withdraw(r: MembershipRemoval) {
    if (!window.confirm(`${who(r.target_user_id)}님의 ${seatOf(r)} 자리 해임 요청을 철회할까요?`)) return;
    void run(() => cancelMembershipRemoval(r.id), "해임 요청을 철회했습니다.");
  }

  return (
    <div className="space-y-6">
      {loadError}
      <section aria-label="임원" className="space-y-3">
        <h3 className="font-medium text-slate-900">임원</h3>
        {warnError && <p role="alert" className="text-sm text-red-600">지연 경고를 불러오지 못했습니다.</p>}
        {mine && frozen && (
          <p className="text-sm text-amber-800">마감 요청 중에는 사직하거나 해임을 요청·승인할 수 없습니다. 해임 요청 철회는 할 수 있습니다.</p>
        )}
        {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
        <table className="w-full text-left text-sm">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">역할</th>
              <th className="py-1">이름</th>
              <th className="py-1">임명 경로</th>
              <th className="py-1">지연 경고</th>
              {mine && <th className="py-1">사직·해임</th>}
            </tr>
          </thead>
          <tbody>
            {active.map((o) => (
              <tr key={o.membership.id} className="border-t border-slate-100">
                <td className="py-1">{o.role.name}</td>
                <td className="py-1">{nameOf(o)}</td>
                <td className="py-1">{o.membership.appointed_via === "operator" ? "운영자" : "초대 수락"}</td>
                <td className="py-1">{warnings ? (warnings.get(o.membership.id) ?? 0) : "-"}</td>
                {mine && (
                  <td className="space-x-2 py-1">
                    {openRemoval(rows, o.membership.id) && <span className="text-xs text-amber-800">해임 요청 진행 중</span>}
                    {mayResign(o) && (
                      <button type="button" className={small} aria-label={`${o.role.name} 사직`} disabled={busy} onClick={() => setFormId(o.membership.id)}>
                        사직
                      </button>
                    )}
                    {mayRequest(o) && (
                      <button type="button" className={small} aria-label={`${nameOf(o)} ${o.role.name} 해임 요청`} disabled={busy} onClick={() => setFormId(o.membership.id)}>
                        해임 요청
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {mine && changeable && officerCount(officers) < MIN_OFFICERS_FOR_REMOVAL && (
          <p className="text-sm text-slate-600">해임은 임원이 {MIN_OFFICERS_FOR_REMOVAL}명 이상일 때만 요청할 수 있습니다.</p>
        )}
        {target && (
          <ReasonForm
            key={target.membership.id}
            title={canResign(target, userId) ? `${target.role.name} 사직` : `${nameOf(target)}님 ${target.role.name} 해임 요청`}
            note={
              canResign(target, userId)
                ? "사유는 지워지지 않고 이후 연도 임원도 읽습니다. 사직하면 해당 역할 권한이 즉시 회수됩니다."
                : "해임 사유는 지워지지 않고 이후 연도 임원도 읽습니다. 다른 임원 1명이 승인해야 확정됩니다."
            }
            action={canResign(target, userId) ? "사직하기" : "해임 요청하기"}
            busy={busy}
            onSubmit={(reason) => submit(target, reason)}
            onClose={() => setFormId(null)}
          />
        )}
      </section>
      {removals && "error" in removals && (
        <p role="alert" className="text-sm text-red-600">
          {removals.error}{" "}
          <button type="button" className="underline" onClick={reload}>다시 시도</button>
        </p>
      )}
      {open.length > 0 && (
        <section aria-label="진행 중인 해임 요청" className="space-y-2 text-sm">
          <h3 className="font-medium text-slate-900">진행 중인 해임 요청</h3>
          <ul className="space-y-2">
            {open.map((r) => {
              const block = approvalBlock(r, officers);
              return (
                <li key={r.id} className="space-y-1 rounded border border-slate-200 p-3">
                  <p className="font-medium">
                    {who(r.target_user_id)} · {seatOf(r)}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{r.reason}</p>
                  <p className="text-slate-600">
                    {who(r.requested_by)} · {kstText(r.requested_at)} 요청
                  </p>
                  {changeable && block && <p className="text-amber-800">{block}</p>}
                  <div className="flex gap-2">
                    {changeable && canApproveRemoval(r, userId, officers) && (
                      <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => approve(r)}>해임 승인</button>
                    )}
                    {canWithdrawRemoval(r, userId, officers) && (
                      <button type="button" className={btn} disabled={busy} onClick={() => withdraw(r)}>요청 철회</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <OfficerInvites ctx={ctx} officers={officers} removed={known && removedUsers(known.removals)} frozen={frozen} tick={tick} reload={reload} />
      <section>
        <h3 className="mb-2 font-medium text-slate-900">회수 이력</h3>
        <table className="w-full text-left text-sm" aria-label="회수 이력">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">역할</th>
              <th className="py-1">이름</th>
              <th className="py-1">회수일</th>
              <th className="py-1">사유</th>
            </tr>
          </thead>
          <tbody>
            {revoked.map((o) => (
              <tr key={o.membership.id} className="border-t border-slate-100">
                <td className="py-1">{o.role.name}</td>
                <td className="py-1">{nameOf(o)}</td>
                <td className="py-1">{o.membership.revoked_at && kstDate(o.membership.revoked_at)}</td>
                <td className="whitespace-pre-wrap break-words py-1">{o.membership.revoked_reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {ended.length > 0 && (
        <section aria-label="해임 요청 이력" className="space-y-2 text-sm">
          <h3 className="font-medium text-slate-900">해임 요청 이력</h3>
          <ul className="space-y-2">
            {ended.map((r) => {
              const approved = r.status === "approved";
              const [by, at] = approved ? [r.approved_by, r.approved_at] : [r.cancelled_by, r.cancelled_at];
              return (
                <li key={r.id} className="space-y-1 rounded border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-xs ${approved ? "bg-red-100 text-red-800" : "bg-slate-200 text-slate-700"}`}>
                      {approved ? "해임" : "취소"}
                    </span>
                    <span className="font-medium">
                      {who(r.target_user_id)} · {seatOf(r)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words">{r.reason}</p>
                  <p className="text-slate-600">
                    {who(r.requested_by)} · {kstText(r.requested_at)} 요청 · {who(by)} · {at ? kstText(at) : ""} {approved ? "승인" : "취소"}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function ReasonForm({
  title, note, action, busy, onSubmit, onClose,
}: {
  title: string;
  note: string;
  action: string;
  busy: boolean;
  onSubmit(reason: string): void;
  onClose(): void;
}) {
  const [reason, setReason] = useState("");
  const length = reasonLength(reason);
  return (
    <form
      aria-label={title}
      className="space-y-2 rounded border border-slate-200 p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && isValidReason(reason)) onSubmit(reason.trim());
      }}
    >
      <p className="font-medium text-slate-900">{title}</p>
      <p className="text-amber-800">{note}</p>
      <label className="block">
        사유
        <textarea autoFocus rows={3} className="mt-1 w-full rounded border border-slate-300 px-2 py-1" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <p className={length > MAX_OFFICER_REASON ? "text-red-700" : "text-slate-600"}>
        {length}/{MAX_OFFICER_REASON}자
      </p>
      <div className="flex gap-2">
        <button type="submit" className={`${btn} text-red-700`} disabled={busy || !isValidReason(reason)}>{busy ? "처리 중…" : action}</button>
        <button type="button" className={btn} disabled={busy} onClick={onClose}>닫기</button>
      </div>
    </form>
  );
}
