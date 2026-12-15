import { render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { makeCtx } from "../test/orgFixtures";
import App from "../App";

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "u1", email: "me@x.kr" } }, loading: false, notice: null, signIn: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("../hooks/useOrgContext", () => ({ useOrgContext: () => makeCtx() }));
vi.mock("../components/Layout", () => ({ default: () => <Outlet /> }));
// Each screen is a stub that says which one it is (the screens have their own tests)
const { stub } = vi.hoisted(() => ({ stub: (name: string) => ({ default: () => <p>{`화면:${name}`}</p> }) }));
vi.mock("../pages/DashboardPage", () => stub("대시보드"));
vi.mock("../pages/LedgerListPage", () => stub("장부"));
vi.mock("../pages/TransactionFormPage", () => stub("거래 작성"));
vi.mock("../pages/TransactionDetailPage", () => stub("거래 상세"));
vi.mock("../pages/InboxPage", () => stub("승인 요청"));
vi.mock("../pages/StudentsPage", () => stub("학생 명단"));
vi.mock("../pages/BankPage", () => stub("은행 대조"));
vi.mock("../pages/FeesPage", () => stub("회비 설정"));
vi.mock("../pages/SettingsPage", () => ({
  default: () => {
    const { hash } = useLocation();
    return <p>{`화면:설정${hash}`}</p>;
  },
}));

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe("App 라우트", () => {
  it.each([
    ["/ledger/bank", "화면:은행 대조"], // a fixed segment wins over /ledger/:id
    ["/ledger/fees", "화면:회비 설정"],
    ["/ledger/new", "화면:거래 작성"],
    ["/ledger/12", "화면:거래 상세"],
    ["/ledger", "화면:장부"],
    ["/students", "화면:학생 명단"],
    ["/inbox", "화면:승인 요청"],
  ])("%s → %s", (path, text) => {
    at(path);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    ["/bank", "화면:은행 대조"],
    ["/officers", "화면:설정#officers"],
  ])("옛 주소 %s 는 %s 로 간다", (path, text) => {
    at(path);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
