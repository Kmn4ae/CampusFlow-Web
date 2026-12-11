import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router";
import { Menu, LogOut } from "lucide-react";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../lib/db/ledger";
import ReceiptsPage from "../pages/ReceiptsPage";
import Toast from "./Toast";
import { READ_ONLY_LABELS, type OrgContextValue } from "../types/org";

const NAV = [
  { to: "/", label: "대시보드", end: true },
  { to: "/ledger", label: "장부" },
  { to: "/inbox", label: "승인함" },
  { to: "/officers", label: "임원" },
  { to: "/settings", label: "설정" },
  { to: "/receipts", label: "영수증(임시)" },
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
  const { organizations, organization, years, year, readOnlyReason } = ctx;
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
  const selectCls = "mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm";

  return (
    <div className="min-h-screen md:flex">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
        <span className="font-semibold text-slate-900">CampusFlow</span>
        <button
          aria-expanded={menuOpen}
          aria-controls="sidebar"
          onClick={() => setMenuOpen((v) => !v)}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-sm hover:bg-slate-100"
        >
          <Menu className="h-4 w-4" aria-hidden /> 메뉴
        </button>
      </div>
      <aside
        id="sidebar"
        className={`${menuOpen ? "block" : "hidden"} w-full space-y-4 border-r border-slate-200 bg-white p-4 md:block md:w-64 md:shrink-0`}
      >
        <h1 className="hidden text-lg font-semibold text-slate-900 md:block">CampusFlow</h1>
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
        {readOnlyReason && (
          <span className="inline-block rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
            읽기 전용 · {READ_ONLY_LABELS[readOnlyReason]}
          </span>
        )}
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
      <Toast />
    </div>
  );
}
