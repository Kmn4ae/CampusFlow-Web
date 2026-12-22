import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Link, MemoryRouter, Outlet, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { makeCtx } from "../test/orgFixtures";
import App from "../App";
import ErrorBoundary from "../components/ErrorBoundary";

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
vi.mock("../components/Layout", () => ({
  default: () => (
    <>
      <p>틀</p>
      <Link to="/ledger/closing">느린 화면</Link>
      <Outlet />
    </>
  ),
}));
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
vi.mock("../pages/EventsPage", () => stub("행사"));
// Its chunk arrives only when the test says so
const slow = vi.hoisted(() => {
  let open = () => {};
  const arrived = new Promise<void>((done) => (open = done));
  return { arrived, open: () => open() };
});
vi.mock("../pages/ClosingWizardPage", async () => {
  await slow.arrived;
  return stub("연도 마감");
});
vi.mock("../pages/SettlementPage", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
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
  ])("%s → %s", async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it.each([
    ["/bank", "화면:은행 대조"],
    ["/officers", "화면:설정#officers"],
    ["/receipts", "화면:대시보드"], // the screen is gone
  ])("옛 주소 %s 는 %s 로 간다", async (path, text) => {
    at(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("조직이 바뀌면 은행 대조 화면은 새로 시작한다(읽어 둔 미리보기가 다른 학과로 저장되지 않게)", async () => {
    current.orgId = 1;
    const { rerender } = at("/ledger/bank");
    await userEvent.type(await screen.findByLabelText("미리보기 상태"), "abc");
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

describe("화면을 따로 내려받는 동안과 실패", () => {
  it("받는 동안 메뉴는 그대로 두고 본문에만 안내를 보인다", async () => {
    at("/ledger/events");
    expect(screen.getByText("틀")).toBeInTheDocument();
    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();
    expect(await screen.findByText("화면:행사")).toBeInTheDocument();
    expect(screen.queryByText("불러오는 중…")).toBeNull();
  });

  it("다른 화면으로 옮길 때는 새 화면을 받을 때까지 보던 화면을 그대로 둔다", async () => {
    at("/ledger");
    await screen.findByText("화면:장부");
    await userEvent.click(screen.getByRole("link", { name: "느린 화면" }));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText("화면:장부")).toBeInTheDocument();
    expect(screen.queryByText("불러오는 중…")).toBeNull();
    act(() => slow.open());
    expect(await screen.findByText("화면:연도 마감")).toBeInTheDocument();
    expect(screen.queryByText("화면:장부")).toBeNull();
  });

  it("받지 못하면(배포로 바뀐 파일) 흰 화면이 아니라 새로고침 안내가 나온다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the caught error
    render(
      <ErrorBoundary>
        <MemoryRouter initialEntries={["/ledger/settlement"]}>
          <App />
        </MemoryRouter>
      </ErrorBoundary>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("화면을 표시하지 못했습니다.");
    expect(screen.getByRole("button", { name: "새로고침" })).toBeInTheDocument();
  });
});
