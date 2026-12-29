import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import {
  Archive, Bell, BookOpen, Building2, CalendarDays, FileSpreadsheet, Inbox, Landmark, LayoutDashboard, LogOut, PieChart, Settings, User, Users, Wallet, X,
  type LucideIcon,
} from "lucide-react";
import { useBudgetToApprove } from "../hooks/useBudgetToApprove";
import { useDepositReview } from "../hooks/useDeposits";
import { useEvidenceNeeded } from "../hooks/useEvidenceNeeded";
import { useFrozenYear } from "../hooks/useFrozenYear";
import { useMyRejected } from "../hooks/useMyRejected";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../lib/db/ledger";
import { permissionLabel } from "../lib/ledgerFormat";
import { usePresence } from "../lib/motion";
import Toast from "./Toast";
import Alert from "./ui/Alert";
import Badge from "./ui/Badge";
import BrandMark from "./ui/BrandMark";
import Button from "./ui/Button";
import ConfirmDialog from "./ui/ConfirmDialog";
import FormField from "./ui/FormField";
import Select from "./ui/Select";
import { READ_ONLY_LABELS, type OrgContextValue } from "../types/org";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roster?: boolean; // only officers of an open or pending year (can_read_roster)
}
const NAV: { label?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: "/", label: "대시보드", icon: LayoutDashboard },
      { to: "/inbox", label: "승인 요청", icon: Inbox },
    ],
  },
  {
    label: "자금 · 장부",
    items: [
      { to: "/ledger", label: "장부", icon: BookOpen },
      { to: "/ledger/bank", label: "은행 대조", icon: Landmark, roster: true },
      { to: "/ledger/budget", label: "예산", icon: PieChart },
    ],
  },
  {
    label: "회비 · 행사",
    items: [
      { to: "/ledger/fees", label: "회비 설정", icon: Wallet, roster: true },
      { to: "/ledger/events", label: "행사", icon: CalendarDays },
      { to: "/students", label: "학생 명단", icon: Users, roster: true },
    ],
  },
  {
    label: "결산 · 인수인계",
    items: [
      { to: "/ledger/settlement", label: "결산", icon: FileSpreadsheet },
      { to: "/ledger/closing", label: "연도 마감", icon: Archive },
    ],
  },
];
const SETTINGS: NavItem = { to: "/settings", label: "설정", icon: Settings }; // stands apart, at the foot of the menu
const ORGANIZATIONS: NavItem = { to: "/organizations", label: "조직 관리", icon: Building2 }; // over it, for an operator

