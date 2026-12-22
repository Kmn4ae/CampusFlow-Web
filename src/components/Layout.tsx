import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Bell, LogOut, User, X } from "lucide-react";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../lib/db/ledger";
import { permissionLabel } from "../lib/ledgerFormat";
import { usePresence } from "../lib/motion";
import Toast from "./Toast";
import Alert from "./ui/Alert";
import Badge from "./ui/Badge";
import BrandMark from "./ui/BrandMark";
import Button from "./ui/Button";
import FormField from "./ui/FormField";
import Select from "./ui/Select";
import { READ_ONLY_LABELS, type OrgContextValue } from "../types/org";

// `roster`: only officers of an open or pending year (can_read_roster). `sub`: a screen under 장부, always shown.
const NAV = [
  { to: "/", label: "대시보드", end: true },
  { to: "/ledger", label: "장부" },
  { to: "/ledger/bank", label: "은행 대조", roster: true, sub: true },
  { to: "/ledger/fees", label: "회비 설정", roster: true, sub: true },
  { to: "/ledger/budget", label: "예산", sub: true },
  { to: "/ledger/events", label: "행사", sub: true },
  { to: "/ledger/settlement", label: "결산", sub: true },
  { to: "/ledger/closing", label: "연도 마감", sub: true },
  { to: "/students", label: "학생 명단", roster: true },
  { to: "/inbox", label: "승인 요청" },
  { to: "/settings", label: "설정" },
];

const iconButton = "focus-ring shrink-0 rounded-lg p-2 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink";
const count = "rounded-full bg-danger px-1.5 text-xs font-medium tabular-nums text-white";

