import { useCallback, useEffect, useRef, useState } from "react";
import { kstText } from "../lib/bank";
import { listSnapshots, publishSnapshot, revokeSnapshot, type SnapshotList } from "../lib/db/publicSettlement";
import { canPublishRole, defaultTitle, expiryError, expiryIso, shareUrl, snapshotStatus, titleError, todayKst } from "../lib/publicSettlement";
import type { OrgContextValue } from "../types/org";
import type { SettlementPeriod } from "../types/settlement";
import type { SnapshotMeta, SnapshotStatus } from "../types/publicSettlement";
import { notify } from "./Toast";

const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";
const BADGES: Record<SnapshotStatus, [string, string]> = {
  active: ["공개 중", "bg-green-100 text-green-800"],
  expired: ["만료", "bg-slate-200 text-slate-700"],
  revoked: ["폐기", "bg-red-100 text-red-800"],
};

type Loaded = { yearId: number; list: SnapshotList } | { yearId: number; error: string };

/** 학우 공개 tab of the settlement screen: publish the masked copy of the chosen period and manage the links. What students may
 * see, who may publish or withdraw, expiry and masking are decided by the database; this only asks and shows the answer. */
export default function PublicSnapshotsPanel({ ctx, period, periodProblem }: { ctx: OrgContextValue; period: SettlementPeriod; periodProblem: string | null }) {
  const { year } = ctx;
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
  const formProblem = titleError(title) ?? expiryError(expiryDay);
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

  function publish() {
    if (!year || problem) return;
    const expiry = expiryDay ? `${expiryDay} 23:59(한국 시각)까지` : "기한 없음(직접 폐기할 때까지)";
    const ok = window.confirm(
      `「${title.trim()}」\n기간 ${period.from} ~ ${period.to}\n공개 기한: ${expiry}\n\n링크를 아는 누구나 로그인 없이 볼 수 있습니다. 이미 받아 간 내용은 회수할 수 없습니다. 발행할까요?`,
    );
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

  function revoke(s: SnapshotMeta) {
    if (!window.confirm(`「${s.title}」 링크를 폐기할까요? 폐기하면 즉시 열리지 않으며 되돌릴 수 없습니다.`)) return;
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
    <div className="space-y-4 text-sm">
      {mayPublish ? (
        <form
          className="space-y-3 rounded border border-slate-200 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            publish();
          }}
        >
          <p className="text-slate-600">
            위에서 고른 기간({period.from} ~ {period.to})의 수지결산서를 지금 장부로 복사해 학우에게 공개합니다. 수지결산서 탭과 같은 가림 규칙이며, 발행 뒤 장부가 바뀌어도 공개본은 바뀌지 않습니다. 링크를 아는 누구나 로그인 없이 볼 수 있으니 먼저 수지결산서 탭에서 내용을 확인하세요.
          </p>
          <label className="block">
            제목
            <input className={`${input} ml-2 w-full max-w-lg`} value={title} onChange={(e) => setTitleInput(e.target.value)} />
          </label>
          <label className="block">
            공개 기한(선택)
            <input type="date" className={`${input} ml-2`} min={todayKst()} value={expiryDay} onChange={(e) => setExpiryDay(e.target.value)} />
            <span className="ml-2 text-slate-600">그날 23:59(한국 시각)까지. 비우면 직접 폐기할 때까지 공개됩니다.</span>
          </label>
          {formProblem && <p role="alert" className="text-red-700">{formProblem}</p>}
          <button type="submit" className={btn} disabled={busy || problem != null}>
            {busy ? "처리 중…" : "발행"}
          </button>
        </form>
      ) : (
        <p className="text-slate-600">
          {year.status === "pending"
            ? "아직 열리지 않은 연도는 결산을 공개할 수 없습니다."
            : "결산 공개(발행·폐기)는 총무·학회장·부학회장만 할 수 있습니다. 아래 목록은 볼 수 있습니다."}
        </p>
      )}
      {created && (
        <p className="break-all rounded bg-green-50 p-2 text-green-900">
          발행했습니다. 학우에게 줄 주소: <span className="font-mono">{created}</span>
        </p>
      )}
      {actionError && <p role="alert" className="text-red-700">{actionError}</p>}

      <section className="space-y-2">
        <h3 className="font-medium">발행한 공개 결산</h3>
        {!mine && <p className="text-slate-600">불러오는 중…</p>}
        {mine && "error" in mine && (
          <p role="alert" className="text-red-700">
            {mine.error}{" "}
            <button type="button" className="underline" onClick={reload}>다시 시도</button>
          </p>
        )}
        {mine && "list" in mine && mine.list.snapshots.length === 0 && <p className="text-slate-600">발행한 공개 결산이 없습니다.</p>}
        {mine && "list" in mine && (
          <ul className="space-y-2">
            {mine.list.snapshots.map((s) => {
              const st = snapshotStatus(s);
              const url = shareUrl(origin, s.share_slug);
              const names = mine.list.names;
              const canRevoke = st === "active" && (canPublishRole(ctx.myRoles) || s.published_by === ctx.userId);
              return (
                <li key={s.id} className="space-y-1 rounded border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-xs ${BADGES[st][1]}`}>{BADGES[st][0]}</span>
                    <span className="font-medium">{s.title}</span>
                  </div>
                  <p className="text-slate-600">
                    기간 {s.period_starts_on} ~ {s.period_ends_on} · {kstText(s.published_at)} 발행({names.get(s.published_by) ?? "알 수 없음"})
                    {s.expires_at ? ` · ${kstText(s.expires_at)}까지` : " · 기한 없음"}
                    {s.revoked_at ? ` · ${kstText(s.revoked_at)} 폐기(${(s.revoked_by && names.get(s.revoked_by)) || "알 수 없음"})` : ""}
                  </p>
                  {st === "active" && (
                    <>
                      <p className="break-all font-mono text-xs text-slate-700">{url}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={btn} onClick={() => void copy(url)}>링크 복사</button>
                        <a className={btn} href={url} target="_blank" rel="noopener noreferrer">새 탭에서 열기</a>
                        {canRevoke && (
                          <button type="button" className={`${btn} text-red-700`} disabled={busy} onClick={() => revoke(s)}>
                            폐기
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