/** The one menu item a screen belongs to: the longest address it is at or under, so /ledger/bank is 은행 대조 and /ledger/12 is 장부. */
const currentItem = (pathname: string) =>
  [...NAV.flatMap((g) => g.items), SETTINGS]
    .filter((n) => pathname === n.to || (n.to !== "/" && pathname.startsWith(`${n.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0];

const iconButton = "focus-ring shrink-0 rounded-md p-2 text-ink-muted max-md:p-2.5 transition-colors hover:bg-surface-muted hover:text-ink";
const count = "min-w-5 rounded px-1 text-center text-xs font-medium leading-5 tabular-nums";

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
  const { organizations, organization, years, year, myRoles, readOnlyReason } = ctx;
  const yearId = year?.id;
  const { pathname, key } = useLocation();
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
  const rejected = useMyRejected(ctx, writes);
  const budget = useBudgetToApprove(ctx, writes) && !frozen ? 1 : 0; // a year has one draft at most
  // What the drawer lists and the bell adds up: one list, so that the number is always the sum of the lines under it
  const notices = [
    { label: "승인 요청 대기", count: pending, to: "/inbox", more: ` (거래 ${waiting.transactions}건 · 변경 요청 ${waiting.requests}건)` },
    { label: "반려된 내 거래", count: rejected.count, to: rejected.to },
    { label: "임시 예산 승인 대기", count: budget, to: "/ledger/budget#edit" },
    { label: "증빙 필요", count: evidence, to: "/ledger/bank" },
    { label: "입금 확인 필요", count: deposits, to: "/ledger/bank" },
  ].filter((n) => n.count > 0);
  const alerts = notices.reduce((sum, n) => sum + n.count, 0);
  // One top-bar panel at a time: the menu (a phone keeps it closed), the notification drawer or my profile. Its button
  // toggles it; a click or the keyboard going elsewhere, Esc, or moving to another screen or year closes it. Only the menu
  // outlives a new year: the year is chosen in it.
  type Panel = "menu" | "notifications" | "profile";
  const [panel, setPanel] = useState<Panel | null>(null);
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));
  const header = useRef<HTMLElement>(null);
  const menu = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const profile = useRef<HTMLDivElement>(null); // the profile button and its popover
  const backdrop = useRef<HTMLDivElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const menuOpen = panel === "menu";
  const drawerOpen = panel === "notifications";
  const covered = menuOpen || drawerOpen;
  const dimmed = usePresence(covered); // the backdrop fades out before it goes
  useEffect(() => setPanel(null), [pathname]);
  useEffect(() => setPanel((p) => (p === "menu" ? p : null)), [yearId]);
  useEffect(() => {
    if (!panel) return;
    const away = (e: Event) => {
      const t = e.target as Node;
      // From its button into the menu, the keyboard goes through the rest of the top bar
      if (panel === "menu" && e.type === "focusin" && header.current?.contains(t)) return;
      // The backdrop closes on its click, not here: gone at pointerdown, the click would land on what is under it
      if (![menu, menuButton, drawer, bell, profile, backdrop].some((r) => r.current?.contains(t))) setPanel(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
      document.removeEventListener("keydown", esc);
    };
  }, [panel]);
  // The drawer is far from its button in the page: a keyboard goes into it, and back to the bell when it is closed
  useEffect(() => {
    if (drawerOpen) closer.current?.focus({ preventScroll: true });
  }, [drawerOpen]);
  // Closed by its own button, by Esc or by the backdrop, a panel gives the keyboard back to the button that opened it
  const close = () => {
    setPanel(null);
    (menuOpen ? menuButton.current : drawerOpen ? bell.current : profile.current?.querySelector("button"))?.focus({ preventScroll: true });
  };
  const current = currentItem(pathname);
  const toSettle = evidence + deposits; // both wait on the bank screen
  const navLink = (item: NavItem) => (
    <Link
      key={item.to}
      to={item.to}
      aria-current={item === current ? "page" : undefined}
      onClick={() => setPanel(null)} // also when it is this very screen
      className={`focus-ring relative flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm transition-colors max-md:py-2.5 ${
        item === current
          ? "bg-brand-soft font-semibold text-brand-strong before:absolute before:inset-y-0 before:-left-3 before:w-0.75 before:bg-brand"
          : "font-medium text-ink-muted hover:bg-surface hover:text-ink"
      }`}
    >
      <item.icon className="h-4 w-4 shrink-0" aria-hidden />
      {item.label}
      {item.to === "/inbox" && pending > 0 && <span className={`ml-auto bg-danger text-white ${count}`}>{pending}</span>}
      {item.to === "/ledger/bank" && toSettle > 0 && (
        <span className={`ml-auto bg-warning-soft text-warning ring-1 ring-inset ring-warning/20 ${count}`}>
          <span className="sr-only">확인할 항목</span> {toSettle}
          <span className="sr-only">건</span>
        </span>
      )}
    </Link>
  );

  return (
    <div className="min-h-screen">
      {/* The first Tab of a page: past the menu's dozen links. It stands on the navy corner, so its ring is the one of the navy shell */}
      <a
        href="#main"
        className="focus-ring sr-only rounded-lg bg-card text-sm font-medium text-brand-strong shadow-lg [--color-brand:var(--color-side-brand)] focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-40 focus:px-3 focus:py-2 print:hidden"
      >
        본문으로 건너뛰기
      </a>
      {/* Navy with the menu that unfolds from it on a phone; beside the sidebar only the logo's corner is, down over the bar's line.
          What stands on the bar is `on-side`, not the bar itself: the panel of my profile hangs in it and is a white one */}
      <header ref={header} className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-line bg-card px-3 max-md:border-side-line max-md:bg-side sm:px-4 print:hidden">
        <div className="on-side flex shrink-0 items-center gap-1 sm:gap-2 md:-ml-4 md:h-14 md:w-60 md:self-start md:border-b md:border-line md:bg-card md:pl-2">
          <button
            ref={menuButton}
            type="button"
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            onClick={() => toggle("menu")}
            className="focus-ring flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-sm font-medium text-ink-muted hover:bg-surface-muted md:hidden"
          >
            <MenuIcon open={menuOpen} /> 메뉴
          </button>
          <h1 className="text-base font-semibold tracking-tight text-ink">
            <Link
              to="/"
              onClick={() => setPanel(null)}
              className="focus-ring flex items-center gap-2 rounded-lg px-1"
            >
              <BrandMark className="h-7 w-7 text-sm" />
              {/* A phone shows the mark alone: the room is for the year and my role */}
              <span className="sr-only sm:not-sr-only">CampusFlow</span>
            </Link>
          </h1>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <div className="contents max-md:on-side">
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
                {/* A phone has no room for the reason; the dashboard's title gives it */}
                  읽기 전용<span className="max-sm:sr-only"> · {READ_ONLY_LABELS[readOnlyReason]}</span>
              </Badge>
            )}
            <span aria-hidden className="h-5 w-px shrink-0 bg-line max-sm:hidden" />
            {/* Everything that waits for me; the drawer lists it */}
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
              {alerts > 0 && <span className="absolute -right-1 top-0.5 min-w-4 rounded-sm bg-danger px-1 text-center text-[11px] font-medium leading-4 tabular-nums text-white ring-2 ring-card">{alerts}</span>}
            </button>
          </div>
          <div ref={profile} className="relative -ml-1 shrink-0 sm:-ml-2">
            <span className="contents max-md:on-side">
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
            </span>
            {/* My account and what I may do; organization and year settings stay on /settings */}
            {panel === "profile" && (
              <div
                id="profile"
                role="dialog"
                aria-label="내 정보"
                className="absolute right-0 top-full z-40 mt-2 w-72 space-y-4 rounded-lg border border-line bg-card p-4 text-sm text-ink shadow-lg"
              >
                <p className="break-all font-medium">{email}</p>
                <dl className="grid grid-cols-[4.5rem_1fr] gap-y-1">
                  <dt className="text-ink-subtle">조직</dt>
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
        {/* The page itself scrolls (printing needs that); the sidebar fills the window next to it. When the window is too low
            for it, only the groups scroll: the year and 설정 stay in sight */}
        {/* A phone unfolds it from the top bar over the page, wherever the page is scrolled to. Closed it is invisible, which
            also keeps it from the keyboard and screen readers, and it can turn around half way: only the target changes, the
            browser goes there from where it is */}
        <aside
          ref={menu}
          id="sidebar"
          className={`on-side bg-card max-md:fixed max-md:inset-x-0 max-md:top-14 max-md:z-25 max-md:grid max-md:shadow-lg max-md:transition-[grid-template-rows,visibility] max-md:duration-200 max-md:ease-glide md:sticky md:top-14 md:h-[calc(100dvh-3.5rem)] md:w-60 md:shrink-0 print:hidden ${
            menuOpen ? "max-md:grid-rows-[1fr]" : "max-md:invisible max-md:grid-rows-[0fr]"
          }`}
        >
          <div className="max-md:min-h-0 max-md:overflow-hidden md:h-full">
            <div className="flex max-h-[calc(100dvh-3.5rem)] flex-col md:h-full">
              <div className="shrink-0 space-y-2 border-b border-line bg-surface p-3">
                {organizations.length > 1 ? (
                  <FormField label="조직">
                    <Select value={organization?.id ?? ""} onChange={(e) => ctx.selectOrganization(Number(e.target.value))}>
                      {organizations.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ) : (
                  <p className="text-[15px] font-semibold text-ink">{organization?.name}</p>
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
              <nav className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
                  {NAV.map(({ label, items }) => {
                    const shown = items.filter((n) => !n.roster || ctx.canReadRoster);
                    if (shown.length === 0) return null; // no label over nothing
                    return (
                      <div key={label ?? ""} role={label && "group"} aria-label={label} className="border-surface-muted py-2 not-first:border-t">
                        {label && <p aria-hidden className="px-3 pb-1 pt-1 text-[11px] font-medium text-ink-subtle">{label}</p>}
                        {shown.map(navLink)}
                      </div>
                    );
                  })}
                </div>
                <div className="shrink-0 border-t border-surface-muted p-3">
                  {ctx.isOperator && navLink(ORGANIZATIONS)}
                  {navLink(SETTINGS)}
                </div>
              </nav>
            </div>
          </div>
        </aside>
        <main id="main" className="min-w-0 flex-1 scroll-mt-14 px-4 py-6 md:px-6 print:p-0">
          {frozen && pathname !== "/ledger/closing" && (
            <Alert
              tone="warning"
              role="status"
              className="mb-4 print:hidden"
              action={<Link to="/ledger/closing" className="focus-ring shrink-0 rounded font-medium underline">연도 마감 화면</Link>}
            >
              이 연도는 마감 요청 중이라 기록과 수정이 잠겨 있습니다. 요청을 철회하면 다시 쓸 수 있고, 확정되면 연도가 마감됩니다.
            </Alert>
          )}
          <Outlet />
        </main>
      </div>
      {/* Below the top bar, so the bell and the profile stay within reach */}
      {dimmed && (
        <div
          ref={backdrop}
          onClick={close}
          className={`fixed inset-x-0 bottom-0 top-14 z-20 bg-ink/30 transition-opacity duration-200 print:hidden ${
            covered ? "starting:opacity-0" : "pointer-events-none opacity-0"
          } ${menuOpen ? "md:hidden" : ""}`}
        />
      )}
      <aside
        ref={drawer}
        id="notifications"
        aria-label="알림"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        onClick={(e) => (e.target as Element).closest("a") && setPanel(null)} // also when the link is this very page
        className={`fixed bottom-0 right-0 top-14 z-20 w-96 max-w-[calc(100%-3rem)] overflow-y-auto overscroll-contain border-l border-line bg-card p-4 transition-transform duration-200 ease-glide print:hidden ${
          drawerOpen ? "translate-x-0 shadow-lg" : "pointer-events-none translate-x-full"
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-ink">알림</h2>
          <button ref={closer} type="button" aria-label="알림 서랍 닫기" onClick={close} className={iconButton}>
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {alerts === 0 ? (
          <p className="text-sm text-ink-muted">확인할 알림이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-surface-muted rounded-lg border border-line text-sm text-ink">
            {notices.map((n) => (
              <li key={n.label}>
                <Link to={n.to} className="focus-ring block rounded-lg px-3 py-2.5 hover:bg-surface">
                  {n.label} {n.count}건{n.more}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <Toast />
      {/* Any move elsewhere is a no: what was asked on one screen, in one year or department, must not run in the next */}
      <ConfirmDialog scope={`${key}:${organization?.id}:${yearId}`} />
    </div>
  );
}
