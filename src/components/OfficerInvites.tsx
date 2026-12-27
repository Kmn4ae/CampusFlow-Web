import { useEffect, useState, type ReactNode } from "react";
import { kstText } from "../lib/bank";
import { seatHolders, seatTitles } from "../lib/closing";
import { prepareNextFiscalYear } from "../lib/db/closing";
import { cancelOfficerInvite, createOfficerInvite, getYearInviteManager, listOfficerInvites, type InviteList } from "../lib/db/officers";
import { listYearOfficers } from "../lib/db/org";
import { invitableRoles, inviteManager, inviteState, inviteUrl, nextInviteYearId, type InviteState } from "../lib/officers";
import type { CreatedInvite, OfficerInvite } from "../types/officers";
import type { Officer, OrgContextValue, OrgRole } from "../types/org";
import { notify } from "./Toast";
import Alert from "./ui/Alert";
import Badge, { type BadgeTone } from "./ui/Badge";
import Button from "./ui/Button";
import Card, { CARD } from "./ui/Card";
import { confirmDialog } from "./ui/ConfirmDialog";
import FormField from "./ui/FormField";
import Input from "./ui/Input";
import Select from "./ui/Select";

const BADGES: Record<InviteState, [string, BadgeTone]> = {
  waiting: ["대기 중", "brand"],
  void: ["무효", "warning"],
  expired: ["만료", "neutral"],
  accepted: ["수락", "success"],
  cancelled: ["취소", "neutral"],
};

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
/** A time that is never broken over two lines. */
const at = (iso: string | null) => <span className="whitespace-nowrap">{iso && kstText(iso)}</span>;

/** Officer invites of the selected year, and of the year after it (handed over from here). Who may make, cancel and accept is
 * decided by the database; this only offers the buttons. Mounted anew for every year. */
