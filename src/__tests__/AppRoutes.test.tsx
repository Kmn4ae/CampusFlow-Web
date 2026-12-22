import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Outlet, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { makeCtx } from "../test/orgFixtures";
import App from "../App";

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "u1", email: "me@x.kr" } }, loading: false, notice: null, signIn: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
}));
const current = vi.hoisted(() => ({ orgId: 1 }));
vi.mock("../hooks/useOrgContext", () => ({
  useOrgContext: () => {
    const ctx = makeCtx();
    return { ...ctx, organization: { ...ctx.organization!, id: current.orgId } };
  },
}));
vi.mock("../components/Layout", () => ({ default: () => <Outlet /> }));
// Each screen is a stub that says which one it is (the screens have their own tests)
const { stub } = vi.hoisted(() => ({ stub: (name: string) => ({ default: () => <p>{`화면:${name}`}</p> }) }));
vi.mock("../pages/DashboardPage", () => stub("대시보드"));
vi.mock("../pages/LedgerListPage", () => stub("장부"));
vi.mock("../pages/TransactionFormPage", () => stub("거래 작성"));
vi.mock("../pages/TransactionDetailPage", () => stub("거래 상세"));
vi.mock("../pages/InboxPage", () => stub("승인 요청"));
vi.mock("../pages/StudentsPage", () => stub("학생 명단"));
// Stateful: what was typed survives only while the same instance stays mounted
vi.mock("../pages/BankPage", () => ({
  default: () => {
    const [v, setV] = useState("");
    return (
      <>
        <p>화면:은행 대조</p>
        <input aria-label="미리보기 상태" value={v} onChange={(e) => setV(e.target.value)} />
      </>
    );
  },
}));
vi.mock("../pages/FeesPage", () => stub("회비 설정"));
vi.mock("../pages/BudgetPage", () => stub("예산"));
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
    ["/ledger/budget", "화면:예산"],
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
    ["/receipts", "화면:대시보드"], // the screen is gone
  ])("옛 주소 %s 는 %s 로 간다", (path, text) => {
    at(path);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("조직이 바뀌면 은행 대조 화면은 새로 시작한다(읽어 둔 미리보기가 다른 학과로 저장되지 않게)", async () => {
    current.orgId = 1;
    const { rerender } = at("/ledger/bank");
    await userEvent.type(screen.getByLabelText("미리보기 상태"), "abc");
    expect(screen.getByLabelText("미리보기 상태")).toHaveValue("abc");
    current.orgId = 2;
    rerender(
      <MemoryRouter initialEntries={["/ledger/bank"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("미리보기 상태")).toHaveValue("");
    current.orgId = 1;
  });
});
