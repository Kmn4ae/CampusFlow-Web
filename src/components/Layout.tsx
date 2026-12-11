import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router";
import { Bell, Menu, LogOut } from "lucide-react";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../lib/db/ledger";
import { permissionLabel } from "../lib/ledgerFormat";
import InboxPage from "../pages/InboxPage";
import ReceiptsPage from "../pages/ReceiptsPage";
import Toast from "./Toast";
import { READ_ONLY_LABELS, type OrgContextValue } from "../types/org";

const NAV = [
  { to: "/", label: "대시보드", end: true },
  { to: "/ledger", label: "장부" },
  { to: "/inbox", label: "승인함" },
  { to: "/officers", label: "임원" },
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
  const { organizations, organization, years, year, myRoles, readOnlyReason } = ctx;
  const yearId = year?.id;
  const { pathname } = useLocation();
  const [pending, setPending] = useState(0); // inbox badge: transactions + change requests, none on failure
  const [writes, setWrites] = useState(0); // bumped after every ledger write: a sign-off may empty the inbox in place
  useEffect(() => {
    const bump = () => setWrites((n) => n + 1);
    window.addEventListener(LEDGER_CHANGED, bump);
    return () => window.removeEventListener(LEDGER_CHANGED, bump);
  }, []);
  useEffect(() => {
    if (yearId == null) return setPending(0);
    let stale = false;
    Promise.all([myInbox(yearId), myRequestInbox(yearId)]).then(
      ([a, b]) => !stale && setPending(a.length + b.length),
      () => !stale && setPending(0),
    );
    return () => {
      stale = true;
    };
  }, [yearId, pathname, writes]);
  // Notification drawer: the bell toggles it; a click elsewhere, Esc or moving to another screen closes it
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  useEffect(() => setDrawerOpen(false), [pathname, yearId]);
  useEffect(() => {
    if (!drawerOpen) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!drawer.current?.contains(t) && !bell.current?.contains(t)) setDrawerOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [drawerOpen]);
  const selectCls = "mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <button
            aria-expanded={menuOpen}
            aria-controls="sidebar"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-sm hover:bg-slate-100 md:hidden"
          >
            <Menu className="h-4 w-4" aria-hidden /> 메뉴
          </button>
          <h1 className="text-lg font-semibold text-slate-900">CampusFlow</h1>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {/* What I may do in the selected year: my roles (concurrent office shows each), and why it is read-only */}
          <ul aria-label="내 역할" className="flex min-w-0 flex-wrap justify-end gap-1">
            {myRoles.map((r) => (
              <li key={r.id} className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                <span className="font-medium text-slate-900">{r.name}</span> {permissionLabel(r)}
              </li>
            ))}
          </ul>
          {readOnlyReason && (
            <span className="shrink-0 rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
              읽기 전용 · {READ_ONLY_LABELS[readOnlyReason]}
            </span>
          )}
          {/* Today the work waiting for me; the notification list of step 4 joins the same drawer */}
          <button
            ref={bell}
            type="button"
            aria-label={pending > 0 ? `알림 ${pending}건` : "알림"}
            aria-expanded={drawerOpen}
            aria-controls="notifications"
            onClick={() => setDrawerOpen((v) => !v)}
            className={`relative shrink-0 rounded-md p-2 text-slate-600 hover:bg-slate-100 ${drawerOpen ? "bg-slate-100" : ""}`}
          >
            <Bell className="h-5 w-5" aria-hidden />
            {pending > 0 && (
              <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1.5 text-xs text-white">{pending}</span>
            )}
          </button>
        </div>
      </header>
      <div className="md:flex">
        <aside
          id="sidebar"
          className={`${menuOpen ? "block" : "hidden"} w-full space-y-4 border-r border-slate-200 bg-white p-4 md:block md:w-64 md:shrink-0`}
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
            {NAV.map(({ to, label, end }) => (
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
          <div className="space-y-1 border-t border-slate-100 pt-3 text-sm text-slate-600">
            <p className="break-all">{email}</p>
            <button onClick={onSignOut} className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-slate-100">
              <LogOut className="h-4 w-4" aria-hidden /> 로그아웃
            </button>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6">
          <Outlet />
          {/* Always mounted so the upload queue and open editors survive visits to other menus */}
          <div hidden={!onReceipts}>
            <ReceiptsPage visible={onReceipts} />
          </div>
        </main>
      </div>
      {drawerOpen && (
        <aside
          ref={drawer}
          id="notifications"
          aria-label="알림"
          onClick={(e) => (e.target as Element).closest("a") && setDrawerOpen(false)} // also when the link is this very page
          className="fixed bottom-0 right-0 top-14 z-20 w-96 max-w-full overflow-y-auto border-l border-slate-200 bg-white p-4 shadow-lg"
        >
          {/* Mounted on open, so it loads fresh each time; a ledger write while open reloads it too */}
          <InboxPage key={writes} ctx={ctx} />
        </aside>
      )}
      <Toast />
    </div>
  );
}