export default function OfficerInvites({
  ctx, officers, removed, frozen, tick, reload,
}: {
  ctx: OrgContextValue;
  officers: Officer[];
  removed: ReadonlySet<string> | null; // who was removed from the year; null = could not be read
  frozen: boolean;
  tick: number; // the panel's refresh: officers, removals and invites are read again together
  reload(): void;
}) {
  const year = ctx.year!;
  const orgId = ctx.organization!.id;
  const [list, setList] = useState<{ data: InviteList } | { error: string } | null>(null);
  const [prior, setPrior] = useState<{ officers: Officer[] } | { error: string } | null>(null);
  const [next, setNext] = useState<{ manager: string | null } | { error: string } | null>(null);

  // The year before decides who manages a pending year, or an open one with both seats empty
  const needPrior = year.status === "pending" || (year.status === "open" && !seatHolders(officers).approve);
  const priorId = needPrior
    ? ctx.years.find((y) => y.org_id === year.org_id && y.year === year.year - 1 && y.status !== "pending")?.id
    : undefined;

  useEffect(() => {
    let live = true;
    listOfficerInvites(orgId).then(
      (data) => live && setList({ data }),
      (e) => live && setList({ error: message(e, "초대 목록을 불러오지 못했습니다.") }),
    );
    return () => {
      live = false;
    };
  }, [orgId, tick]);

  useEffect(() => {
    if (priorId == null) return;
    let live = true;
    listYearOfficers(priorId, ctx.roles).then(
      (rows) => live && setPrior({ officers: rows }),
      (e) => live && setPrior({ error: message(e, "임원 목록을 불러오지 못했습니다.") }),
    );
    return () => {
      live = false;
    };
  }, [priorId, ctx.roles, tick]);

  const data = list && "data" in list ? list.data : null;
  const invites = data?.invites ?? [];
  // Only from the latest year: prepare_next_fiscal_year and the invites of an unreadable year both mean the year after that one
  const isLatest = !ctx.years.some((y) => y.year > year.year && y.status !== "pending");
  const showNext = (year.status === "open" || year.status === "closed") && ctx.myRoles.length > 0 && isLatest;
  const nextId = nextInviteYearId(invites, ctx.years, year);
  const nextInvites = invites.filter((i) => i.fiscal_year_id === nextId);

  // Whoever was removed from the next year does not manage it, and that cannot be read from this year: the database says who does
  const askedYearId = showNext ? nextId : null;
  useEffect(() => {
    if (askedYearId == null) return;
    let live = true;
    getYearInviteManager(askedYearId).then(
      (manager) => live && setNext({ manager }),
      (e) => live && setNext({ error: message(e, "초대 권한을 확인하지 못했습니다.") }),
    );
    return () => {
      live = false;
    };
  }, [askedYearId, tick]);

  // undefined = not known yet: never call a link void or a manager a stranger before the year before is read, and who was
  // removed from this one (that only matters when the year before stands in)
  const priorOfficers = priorId == null ? [] : prior && "officers" in prior ? prior.officers : undefined;
  const manager =
    priorOfficers && (priorId == null || removed) ? inviteManager(year.status, officers, priorOfficers, removed ?? new Set()) : undefined;
  const priorError =
    priorId == null ? null : prior && "error" in prior ? prior.error : removed ? null : "해임 기록을 읽지 못해 초대 권한을 확인할 수 없습니다.";
  const held = new Set(officers.filter((o) => o.membership.status === "active").map((o) => o.role.id));
  const listError = list && "error" in list ? list.error : null;
  const titles = seatTitles(ctx.roles);
  const shared = { userId: ctx.userId, roles: ctx.roles, names: data?.names, reload };

  return (
    <>
      {(year.status === "open" || year.status === "pending") && (
        <InviteSection
          {...shared}
          title={`${year.year}년도 임원 초대`}
          invites={invites.filter((i) => i.fiscal_year_id === year.id)}
          manager={manager}
          error={listError ?? priorError}
          managedBy={`${titles.approve}(공석이면 ${titles.proxy})`}
          blocked={frozen ? "마감 요청 중에는 이 연도의 임원을 초대할 수 없습니다." : null}
          options={invitableRoles(ctx.roles, held, invites.filter((i) => i.fiscal_year_id === year.id))}
          create={(roleId, email) => createOfficerInvite(year.id, roleId, email)}
        />
      )}
      {showNext && (
        <InviteSection
          {...shared}
          title={`다음 연도(${year.year + 1}년도) 임원 초대`}
          invites={nextInvites}
          // No id: no next year yet, and this year's 학회장 prepares it. Or one whose invites the caller sees none of: a 학회장 who was
          // removed from it still gets the form then, and the database refuses what they send.
          manager={nextId == null ? (seatHolders(officers).approve?.membership.user_id ?? null) : next && "manager" in next ? next.manager : undefined}
          error={listError ?? (next && "error" in next ? next.error : null)}
          managedBy={`${titles.approve}(공석이거나 다음 연도에서 해임됐으면 ${titles.proxy})`}
          blocked={null}
          // the next year's officers cannot be read from here, so held roles stay on offer and are only marked
          options={invitableRoles(ctx.roles, new Set(), nextInvites).map((r) =>
            nextInvites.some((i) => i.role_id === r.id && i.status === "accepted") ? { ...r, name: `${r.name} (수락한 사람 있음)` } : r,
          )}
          create={async (roleId, email) => createOfficerInvite(nextId ?? (await prepareNextFiscalYear(orgId)), roleId, email)}
          formNote="다음 연도가 아직 없으면 ‘인계 대기’ 상태로 함께 준비합니다."
          note={
            year.status === "closed" &&
            `다음 연도가 이미 열려 있으면 초대는 그 연도의 ${titles.approve}만 할 수 있습니다. 그 연도에 임원이 없으면 운영자에게 등록을 요청해 주세요.`
          }
        />
      )}
    </>
  );
}

