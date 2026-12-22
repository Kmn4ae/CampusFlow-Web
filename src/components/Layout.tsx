import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch } from "react-router";
import { Bell, Menu, LogOut, User } from "lucide-react";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../lib/db/ledger";
import { permissionLabel } from "../lib/ledgerFormat";
import Toast from "./Toast";
import { READ_ONLY_LABELS, type OrgContextValue } from "../types/org";

const ReceiptsPage = lazy(() => import("../pages/ReceiptsPage")); // a legacy screen no menu links to: loaded on the first visit

const NAV = [
  { to: "/", label: "대시보드", end: true },
  { to: "/ledger", label: "장부" },
  { to: "/students", label: "학생 명단", roster: true }, // only officers of an open or pending year (can_read_roster)
  { to: "/inbox", label: "승인 요청" },
  { to: "/settings", label: "설정" },
];

export default function Layout({
  ctx,
  email,
  onSignOut,
}: {
  ctx: OrgContextValue;
  email: string;
  onSignOut(): void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const onReceipts = useMatch("/receipts") !== null; // router matching also accepts "/receipts/"
  const [receiptsSeen, setReceiptsSeen] = useState(false);
  useEffect(() => {
    if (onReceipts) setReceiptsSeen(true);
  }, [onReceipts]);
  const { organizations, organization, years, year, myRoles, readOnlyReason } = ctx;
  const yearId = year?.id;
  const { pathname } = useLocation();
  // 승인 요청 badge and the bell: my transactions and change requests waiting, none on failure
  const [waiting, setWaiting] = useState({ transactions: 0, requests: 0 });
  // Bumped after every ledger write (a sign-off may empty the inbox in place) and when the tab is shown again (someone
  // else may have acted meanwhile). Moving between pages does not read the badges again.
  const [writes, setWrites] = useState(0);
  useEffect(() => {
    // A bulk action (several deposits created in a row) fires many events: read the badges once after the burst
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setWrites((n) => n + 1), 250);
    };
    const shown = () => document.visibilityState === "visible" && bump();
    window.addEventListener(LEDGER_CHANGED, bump);
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(LEDGER_CHANGED, bump);
      document.removeEventListener("visibilitychange", shown);
    };
  }, []);
  useEffect(() => {
    if (yearId == null) return setWaiting({ transactions: 0, requests: 0 });
    let stale = false;
    Promise.all([myInbox(yearId), myRequestInbox(yearId)]).then(
      ([a, b]) => !stale && setWaiting({ transactions: a.length, requests: b.length }),
      () => !stale && setWaiting({ transactions: 0, requests: 0 }),
    );
    return () => {
      stale = true;
    };
  }, [yearId, writes]);
  const pending = waiting.transactions + waiting.requests;
  // 증빙 필요: the year's withdrawals no ledger transaction is paired with yet (a bank import or pairing changes it)
  const evidence = useEvidenceNeeded(ctx, writes) ?? 0;
  // 입금 확인 필요: student deposits the bank screen cannot settle by itself (only changes with writes, not with every page)
  const deposits = useDepositReview(ctx, writes) ?? 0;
  // A close request in flight freezes the year's writes: say so on every screen (read again with the writes and the page)
  const frozen = useFrozenYear(ctx, `${writes}:${pathname}`);
  const alerts = pending + evidence + deposits;
  // One top-bar panel at a time: the notification drawer or my profile. Its button toggles it; a click elsewhere,
  // Esc, or moving to another screen or year closes it.
  const [panel, setPanel] = useState<"notifications" | "profile" | null>(null);
  const toggle = (p: "notifications" | "profile") => setPanel((cur) => (cur === p ? null : p));
  const drawer = useRef<HTMLElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const profile = useRef<HTMLDivElement>(null); // the profile button and its popover
  useEffect(() => setPanel(null), [pathname, yearId]);
  useEffect(() => {
    if (!panel) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (![drawer, bell, profile].some((r) => r.current?.contains(t))) setPanel(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPanel(null);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [panel]);
  const drawerOpen = panel === "notifications";
  const selectCls = "mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 print:hidden items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <button
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-sm hover:bg-slate-100 md:hidden"
          >
            <Menu className="h-4 w-4" aria-hidden /> 메뉴
          </button>
          <h1 className="text-lg font-semibold text-slate-900">
            <Link
              to="/"
              onClick={() => {
                setMenuOpen(false);
                setPanel(null);
              }}
              className="rounded-md px-1 transition-colors hover:text-slate-600"
            >
              CampusFlow
            </Link>
          </h1>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {/* My offices in the selected year (each, if concurrent); none: only the read-only badge says what I may do */}
          {myRoles.length > 0 && (
            <span className="truncate text-sm text-slate-600">
              <span className="hidden sm:inline">나의 역할 : </span>
              {myRoles.map((r) => r.name).join(" · ")}
            </span>
          )}
          {readOnlyReason && (
            <span className="shrink-0 rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
              읽기 전용 · {READ_ONLY_LABELS[readOnlyReason]}
            </span>
          )}
          {/* The approvals waiting for me and the withdrawals that need evidence; both are listed in the drawer */}
          <button
            ref={bell}
            type="button"
            aria-label={alerts > 0 ? `알림 ${alerts}건` : "알림"}
            aria-expanded={drawerOpen}
            aria-controls="notifications"
            onClick={() => toggle("notifications")}
            className={`relative shrink-0 rounded-md p-2 text-slate-600 hover:bg-slate-100 ${drawerOpen ? "bg-slate-100" : ""}`}
          >
            <Bell className="h-5 w-5" aria-hidden />
            {alerts > 0 && (
              <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1.5 text-xs text-white">{alerts}</span>
            )}
          </button>
          <div ref={profile} className="relative shrink-0">
            <button
              type="button"
              aria-label="내 정보"
              aria-expanded={panel === "profile"}
              aria-controls="profile"
              onClick={() => toggle("profile")}
              className={`rounded-md p-2 text-slate-600 hover:bg-slate-100 ${panel === "profile" ? "bg-slate-100" : ""}`}
            >
              <User className="h-5 w-5" aria-hidden />
            </button>
            {/* My account and what I may do; organization and year settings stay on /settings */}
            {panel === "profile" && (
              <div
                id="profile"
                role="dialog"
                aria-label="내 정보"
                className="absolute right-0 top-full z-40 mt-2 w-72 space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-lg"
              >
                <p className="break-all font-medium text-slate-900">{email}</p>
                <dl className="grid grid-cols-[4.5rem_1fr] gap-y-1">
                  <dt className="text-slate-500">학과</dt>
                  <dd>{organization?.name}</dd>
                  <dt className="text-slate-500">회계연도</dt>
                  <dd>{year && `${year.year}년도${year.cabinet_name && ` · ${year.cabinet_name}`}`}</dd>
                  <dt className="text-slate-500">내 역할</dt>
                  <dd>
                    {myRoles.length === 0 ? (
                      "열람 전용"
                    ) : (
                      <ul>
                        {myRoles.map((r) => (
                          <li key={r.id}>
                            {r.name} <span className="text-slate-500">({permissionLabel(r)})</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </dl>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex w-full items-center justify-center gap-1 rounded-md border border-slate-200 px-2 py-1.5 text-slate-600 transition hover:bg-rose-50 hover:text-rose-600 hover:shadow-[0_0_12px_rgba(244,63,94,0.25)]"
                >
                  <LogOut className="h-4 w-4" aria-hidden /> 로그아웃
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="md:flex">
        <aside
          id="sidebar"
          className={`${menuOpen ? "block" : "hidden"} print:hidden w-full space-y-4 border-r border-slate-200 bg-white p-4 md:block md:w-64 md:shrink-0`}
        >
          {organizations.length > 1 ? (
            <label className="block text-xs text-slate-500">
              학과
              <select
                value={organization?.id ?? ""}
                onChange={(e) => ctx.selectOrganization(Number(e.target.value))}
                className={selectCls}
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-sm font-medium text-slate-900">{organization?.name}</p>
          )}
          <label className="block text-xs text-slate-500">
            회계연도
            <select
              value={year?.id ?? ""}
              onChange={(e) => ctx.selectYear(Number(e.target.value))}
              className={selectCls}
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.year}년도{y.cabinet_name && ` · ${y.cabinet_name}`}
                </option>
              ))}
            </select>
          </label>
          <nav className="flex flex-col gap-1">
            {NAV.filter((n) => !n.roster || ctx.canReadRoster).map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm font-medium ${
                    isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`
                }
              >
                {label}
                {to === "/inbox" && pending > 0 && (
                  <span className="ml-2 rounded-full bg-red-600 px-1.5 text-xs text-white">{pending}</span>
                )}
              </NavLink>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 print:p-0">
          {frozen && pathname !== "/ledger/closing" && (
            <p role="status" className="mb-4 flex flex-wrap items-center gap-x-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 print:hidden">
              <span>이 연도는 마감 요청 중이라 기록과 수정이 잠겨 있습니다. 철회하거나 확정되면 바뀝니다.</span>
              <Link to="/ledger/closing" className="underline">연도 마감 화면</Link>
            </p>
          )}
          <Outlet />
          {/* Mounted at the first visit and kept, so the upload queue and open editors survive visits to other menus */}
          {(onReceipts || receiptsSeen) && (
            <Suspense fallback={null}>
              <div hidden={!onReceipts}>
                <ReceiptsPage visible={onReceipts} orgId={ctx.organization?.id} />
              </div>
            </Suspense>
          )}
        </main>
      </div>
      <aside
        ref={drawer}
        id="notifications"
        aria-label="알림"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        onClick={(e) => (e.target as Element).closest("a") && setPanel(null)} // also when the link is this very page
        className={`print:hidden fixed bottom-0 right-0 top-14 z-20 w-96 max-w-full overflow-y-auto border-l border-slate-200 bg-white p-4 transition-transform duration-200 ease-out ${
          drawerOpen ? "translate-x-0 shadow-lg" : "pointer-events-none translate-x-full"
        }`}
      >
        {alerts === 0 ? (
          <p className="text-sm text-slate-500">확인할 알림이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
            {pending > 0 && (
              <li>
                <Link to="/inbox" className="block px-3 py-2 hover:bg-slate-50">
                  승인 요청 대기 {pending}건 (거래 {waiting.transactions}건 · 변경 요청 {waiting.requests}건)
                </Link>
              </li>
            )}
            {evidence > 0 && (
              <li>
                <Link to="/ledger/bank" className="block px-3 py-2 hover:bg-slate-50">
                  증빙 필요 {evidence}건
                </Link>
              </li>
            )}
            {deposits > 0 && (
              <li>
                <Link to="/ledger/bank" className="block px-3 py-2 hover:bg-slate-50">
                  입금 확인 필요 {deposits}건
                </Link>
              </li>
            )}
          </ul>
        )}
      </aside>
      <Toast />
    </div>
  );
}
