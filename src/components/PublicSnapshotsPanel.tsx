import { useCallback, useEffect, useRef, useState } from "react";
import { kstText } from "../lib/bank";
import { seatTitles } from "../lib/closing";
import { listSnapshots, publishSnapshot, revokeSnapshot, type SnapshotList } from "../lib/db/publicSettlement";
import { canPublishRole, defaultTitle, expiryError, expiryIso, shareUrl, snapshotStatus, titleError, todayKst } from "../lib/publicSettlement";
import type { OrgContextValue } from "../types/org";
import type { SettlementPeriod } from "../types/settlement";
import type { SnapshotMeta, SnapshotStatus } from "../types/publicSettlement";
import { notify } from "./Toast";
import Alert from "./ui/Alert";
import Badge, { type BadgeTone } from "./ui/Badge";
import Button, { buttonClass } from "./ui/Button";
import Card, { CARD } from "./ui/Card";
import { confirmDialog } from "./ui/ConfirmDialog";
import EmptyState from "./ui/EmptyState";
import FormField from "./ui/FormField";
import Input from "./ui/Input";

const BADGES: Record<SnapshotStatus, [string, BadgeTone]> = {
  active: ["공개 중", "success"],
  expired: ["만료", "neutral"],
  revoked: ["폐기", "danger"],
};

type Loaded = { yearId: number; list: SnapshotList } | { yearId: number; error: string };

/** 학우 공개 tab of the settlement screen: publish the masked copy of the chosen period and manage the links. What students may
 * see, who may publish or withdraw, expiry and masking are decided by the database; this only asks and shows the answer. */
