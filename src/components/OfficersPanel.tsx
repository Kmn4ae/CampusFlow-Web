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
import Alert from "./ui/Alert";
import Badge from "./ui/Badge";
import Button from "./ui/Button";
import Card, { CARD } from "./ui/Card";
import { confirmDialog } from "./ui/ConfirmDialog";
import FormField from "./ui/FormField";
import { Table, Td, Th } from "./ui/Table";
import Textarea from "./ui/Textarea";

/** `shown`: false while another settings tab lies over it. It is read again when it comes back. */
export default function OfficersPanel({ ctx, shown = true }: { ctx: OrgContextValue; shown?: boolean }) {
  if (!ctx.year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;
  // A year has a panel of its own: no list, half-written reason, error or late answer reaches the next one
  return <YearOfficers key={ctx.year.id} ctx={ctx} year={ctx.year} shown={shown} />;
}

const nameOf = (o: Officer) => o.fullName ?? "이름 미등록";
const brief = (reason: string) => {
  const chars = [...reason];
  return chars.length > 100 ? `${chars.slice(0, 100).join("")}…` : reason;
};

function YearOfficers({ ctx, year, shown }: { ctx: OrgContextValue; year: FiscalYear; shown: boolean }) {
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

  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !wasShown.current) reload();
    wasShown.current = shown;
  }, [shown, reload]);

  // Read again under what is on the screen: emptying it would take away the invite link that is shown only once.
  // Officers and removals are set together, so the invites never see a seat emptied without the removal that emptied it.
  useEffect(() => {
    let stale = false;
    void Promise.allSettled([listYearOfficers(year.id, roles), listMembershipRemovals(year.id)]).then(([o, r]) => {
      if (stale) return;
      setError(o.status === "rejected");
      if (o.status === "rejected") return;
      setOfficers(o.value);
      setRemovals(r.status === "fulfilled" ? r.value : { error: "해임 요청을 불러오지 못했습니다." });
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
    <Alert tone="danger" role="alert">
      임원 목록을 불러오지 못했습니다. <Button size="sm" className="ml-2" onClick={reload}>다시 시도</Button>
    </Alert>
  );
  if (!officers) return loadError || <p className="text-sm text-ink-muted">불러오는 중…</p>;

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

  async function submit(o: Officer, reason: string) {
    const { id } = o.membership;
    if (canResign(o, userId)) {
      const ok = await confirmDialog({
        title: `${o.role.name} 자리에서 사직할까요?`,
        message: `${year.year}년도 ${o.role.name} 권한이 즉시 회수되며 되돌릴 수 없습니다.\n\n사유: ${brief(reason)}`,
        confirmLabel: "사직하기",
        tone: "danger",
      });
      if (ok) void run(() => resignMembership(id, reason), `${o.role.name} 자리에서 사직했습니다.`);
    } else {
      const ok = await confirmDialog({
        title: `${nameOf(o)}님의 해임을 요청할까요?`,
        message: `${o.role.name} 자리의 해임은 다른 임원 1명이 승인하면 확정됩니다.\n\n사유: ${brief(reason)}`,
        confirmLabel: "해임 요청하기",
        tone: "danger",
      });
      if (ok) void run(() => requestMembershipRemoval(id, reason), "해임을 요청했습니다. 다른 임원의 승인을 기다립니다.");
    }
  }

  async function approve(r: MembershipRemoval) {
    const ok = await confirmDialog({
      title: `${who(r.target_user_id)}님의 해임을 승인할까요?`,
      message: `승인하면 ${seatOf(r)} 권한이 즉시 회수되며 되돌릴 수 없습니다.`,
      confirmLabel: "해임 승인",
      tone: "danger",
    });
    if (ok) void run(() => approveMembershipRemoval(r.id), "해임을 승인했습니다.");
  }

  async function withdraw(r: MembershipRemoval) {
    const ok = await confirmDialog({
      title: "해임 요청을 철회할까요?",
      message: `${who(r.target_user_id)}님의 ${seatOf(r)} 자리 해임 요청입니다.`,
      confirmLabel: "요청 철회",
    });
    if (ok) void run(() => cancelMembershipRemoval(r.id), "해임 요청을 철회했습니다.");
  }

  return (
    <div className="space-y-6">
      {loadError}
      <section aria-label="임원" className="space-y-3">
        <h3 className="text-base font-semibold text-ink">임원</h3>
        {warnError && <Alert tone="danger" role="alert">지연 경고를 불러오지 못했습니다.</Alert>}
        {mine && frozen && (
          <Alert tone="warning">마감 요청 중에는 사직하거나 해임을 요청·승인할 수 없습니다. 해임 요청 철회는 할 수 있습니다.</Alert>
        )}
        {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
        <Table>
          <thead>
            <tr>
              <Th>역할</Th>
              <Th>이름</Th>
              <Th className="max-sm:hidden">임명 경로</Th>
              <Th numeric>지연 경고</Th>
              {mine && <Th>사직·해임</Th>}
            </tr>
          </thead>
          <tbody>
            {active.map((o) => (
              <tr key={o.membership.id}>
                <Td className="whitespace-nowrap">{o.role.name}</Td>
                <Td className="whitespace-nowrap">{nameOf(o)}</Td>
                <Td className="whitespace-nowrap max-sm:hidden">{o.membership.appointed_via === "operator" ? "운영자" : "초대 수락"}</Td>
                <Td numeric>{warnings ? (warnings.get(o.membership.id) ?? 0) : "-"}</Td>
                {mine && (
                  <Td>
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      {openRemoval(rows, o.membership.id) && <Badge tone="warning">해임 요청 진행 중</Badge>}
                      {mayResign(o) && (
                        <Button size="sm" aria-label={`${o.role.name} 사직`} disabled={busy} onClick={() => setFormId(o.membership.id)}>
                          사직
                        </Button>
                      )}
                      {mayRequest(o) && (
                        <Button size="sm" aria-label={`${nameOf(o)} ${o.role.name} 해임 요청`} disabled={busy} onClick={() => setFormId(o.membership.id)}>
                          해임 요청
                        </Button>
                      )}
                    </div>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
        {mine && changeable && officerCount(officers) < MIN_OFFICERS_FOR_REMOVAL && (
          <p className="text-sm text-ink-muted">해임은 임원이 {MIN_OFFICERS_FOR_REMOVAL}명 이상일 때만 요청할 수 있습니다.</p>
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
            onSubmit={(reason) => void submit(target, reason)}
            onClose={() => setFormId(null)}
          />
        )}
      </section>
      {removals && "error" in removals && (
        <Alert tone="danger" role="alert" action={<Button size="sm" onClick={reload}>다시 시도</Button>}>
          {removals.error}
        </Alert>
      )}
      {open.length > 0 && (
        <section aria-label="진행 중인 해임 요청" className="space-y-3 text-sm">
          <h3 className="text-base font-semibold text-ink">진행 중인 해임 요청</h3>
          <ul className="space-y-2">
            {open.map((r) => {
              const block = approvalBlock(r, officers);
              return (
                <li key={r.id}>
                  <Card className="space-y-2">
                    <p className="font-medium">
                      {who(r.target_user_id)} · {seatOf(r)}
                    </p>
                    <p className="whitespace-pre-wrap break-words">{r.reason}</p>
                    <p className="text-ink-muted">
                      {who(r.requested_by)} · {kstText(r.requested_at)} 요청
                    </p>
                    {changeable && block && <p className="text-warning">{block}</p>}
                    <div className="flex flex-wrap gap-2">
                      {changeable && canApproveRemoval(r, userId, officers) && (
                        <Button variant="danger" size="sm" disabled={busy} onClick={() => void approve(r)}>해임 승인</Button>
                      )}
                      {canWithdrawRemoval(r, userId, officers) && (
                        <Button size="sm" disabled={busy} onClick={() => void withdraw(r)}>요청 철회</Button>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <OfficerInvites ctx={ctx} officers={officers} removed={known && removedUsers(known.removals)} frozen={frozen} tick={tick} reload={reload} />
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-ink">회수 이력</h3>
        <Table aria-label="회수 이력">
          <thead>
            <tr>
              <Th>역할</Th>
              <Th>이름</Th>
              <Th numeric>회수일</Th>
              <Th>사유</Th>
            </tr>
          </thead>
          <tbody>
            {revoked.map((o) => (
              <tr key={o.membership.id}>
                <Td className="whitespace-nowrap">{o.role.name}</Td>
                <Td className="whitespace-nowrap">{nameOf(o)}</Td>
                <Td numeric>{o.membership.revoked_at && kstDate(o.membership.revoked_at)}</Td>
                <Td className="min-w-40 whitespace-pre-wrap break-words">{o.membership.revoked_reason}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
      {ended.length > 0 && (
        <section aria-label="해임 요청 이력" className="space-y-3 text-sm">
          <h3 className="text-base font-semibold text-ink">해임 요청 이력</h3>
          <ul className="space-y-2">
            {ended.map((r) => {
              const approved = r.status === "approved";
              const [by, at] = approved ? [r.approved_by, r.approved_at] : [r.cancelled_by, r.cancelled_at];
              return (
                <li key={r.id}>
                  <Card className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={approved ? "danger" : "neutral"}>{approved ? "해임" : "취소"}</Badge>
                      <span className="font-medium">
                        {who(r.target_user_id)} · {seatOf(r)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{r.reason}</p>
                    <p className="text-ink-muted">
                      {who(r.requested_by)} · <span className="whitespace-nowrap">{kstText(r.requested_at)}</span> 요청 · {who(by)} ·{" "}
                      <span className="whitespace-nowrap">{at && kstText(at)}</span> {approved ? "승인" : "취소"}
                    </p>
                  </Card>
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
      className={`space-y-3 p-4 text-sm ${CARD}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && isValidReason(reason)) onSubmit(reason.trim());
      }}
    >
      <p className="font-semibold text-ink">{title}</p>
      <p className="text-warning">{note}</p>
      <FormField label="사유" required>
        <Textarea autoFocus required={false} aria-required="true" value={reason} onChange={(e) => setReason(e.target.value)} />
      </FormField>
      <p className={length > MAX_OFFICER_REASON ? "text-danger" : "text-ink-muted"}>
        {length}/{MAX_OFFICER_REASON}자
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={busy || !isValidReason(reason)}>{busy ? "처리 중…" : action}</Button>
        <Button disabled={busy} onClick={onClose}>닫기</Button>
      </div>
    </form>
  );
}