function InviteSection({
  title, invites, manager, managedBy, userId, roles, names, options, blocked, error, create, reload, formNote, note,
}: {
  title: string;
  invites: OfficerInvite[];
  manager: string | null | undefined; // undefined = still loading
  managedBy: string; // the rule behind it, for everyone else
  userId: string;
  roles: OrgRole[];
  names: Map<string, string> | undefined; // undefined = the list is not read yet
  options: OrgRole[];
  blocked: string | null;
  error: string | null;
  create(roleId: number, email: string): Promise<CreatedInvite>;
  reload(): void;
  formNote?: string;
  note?: ReactNode;
}) {
  const [roleId, setRoleId] = useState<number | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // The token lives here and nowhere else: it cannot be read again
  const [created, setCreated] = useState<(CreatedInvite & { roleName: string; url: string }) | null>(null);
  const picked = options.find((r) => r.id === roleId); // a role that is no longer on offer is not silently sent
  const isManager = manager === userId;
  const roleName = (id: number) => roles.find((r) => r.id === id)?.name ?? "알 수 없는 역할";
  const who = (id: string | null) => (id && names?.get(id)) || "알 수 없음";

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (e) {
      setActionError(message(e, "요청을 처리하지 못했습니다."));
    } finally {
      setBusy(false);
      reload();
    }
  }

  function submit() {
    const address = email.trim();
    if (busy || !picked || !address) return;
    void run(async () => {
      const r = await create(picked.id, address);
      setCreated({ ...r, roleName: roleName(picked.id), url: inviteUrl(window.location.origin, r.token) });
      setRoleId(null);
      setEmail("");
    });
  }

  async function cancel(i: OfficerInvite) {
    const ok = await confirmDialog({
      title: "초대를 취소할까요?",
      message: `${roleName(i.role_id)} · ${i.target_email}\n\n보낸 링크는 더 이상 쓸 수 없습니다.`,
      confirmLabel: "초대 취소",
      cancelLabel: "닫기",
      tone: "danger",
    });
    if (!ok) return;
    void run(async () => {
      await cancelOfficerInvite(i.id);
      setCreated((c) => (c?.id === i.id ? null : c));
      notify("초대를 취소했습니다.");
    });
  }

  async function copy(url: string) {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(url);
      notify("링크를 복사했습니다.");
    } catch {
      setActionError("링크를 복사하지 못했습니다. 주소를 직접 선택해 복사해 주세요.");
    }
  }

  const ready = names !== undefined && manager !== undefined;

  return (
    <section aria-label={title} className="space-y-3 text-sm">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {note && <p className="text-ink-muted">{note}</p>}
      {created && (
        <Alert tone="success">
          <div className="space-y-2">
            <p>
              {created.roleName} · {created.target_email} · {kstText(created.expires_at)}까지
            </p>
            <p>지금만 볼 수 있습니다. 복사해서 받는 사람에게 직접 전달하세요.</p>
            <p className="break-all font-mono text-xs">{created.url}</p>
            <Button size="sm" onClick={() => void copy(created.url)}>링크 복사</Button>
          </div>
        </Alert>
      )}
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      {error && (
        <Alert tone="danger" role="alert" action={<Button size="sm" onClick={reload}>다시 시도</Button>}>
          {error}
        </Alert>
      )}
      {!ready ? (
        !error && <p className="text-ink-muted">불러오는 중…</p>
      ) : (
        <>
          {blocked ? (
            <p className="text-warning">{blocked}</p>
          ) : !isManager ? (
            <p className="text-ink-muted">초대는 {managedBy}만 만들 수 있습니다.</p>
          ) : options.length === 0 ? (
            <p className="text-ink-muted">초대할 수 있는 빈 역할이 없습니다.</p>
          ) : (
            <form
              className={`space-y-3 p-4 ${CARD}`}
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <p className="text-ink-muted">
                받는 사람은 이 이메일의 Google 계정이나 이미 만든 CampusFlow 계정으로 로그인해 수락합니다. 링크는 24시간 동안 한 번만 쓸 수 있습니다.
              </p>
              {formNote && <p className="text-ink-muted">{formNote}</p>}
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
                <FormField label="역할" required>
                  <Select required={false} aria-required="true" value={picked?.id ?? ""} onChange={(e) => setRoleId(Number(e.target.value))}>
                    <option value="" disabled>역할 선택</option>
                    {options.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="이메일" required>
                  <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </FormField>
                <Button type="submit" variant="primary" disabled={busy || !picked || !email.trim()}>
                  {busy ? "처리 중…" : "초대 링크 만들기"}
                </Button>
              </div>
            </form>
          )}
          {invites.length === 0 ? (
            <p className="text-ink-muted">보낸 초대가 없습니다.</p>
          ) : (
            <ul className="space-y-2">
              {invites.map((i) => {
                const state = inviteState(i, manager);
                const live = state === "waiting" || state === "void";
                return (
                  <li key={i.id}>
                    <Card className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={BADGES[state][1]}>{BADGES[state][0]}</Badge>
                        <span className="font-medium">{roleName(i.role_id)}</span>
                        <span className="break-all">{i.target_email}</span>
                      </div>
                      <p className="text-ink-muted">
                        {who(i.created_by)} · {at(i.created_at)} 보냄
                        {live && <> · {at(i.expires_at)}까지</>}
                        {state === "expired" && <> · {at(i.expires_at)} 만료</>}
                        {state === "accepted" && <> · {who(i.accepted_by)} · {at(i.accepted_at)} 수락</>}
                        {state === "cancelled" && <> · {who(i.cancelled_by)} · {at(i.cancelled_at)} 취소</>}
                      </p>
                      {state === "void" && <p className="text-warning">초대를 보낸 사람의 권한이 바뀌어 쓸 수 없습니다. 취소한 뒤 다시 보내 주세요.</p>}
                      {live && (isManager || i.created_by === userId) && (
                        <Button size="sm" disabled={busy} onClick={() => void cancel(i)}>
                          초대 취소
                        </Button>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