/** Three lines that turn into an X while the menu is open (lucide's Menu, drawn here so that its lines can move). */
function MenuIcon({ open }: { open: boolean }) {
  const line = "origin-center transition-[transform,opacity] duration-200 ease-glide [transform-box:fill-box]";
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="h-4 w-4" aria-hidden>
      <path d="M4 5h16" className={line} style={{ transform: open ? "translateY(7px) rotate(45deg)" : "none" }} />
      <path d="M4 12h16" className={`${line} ${open ? "opacity-0" : ""}`} />
      <path d="M4 19h16" className={line} style={{ transform: open ? "translateY(-7px) rotate(-45deg)" : "none" }} />
    </svg>
  );
}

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
  const backdrop = useRef<HTMLDivElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const drawerOpen = panel === "notifications";
  const dimmed = usePresence(drawerOpen); // the backdrop fades out before it goes
  useEffect(() => setPanel(null), [pathname, yearId]);
  useEffect(() => {
    if (!panel) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      // The backdrop closes on its click, not here: gone at pointerdown, the click would land on what is under it
      if (![drawer, bell, profile, backdrop].some((r) => r.current?.contains(t))) setPanel(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (panel === "notifications") closeDrawer();
      else setPanel(null);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [panel]);
  // The drawer is far from its button in the page: a keyboard goes into it, and back to the bell when it is closed
  useEffect(() => {
    if (drawerOpen) closer.current?.focus({ preventScroll: true });
  }, [drawerOpen]);
  const closeDrawer = () => {
    setPanel(null);
    bell.current?.focus({ preventScroll: true });
  };
  const inSub = NAV.some((n) => n.sub && pathname.startsWith(n.to));

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200/80 bg-card px-3 sm:px-4 print:hidden">
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            onClick={() => setMenuOpen((v) => !v)}
            className="focus-ring flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium text-ink-muted hover:bg-surface-muted md:hidden"
          >
            <MenuIcon open={menuOpen} /> 메뉴
          </button>
          <h1 className="text-lg font-semibold tracking-tight text-ink">
            <Link
              to="/"
              onClick={() => {
                setMenuOpen(false);
                setPanel(null);
              }}
              className="focus-ring flex items-center gap-2 rounded-lg px-1"
            >
              <BrandMark className="h-7 w-7 text-base" />
              {/* A phone shows the mark alone: the room is for the year and my role */}
              <span className="sr-only sm:not-sr-only">CampusFlow</span>
            </Link>
          </h1>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {/* The year is chosen in the menu, which a phone keeps closed: say here which one is on screen */}
          {year && <span className="shrink-0 text-sm font-medium tabular-nums text-ink md:hidden">{year.year}<span className="sr-only">년도</span></span>}
          {/* My offices in the selected year (each, if concurrent); none: only the read-only badge says what I may do.
              A phone has room for one of the two: in a read-only year the badge (my offices are also in the profile) */}
          {myRoles.length > 0 && (
            <span className={`truncate text-sm text-ink-muted ${readOnlyReason ? "hidden sm:inline" : ""}`}>
              <span className="hidden sm:inline">나의 역할 : </span>
              {myRoles.map((r) => r.name).join(" · ")}
            </span>
          )}
          {readOnlyReason && (
            <Badge tone="warning" className="min-w-0 truncate">
              읽기 전용 · {READ_ONLY_LABELS[readOnlyReason]}
            </Badge>
          )}
          {/* The approvals waiting for me and the withdrawals that need evidence; both are listed in the drawer */}
          <button
            ref={bell}
            type="button"
            aria-label={alerts > 0 ? `알림 ${alerts}건` : "알림"}
            aria-expanded={drawerOpen}
            aria-controls="notifications"
            onClick={() => toggle("notifications")}
            className={`relative ${iconButton} ${drawerOpen ? "bg-surface-muted" : ""}`}
          >
            <Bell className="h-5 w-5" aria-hidden />
            {alerts > 0 && <span className={`absolute -right-0.5 -top-0.5 ${count}`}>{alerts}</span>}
          </button>
          <div ref={profile} className="relative shrink-0">
            <button
              type="button"
              aria-label="내 정보"
              aria-expanded={panel === "profile"}
              aria-controls="profile"
              onClick={() => toggle("profile")}
              className={`${iconButton} ${panel === "profile" ? "bg-surface-muted" : ""}`}
            >
              <User className="h-5 w-5" aria-hidden />
            </button>
            {/* My account and what I may do; organization and year settings stay on /settings */}
            {panel === "profile" && (
              <div
                id="profile"
                role="dialog"
                aria-label="내 정보"
                className="absolute right-0 top-full z-40 mt-2 w-72 space-y-4 rounded-xl border border-slate-200/80 bg-card p-4 text-sm text-ink shadow-lg"
              >
                <p className="break-all font-medium">{email}</p>
                <dl className="grid grid-cols-[4.5rem_1fr] gap-y-1">
                  <dt className="text-ink-subtle">학과</dt>
                  <dd>{organization?.name}</dd>
                  <dt className="text-ink-subtle">회계연도</dt>
                  <dd>{year && `${year.year}년도${year.cabinet_name && ` · ${year.cabinet_name}`}`}</dd>
                  <dt className="text-ink-subtle">내 역할</dt>
                  <dd>
                    {myRoles.length === 0 ? (
                      "열람 전용"
                    ) : (
                      <ul>
                        {myRoles.map((r) => (
                          <li key={r.id}>
                            {r.name} <span className="text-ink-subtle">({permissionLabel(r)})</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </dl>
                <Button size="sm" onClick={onSignOut} className="w-full">
                  <LogOut className="h-4 w-4" aria-hidden /> 로그아웃
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="md:flex">
        {/* The page itself scrolls (printing needs that); the sidebar fills the window next to it and scrolls on its own */}
        {/* A phone unfolds it from the top bar. Closed it is invisible, which also keeps it from the keyboard and screen
            readers, and it can turn around half way: only the target changes, the browser goes there from where it is */}
        <aside
          id="sidebar"
          className={`w-full border-slate-200/80 bg-card max-md:grid max-md:transition-[grid-template-rows,visibility] max-md:duration-200 max-md:ease-glide md:sticky md:top-14 md:h-[calc(100dvh-3.5rem)] md:w-60 md:shrink-0 md:overflow-y-auto md:border-r print:hidden ${
            menuOpen ? "max-md:grid-rows-[1fr]" : "max-md:invisible max-md:grid-rows-[0fr]"
          }`}
        >
          <div className="max-md:min-h-0 max-md:overflow-hidden">
            <div className="space-y-5 border-slate-200/80 p-4 max-md:border-b">
              <div className="space-y-3">
                {organizations.length > 1 ? (
                  <FormField label="학과">
                    <Select value={organization?.id ?? ""} onChange={(e) => ctx.selectOrganization(Number(e.target.value))}>
                      {organizations.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ) : (
                  <p className="text-sm font-semibold text-ink">{organization?.name}</p>
                )}
                <FormField label="회계연도">
                  <Select value={year?.id ?? ""} onChange={(e) => ctx.selectYear(Number(e.target.value))}>
                    {years.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.year}년도{y.cabinet_name && ` · ${y.cabinet_name}`}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <nav className="flex flex-col">
                {NAV.filter((n) => !n.roster || ctx.canReadRoster).map(({ to, label, end, sub }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={() => setMenuOpen(false)}
                    className={({ isActive }) =>
                      `focus-ring flex items-center text-sm transition-colors ${sub ? "ml-4 rounded-r-lg border-l border-slate-200 py-1.5 pl-4 pr-3" : "my-0.5 rounded-lg px-3 py-2 font-medium"} ${
                        !isActive
                          ? "text-ink-muted hover:bg-surface-muted hover:text-ink"
                          : to === "/ledger" && inSub
                            ? "text-brand" // the open screen is the one below
                            : "bg-brand-soft font-medium text-brand"
                      }`
                    }
                  >
                    {label}
                    {to === "/inbox" && pending > 0 && <span className={`ml-2 ${count}`}>{pending}</span>}
                  </NavLink>
                ))}
              </nav>
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-6 print:p-0">
          {frozen && pathname !== "/ledger/closing" && (
            <Alert
              tone="warning"
              role="status"
              className="mb-4 print:hidden"
              action={<Link to="/ledger/closing" className="focus-ring shrink-0 rounded font-medium underline">연도 마감 화면</Link>}
            >
              이 연도는 마감 요청 중이라 기록과 수정이 잠겨 있습니다. 철회하거나 확정되면 바뀝니다.
            </Alert>
          )}
          <Outlet />
        </main>
      </div>
      {/* Below the top bar, so the bell and the profile stay within reach */}
      {dimmed && (
        <div
          ref={backdrop}
          onClick={closeDrawer}
          className={`fixed inset-x-0 bottom-0 top-14 z-20 bg-ink/30 transition-opacity duration-200 print:hidden ${
            drawerOpen ? "starting:opacity-0" : "pointer-events-none opacity-0"
          }`}
        />
      )}
      <aside
        ref={drawer}
        id="notifications"
        aria-label="알림"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        onClick={(e) => (e.target as Element).closest("a") && setPanel(null)} // also when the link is this very page
        className={`fixed bottom-0 right-0 top-14 z-20 w-96 max-w-[calc(100%-3rem)] overflow-y-auto border-l border-slate-200/80 bg-card p-4 transition-transform duration-200 ease-glide print:hidden ${
          drawerOpen ? "translate-x-0 shadow-lg" : "pointer-events-none translate-x-full"
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-ink">알림</h2>
          <button ref={closer} type="button" aria-label="알림 서랍 닫기" onClick={closeDrawer} className={iconButton}>
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {alerts === 0 ? (
          <p className="text-sm text-ink-muted">확인할 알림이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-slate-200/80 rounded-xl border border-slate-200/80 text-sm text-ink">
            {pending > 0 && (
              <li>
                <Link to="/inbox" className="focus-ring block rounded-xl px-3 py-3 hover:bg-surface">
                  승인 요청 대기 {pending}건 (거래 {waiting.transactions}건 · 변경 요청 {waiting.requests}건)
                </Link>
              </li>
            )}
            {evidence > 0 && (
              <li>
                <Link to="/ledger/bank" className="focus-ring block rounded-xl px-3 py-3 hover:bg-surface">
                  증빙 필요 {evidence}건
                </Link>
              </li>
            )}
            {deposits > 0 && (
              <li>
                <Link to="/ledger/bank" className="focus-ring block rounded-xl px-3 py-3 hover:bg-surface">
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