export default function PublicSnapshotsPanel({ ctx, period, periodProblem }: { ctx: OrgContextValue; period: SettlementPeriod; periodProblem: string | null }) {
  const { year } = ctx;
  const titles = seatTitles(ctx.roles);
  const yearId = year?.id;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [titleInput, setTitleInput] = useState<string | null>(null);
  const [expiryDay, setExpiryDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  // Bumped when the year changes: an action started for the previous year must not write into this year's screen
  const generation = useRef(0);

  // Another year or organization starts from nothing: the previous form, notices and errors never stay on screen
  useEffect(() => {
    generation.current += 1;
    setBusy(false);
    setTitleInput(null);
    setExpiryDay("");
    setActionError(null);
    setCreated(null);
  }, [yearId]);

  useEffect(() => {
    if (yearId == null) return;
    let live = true;
    listSnapshots(yearId).then(
      (list) => live && setLoaded({ yearId, list }),
      (e) => live && setLoaded({ yearId, error: e instanceof Error ? e.message : "공개 결산 목록을 불러오지 못했습니다." }),
    );
    return () => {
      live = false;
    };
  }, [yearId, tick]);

  if (!year) return null;
  const mine = loaded?.yearId === yearId ? loaded : null; // the previous year's list is never shown for this one
  const mayPublish = canPublishRole(ctx.myRoles) && year.status !== "pending";
  const title = titleInput ?? defaultTitle(year.year, period.from, period.to);
  // the period problem is already shown above the tabs
  const titleProblem = titleError(title);
  const expiryProblem = expiryError(expiryDay);
  const formProblem = titleProblem ?? expiryProblem;
  const problem = periodProblem ?? formProblem;
  const origin = window.location.origin;

  async function run(action: (current: () => boolean) => Promise<void>) {
    const started = generation.current;
    const current = () => generation.current === started;
    setBusy(true);
    setActionError(null);
    try {
      await action(current);
    } catch (e) {
      if (current()) setActionError(e instanceof Error ? e.message : "요청을 처리하지 못했습니다.");
    } finally {
      if (current()) setBusy(false);
      reload();
    }
  }

  async function publish() {
    if (!year || problem) return;
    const expiry = expiryDay ? `${expiryDay} 23:59(한국 시각)까지` : "기한 없음(직접 폐기할 때까지)";
    const ok = await confirmDialog({
      title: "결산을 학우에게 공개할까요?",
      message: `「${title.trim()}」\n기간 ${period.from} ~ ${period.to}\n공개 기한: ${expiry}\n\n링크를 아는 누구나 로그인 없이 볼 수 있습니다. 이미 받아 간 내용은 회수할 수 없습니다.`,
      confirmLabel: "발행하기",
    });
    if (!ok) return;
    void run(async (current) => {
      const r = await publishSnapshot({ yearId: year.id, from: period.from, to: period.to, title: title.trim(), expiresAt: expiryIso(expiryDay) });
      notify("학우 공개 결산을 발행했습니다.");
      if (!current()) return; // the year was switched meanwhile: the address belongs to the other year's list
      setCreated(shareUrl(origin, r.share_slug));
      setTitleInput(null);
      setExpiryDay("");
    });
  }

  async function revoke(s: SnapshotMeta) {
    const ok = await confirmDialog({
      title: "공개 링크를 폐기할까요?",
      message: `「${s.title}」\n\n폐기하면 즉시 열리지 않으며 되돌릴 수 없습니다.`,
      confirmLabel: "링크 폐기",
      tone: "danger",
    });
    if (!ok) return;
    void run(async () => {
      await revokeSnapshot(s.id);
      notify("공개 결산을 폐기했습니다.");
    });
  }

  async function copy(url: string) {
    const started = generation.current;
    try {
      await navigator.clipboard.writeText(url);
      notify("링크를 복사했습니다.");
    } catch {
      if (generation.current === started) setActionError("링크를 복사하지 못했습니다. 주소를 직접 선택해 복사해 주세요.");
    }
  }

  return (
    <div className="space-y-6 text-sm">
      {mayPublish ? (
        <form
          className={`space-y-4 p-4 sm:p-5 ${CARD}`}
          onSubmit={(e) => {
            e.preventDefault();
            void publish();
          }}
        >
          <p className="text-ink-muted">
            위에서 고른 기간({period.from} ~ {period.to})의 수지결산서를 지금 장부로 복사해 학우에게 공개합니다. 수지결산서 탭과 같은 가림 규칙이며, 발행 뒤 장부가 바뀌어도 공개본은 바뀌지 않습니다. 링크를 아는 누구나 로그인 없이 볼 수 있으니 먼저 수지결산서 탭에서 내용을 확인하세요.
          </p>
          <FormField label="제목" required className="max-w-lg" error={titleProblem}>
            <Input required={false} aria-required="true" value={title} onChange={(e) => setTitleInput(e.target.value)} />
          </FormField>
          <FormField
            label="공개 기한(선택)"
            className="max-w-lg"
            help="그날 23:59(한국 시각)까지. 비우면 직접 폐기할 때까지 공개됩니다."
            error={titleProblem ? null : expiryProblem}
          >
            <Input type="date" className="sm:w-48!" min={todayKst()} value={expiryDay} onChange={(e) => setExpiryDay(e.target.value)} />
          </FormField>
          <Button type="submit" variant="primary" disabled={busy || problem != null}>
            {busy ? "처리 중…" : "발행"}
          </Button>
        </form>
      ) : (
        <p className="text-ink-muted">
          {year.status === "pending"
            ? "아직 열리지 않은 연도는 결산을 공개할 수 없습니다."
            : `결산 공개(발행·폐기)는 ${titles.confirm}·${titles.approve}·${titles.proxy}만 할 수 있습니다. 아래 목록은 볼 수 있습니다.`}
        </p>
      )}
      {created && (
        <Alert tone="success">
          <p className="break-all">
            발행했습니다. 학우에게 줄 주소: <span className="font-mono">{created}</span>
          </p>
        </Alert>
      )}
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}

      <section className="space-y-3">
        <h3 className="text-base font-semibold text-ink">발행한 공개 결산</h3>
        {!mine && <p className="text-ink-muted">불러오는 중…</p>}
        {mine && "error" in mine && (
          <Alert tone="danger" role="alert">
            {mine.error} <Button size="sm" className="ml-2" onClick={reload}>다시 시도</Button>
          </Alert>
        )}
        {mine && "list" in mine && mine.list.snapshots.length === 0 && <EmptyState title="발행한 공개 결산이 없습니다." />}
        {mine && "list" in mine && (
          <ul className="space-y-2">
            {mine.list.snapshots.map((s) => {
              const st = snapshotStatus(s);
              const url = shareUrl(origin, s.share_slug);
              const names = mine.list.names;
              const canRevoke = st === "active" && (canPublishRole(ctx.myRoles) || s.published_by === ctx.userId);
              return (
                <li key={s.id}>
                  <Card className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={BADGES[st][1]}>{BADGES[st][0]}</Badge>
                      <span className="break-all font-medium">{s.title}</span>
                    </div>
                    <p className="text-ink-muted">
                      기간 {s.period_starts_on} ~ {s.period_ends_on} · {kstText(s.published_at)} 발행({names.get(s.published_by) ?? "알 수 없음"})
                      {s.expires_at ? ` · ${kstText(s.expires_at)}까지` : " · 기한 없음"}
                      {s.revoked_at ? ` · ${kstText(s.revoked_at)} 폐기(${(s.revoked_by && names.get(s.revoked_by)) || "알 수 없음"})` : ""}
                    </p>
                    {st === "active" && (
                      <>
                        <p className="break-all font-mono text-xs text-ink-muted">{url}</p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" onClick={() => void copy(url)}>링크 복사</Button>
                          <a className={buttonClass("secondary", "sm")} href={url} target="_blank" rel="noopener noreferrer">새 탭에서 열기</a>
                          {canRevoke && (
                            <Button variant="danger" size="sm" className="ml-auto" disabled={busy} onClick={() => void revoke(s)}>
                              폐기
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
