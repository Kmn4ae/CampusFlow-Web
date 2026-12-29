import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countEvidenceNeeded, listBankRows } from "../../lib/db/bank";
import { listBudgetLines, listBudgets } from "../../lib/db/budget";
import { listClosings } from "../../lib/db/closing";
import { listYearOfficers } from "../../lib/db/org";
import type { Budget, BudgetLine } from "../../types/budget";
import type { FiscalYearClosing } from "../../types/closing";
import { LEDGER_CHANGED, listCategories, listEvents, listMyRejected, listTransactions, loadFeeData, myInbox, myRequestInbox } from "../../lib/db/ledger";
import { allowMotion } from "../../test/motion";
import { makeCtx, officer, org, role, year } from "../../test/orgFixtures";
import type { BankRow } from "../../types/bank";
import type { ChangeRequest, Transaction } from "../../types/ledger";
import type { OrgContextValue } from "../../types/org";
import Layout from "../Layout";
import { confirmDialog } from "../ui/ConfirmDialog";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/bank");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/budget");
vi.mock("../../lib/db/org");

beforeEach(() => {
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
  vi.mocked(listMyRejected).mockReset().mockResolvedValue([]);
  vi.mocked(listBudgets).mockReset().mockResolvedValue({ budgets: [], names: new Map() });
  vi.mocked(listBudgetLines).mockReset().mockResolvedValue([]);
  vi.mocked(listYearOfficers).mockReset().mockResolvedValue([]);
  vi.mocked(countEvidenceNeeded).mockReset().mockResolvedValue(0);
  vi.mocked(listBankRows).mockReset();
  vi.mocked(listTransactions).mockReset();
  vi.mocked(loadFeeData).mockReset();
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(listEvents).mockResolvedValue([]);
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names: new Map() });
});

const waiting = (id: number) =>
  ({ id, kind: "expense", summary: `회의 간식 ${id}`, amount: 1000, occurred_on: "2026-04-01", status: "confirming" }) as Transaction;

const layout = (ctx: OrgContextValue, path = "/", onSignOut = vi.fn()) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route element={<Layout ctx={ctx} email="me@x.kr" onSignOut={onSignOut} />}>
        <Route index element={<p>대시보드 본문</p>} />
        <Route path="ledger" element={<p>장부 목록 본문</p>} />
        <Route path="ledger/:id" element={<p>장부 본문</p>} />
        <Route path="settings" element={<p>설정 본문</p>} />
        <Route path="inbox" element={<p>승인 요청 본문</p>} />
        <Route path="ledger/bank" element={<p>은행 대조 본문</p>} />
        <Route path="ledger/closing" element={<p>마감 본문</p>} />
      </Route>
    </Routes>
  </MemoryRouter>
);

function renderLayout(ctx: OrgContextValue, path = "/") {
  const onSignOut = vi.fn();
  render(layout(ctx, path, onSignOut));
  return onSignOut;
}

describe("Layout", () => {
  it("메뉴로 라우트를 이동하고, 이메일·로그아웃은 프로필을 열어야 보인다", async () => {
    const onSignOut = renderLayout(makeCtx());
    expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "설정" }));
    expect(screen.getByText("설정 본문")).toBeInTheDocument();
    expect(screen.queryByText("me@x.kr")).toBeNull();
    expect(screen.queryByRole("button", { name: /로그아웃/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    expect(screen.getByText("me@x.kr")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /로그아웃/ }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("첫 Tab은 메뉴를 건너뛰고 본문으로 가는 링크다", async () => {
    renderLayout(makeCtx());
    await userEvent.tab();
    const skip = screen.getByRole("link", { name: "본문으로 건너뛰기" });
    expect(skip).toHaveFocus();
    expect(document.querySelector(skip.getAttribute("href")!)).toBe(screen.getByRole("main"));
  });

  const menuItems = () => within(screen.getByRole("navigation")).getAllByRole("link");

  it("메뉴를 묶음 순서대로 보여준다", () => {
    renderLayout(makeCtx());
    expect(menuItems().map((a) => a.textContent)).toEqual([
      "대시보드", "승인 요청", "장부", "은행 대조", "예산", "회비 설정", "행사", "학생 명단", "결산", "연도 마감", "설정",
    ]);
    expect(menuItems().map((a) => a.getAttribute("href"))).toEqual([
      "/", "/inbox", "/ledger", "/ledger/bank", "/ledger/budget", "/ledger/fees", "/ledger/events", "/students",
      "/ledger/settlement", "/ledger/closing", "/settings",
    ]);
    const groups = within(screen.getByRole("navigation")).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["자금 · 장부", "회비 · 행사", "결산 · 인수인계"]);
    expect(within(groups[1]).getAllByRole("link").map((a) => a.textContent)).toEqual(["회비 설정", "행사", "학생 명단"]);
  });

  it.each([
    ["/", "대시보드"],
    ["/ledger", "장부"],
    ["/ledger/5", "장부"],
    ["/ledger/new", "장부"],
    ["/ledger/bank", "은행 대조"],
    ["/ledger/closing", "연도 마감"],
    ["/settings", "설정"],
  ])("%s 에서는 %s 하나만 활성이다", (path, label) => {
    renderLayout(makeCtx(), path);
    expect(menuItems().filter((a) => a.getAttribute("aria-current")).map((a) => a.textContent)).toEqual([label]);
  });

  it("명단을 읽을 수 없는 지난 임원에게는 학생 명단·은행 대조·회비 설정 메뉴가 없고 증빙 필요를 세지도 않는다", () => {
    renderLayout(makeCtx({ canReadRoster: false }), "/ledger/bank");
    expect(menuItems().map((a) => a.textContent)).toEqual(["대시보드", "승인 요청", "장부", "예산", "행사", "결산", "연도 마감", "설정"]);
    // The address is still the hidden 은행 대조: 장부 must not claim it
    expect(menuItems().filter((a) => a.getAttribute("aria-current"))).toEqual([]);
    expect(countEvidenceNeeded).not.toHaveBeenCalled();
  });

  it("은행 대조 메뉴는 증빙 필요와 입금 확인 필요를 합한 건수를 보인다", async () => {
    vi.mocked(countEvidenceNeeded).mockResolvedValue(4);
    vi.mocked(listBankRows).mockResolvedValue([{ id: 1, counterparty: "홍길동", remit_memo: "", in_amount: 30000, out_amount: 0, occurred_at: "2026-06-16T01:00:00+00:00", transaction_id: null } as BankRow]);
    vi.mocked(listTransactions).mockResolvedValue([]);
    vi.mocked(loadFeeData).mockResolvedValue({ students: [{ id: 1, org_id: 1, name: "홍길동", student_no: "2024000001", status: "enrolled", cohort: 2024, created_at: "", updated_at: "", entry_type: "regular" }], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: /^은행 대조\s*확인할 항목 5건$/ })).toHaveAttribute("href", "/ledger/bank");
  });

  it("종 배지는 승인 요청과 증빙 필요의 합이고, 메뉴에는 승인 요청 배지만 있다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(4);
    renderLayout(makeCtx());
    expect(await screen.findByRole("button", { name: "알림 5건" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "승인 요청1" })).toBeInTheDocument();
    expect(countEvidenceNeeded).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
  });

  it("증빙 필요 건수를 못 읽으면 그 줄만 빠지고 승인 요청은 그대로다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(countEvidenceNeeded).mockRejectedValue(new Error("x"));
    renderLayout(makeCtx());
    await waitFor(() => expect(countEvidenceNeeded).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "알림 1건" })).toBeInTheDocument();
  });

  it("승인 요청 메뉴에 거래와 변경 요청의 합을 배지로 보여준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(myRequestInbox).mockResolvedValue([{ id: 2 } as ChangeRequest, { id: 3 } as ChangeRequest]);
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: "승인 요청3" })).toBeInTheDocument();
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("장부 쓰기가 끝나면 같은 화면에서도 배지를 다시 센다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(myRequestInbox).mockResolvedValue([]);
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: "승인 요청1" })).toBeInTheDocument();
    vi.mocked(myInbox).mockResolvedValue([]);
    act(() => {
      window.dispatchEvent(new Event(LEDGER_CHANGED));
    });
    expect(await screen.findByRole("link", { name: "승인 요청" })).toBeInTheDocument();
  });

  it("화면을 옮겨 다녀도 배지는 다시 세지 않고, 탭이 다시 보일 때만 다시 센다", async () => {
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalledTimes(1));
    expect(myRequestInbox).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("link", { name: "설정" }));
    await userEvent.click(screen.getByRole("link", { name: "대시보드" }));
    expect(myInbox).toHaveBeenCalledTimes(1);
    expect(myRequestInbox).toHaveBeenCalledTimes(1);
    expect(countEvidenceNeeded).toHaveBeenCalledTimes(1);
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await new Promise((r) => setTimeout(r, 350));
    expect(myInbox).toHaveBeenCalledTimes(1); // hiding the tab changes nothing
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByRole("link", { name: "승인 요청1" })).toBeInTheDocument();
    expect(myInbox).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
  });

  it("건수 조회가 실패하면 배지가 없다", async () => {
    vi.mocked(myInbox).mockRejectedValue(new Error("x"));
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "승인 요청" })).toBeInTheDocument();
  });

  it("회계연도 select는 ctx.years 순서·라벨을 따르고 변경을 알린다", async () => {
    const ctx = makeCtx();
    renderLayout(ctx);
    const opts = screen.getAllByRole("option").map((o) => o.textContent);
    expect(opts).toEqual(["2026년도 · 도약", "2025년도"]);
    await userEvent.selectOptions(screen.getByLabelText("회계연도"), "1");
    expect(ctx.selectYear).toHaveBeenCalledWith(1);
  });

  it("조직 관리 링크는 운영자에게만 있다", () => {
    renderLayout(makeCtx({ isOperator: true }));
    expect(screen.getByRole("link", { name: "조직 관리" })).toHaveAttribute("href", "/organizations");
    cleanup();
    renderLayout(makeCtx());
    expect(screen.queryByRole("link", { name: "조직 관리" })).toBeNull();
    expect(screen.getByRole("link", { name: "설정" })).toBeInTheDocument();
  });

  it("조직이 2개 이상일 때만 조직 select를 보여준다", () => {
    renderLayout(makeCtx());
    expect(screen.queryByLabelText("조직")).toBeNull();
  });

  it("조직이 2개 이상이면 조직 select를 보여준다", async () => {
    const ctx = makeCtx({ organizations: [org, { ...org, id: 2, name: "수학과" }] });
    renderLayout(ctx);
    await userEvent.selectOptions(screen.getByLabelText("조직"), "2");
    expect(ctx.selectOrganization).toHaveBeenCalledWith(2);
  });

  it.each([
    ["pending", "읽기 전용 · 인계 대기"],
    ["closed", "읽기 전용 · 마감됨"],
    ["not_member", "읽기 전용 · 이전 연도 열람"],
  ] as const)("읽기 전용 배지: %s", (reason, text) => {
    renderLayout(makeCtx({ readOnlyReason: reason }));
    expect(screen.getByText("읽기 전용")).toHaveTextContent(text);
  });

  it("읽기 전용 사유가 없으면 배지가 없다", () => {
    renderLayout(makeCtx());
    expect(screen.queryByText(/읽기 전용/)).toBeNull();
  });

  it("모바일 메뉴는 톱 바 아래에 떠서 열리고, 버튼·바깥 누르기·Esc·메뉴 선택으로 닫힌다", async () => {
    renderLayout(makeCtx());
    const toggle = screen.getByRole("button", { name: "메뉴" });
    // In the flow of the page it would open at the top of the document, out of sight of whoever has scrolled down
    expect(document.getElementById("sidebar")).toHaveClass("max-md:fixed", "max-md:top-14");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    for (const close of [
      () => userEvent.click(toggle),
      () => userEvent.click(screen.getByText("대시보드 본문")),
      () => userEvent.click(document.querySelector("header")!), // the bare part of the top bar
      () => userEvent.click(document.getElementById("notifications")!.previousElementSibling!),
      () => userEvent.keyboard("{Escape}"),
      () => userEvent.click(screen.getByRole("link", { name: "대시보드" })), // the screen it is already on
    ]) {
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      await close();
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    }
    await userEvent.click(toggle);
    await userEvent.selectOptions(screen.getByLabelText("회계연도"), "1"); // using what is inside keeps it
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(toggle).toHaveFocus();
  });

  it("모바일 메뉴에는 키보드로도 들어간다: 톱 바를 지나는 동안 열려 있고, 본문으로 나가면 닫힌다", async () => {
    renderLayout(makeCtx());
    const toggle = screen.getByRole("button", { name: "메뉴" });
    await userEvent.click(toggle);
    for (const next of [screen.getByRole("link", { name: /CampusFlow/ }), screen.getByRole("button", { name: "알림" }), screen.getByRole("button", { name: "내 정보" }), screen.getByLabelText("회계연도")]) {
      await userEvent.tab();
      expect(next).toHaveFocus();
      expect(toggle).toHaveAttribute("aria-expanded", "true");
    }
    fireEvent.focusIn(screen.getByText("대시보드 본문"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("뒤로 가기로 화면이 바뀌어도 열린 메뉴는 닫힌다", async () => {
    let go!: NavigateFunction;
    const Page = () => ((go = useNavigate()), null);
    render(
      <MemoryRouter initialEntries={["/ledger", "/"]}>
        <Routes>
          <Route element={<Layout ctx={makeCtx()} email="me@x.kr" onSignOut={vi.fn()} />}>
            <Route path="*" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const toggle = screen.getByRole("button", { name: "메뉴" });
    await userEvent.click(toggle);
    act(() => void go(-1));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
  });

  it("모바일 메뉴에서 연도를 바꿔도 메뉴는 열려 있다(초점이 있는 연도 선택이 사라지지 않게)", async () => {
    const ctx = makeCtx();
    const { rerender } = render(layout(ctx));
    const toggle = screen.getByRole("button", { name: "메뉴" });
    await userEvent.click(toggle);
    rerender(layout({ ...ctx, year: ctx.years[1] }));
    expect(screen.getByLabelText("회계연도")).toHaveValue("1");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // The other panels are about the year that was on screen
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    rerender(layout(ctx));
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
  });

  it("톱 바에 로고 하나와 '나의 역할'(겸직이면 모두)을 보여준다", () => {
    renderLayout(makeCtx({ myRoles: [role(2, "학회장", { can_approve: true }), role(1, "총무", { can_confirm: true })] }));
    expect(screen.getAllByText("CampusFlow")).toHaveLength(1);
    // The "나의 역할 :" prefix hides on a phone (hidden sm:inline) so the office names themselves are never cut off
    const label = screen.getByText("학회장 · 총무", { exact: false });
    expect(label).toHaveTextContent("나의 역할 : 학회장 · 총무");
    expect(within(label).getByText("나의 역할 :")).toHaveClass("hidden", "sm:inline");
  });

  it("역할이 없으면 역할 문구 없이 읽기 전용 배지만 보인다", () => {
    renderLayout(makeCtx({ myRoles: [], readOnlyReason: "not_member" }));
    expect(screen.queryByText(/나의 역할/)).toBeNull();
    expect(screen.getByText("읽기 전용")).toHaveTextContent("읽기 전용 · 이전 연도 열람");
  });

  it("로고를 누르면 대시보드로 가고 열린 메뉴·패널을 닫는다", async () => {
    renderLayout(makeCtx(), "/settings");
    await userEvent.click(screen.getByRole("button", { name: /메뉴/ }));
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    await userEvent.click(screen.getByRole("link", { name: "CampusFlow" }));
    expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /메뉴/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
  });

  it("프로필은 이메일·조직·연도·역할과 권한을 보여준다", async () => {
    renderLayout(makeCtx());
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    const pop = within(screen.getByRole("dialog", { name: "내 정보" }));
    expect(pop.getByText("me@x.kr")).toBeInTheDocument();
    expect(pop.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(pop.getByText("2026년도 · 도약")).toBeInTheDocument();
    expect(pop.getByText("총무").closest("li")).toHaveTextContent("총무 (확인)");
  });

  it("역할이 없으면 프로필에 열람 전용으로 보여준다", async () => {
    renderLayout(makeCtx({ myRoles: [], readOnlyReason: "not_member" }));
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    expect(within(screen.getByRole("dialog", { name: "내 정보" })).getByText("열람 전용")).toBeInTheDocument();
  });

  it("프로필과 알림 서랍은 하나만 열리고, 프로필은 바깥 클릭·Esc로 닫힌다", async () => {
    renderLayout(makeCtx());
    const me = screen.getByRole("button", { name: "내 정보" });
    await userEvent.click(me);
    await userEvent.click(screen.getByRole("button", { name: "알림" }));
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "알림" })).toBeInTheDocument();
    await userEvent.click(me);
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
    await userEvent.click(within(screen.getByRole("dialog", { name: "내 정보" })).getByText("me@x.kr"));
    expect(screen.getByRole("dialog", { name: "내 정보" })).toBeInTheDocument(); // a click inside keeps it
    await userEvent.click(screen.getByText("대시보드 본문"));
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
    await userEvent.click(me);
    act(() => screen.getByRole("button", { name: "로그아웃" }).focus());
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
    expect(me).toHaveFocus(); // not lost with the button it was on
  });

  it("서랍은 요약만 보여준다: 승인 요청 대기(거래·변경 요청 수)와 증빙 필요, 목록은 읽지 않는다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1), waiting(2)]);
    vi.mocked(myRequestInbox).mockResolvedValue([{ id: 3 } as ChangeRequest]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(4);
    renderLayout(makeCtx());
    const bell = await screen.findByRole("button", { name: "알림 7건" });
    const drawer = document.getElementById("notifications")!;
    expect(drawer).toHaveAttribute("aria-hidden", "true");
    expect(drawer).toHaveAttribute("inert");
    await userEvent.click(bell);
    expect(bell).toHaveAttribute("aria-expanded", "true");
    expect(drawer).toHaveAttribute("aria-hidden", "false");
    expect(drawer).not.toHaveAttribute("inert");
    const inbox = within(drawer).getByRole("link", { name: "승인 요청 대기 3건 (거래 2건 · 변경 요청 1건)" });
    expect(inbox).toHaveAttribute("href", "/inbox");
    expect(within(drawer).getByRole("link", { name: "증빙 필요 4건" })).toHaveAttribute("href", "/ledger/bank");
    expect(within(drawer).queryByText(/회의 간식/)).toBeNull(); // no inbox list in the drawer
    expect(listCategories).not.toHaveBeenCalled();
    await userEvent.click(bell);
    expect(drawer).toHaveAttribute("aria-hidden", "true");
  });

  it("입금 확인 필요는 종 배지에 더해지고 서랍에 한 줄로 나온다; 명단을 못 읽거나 쓸 수 없는 연도면 세지 않는다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    vi.mocked(listBankRows).mockResolvedValue([{ id: 1, counterparty: "홍길동", remit_memo: "", in_amount: 30000, out_amount: 0, occurred_at: "2026-06-16T01:00:00+00:00", transaction_id: null } as BankRow]);
    vi.mocked(listTransactions).mockResolvedValue([]);
    vi.mocked(loadFeeData).mockResolvedValue({ students: [{ id: 1, org_id: 1, name: "홍길동", student_no: "2024000001", status: "enrolled", cohort: 2024, created_at: "", updated_at: "", entry_type: "regular" }], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
    renderLayout(makeCtx());
    const bell = await screen.findByRole("button", { name: "알림 2건" });
    await userEvent.click(bell);
    const drawer = document.getElementById("notifications")!;
    expect(within(drawer).getByRole("link", { name: "입금 확인 필요 1건" })).toHaveAttribute("href", "/ledger/bank");
    expect(listBankRows).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
  });

  it("명단을 읽을 수 없거나 쓸 수 없는 연도에서는 입금 확인 필요를 세지 않는다", async () => {
    for (const ctx of [makeCtx({ canReadRoster: false }), makeCtx({ readOnlyReason: "closed" })]) {
      renderLayout(ctx);
      await waitFor(() => expect(myInbox).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 300)); // the count waits 250ms before it loads
      cleanup();
    }
    expect(listBankRows).not.toHaveBeenCalled();
  });

  it("서랍에 알릴 것이 없으면 안내만 보인다", async () => {
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "알림" }));
    const drawer = screen.getByRole("complementary", { name: "알림" });
    expect(within(drawer).getByText("확인할 알림이 없습니다.")).toBeInTheDocument();
    expect(within(drawer).queryByRole("link")).toBeNull();
  });

  it("한쪽만 있으면 그 줄만 보인다: 증빙 필요 없이 승인 요청만 / 명단을 못 읽으면 증빙 줄 없음", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(2);
    renderLayout(makeCtx({ canReadRoster: false }));
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    const drawer = screen.getByRole("complementary", { name: "알림" });
    expect(within(drawer).getByRole("link", { name: /승인 요청 대기 1건/ })).toBeInTheDocument();
    expect(within(drawer).queryByText(/증빙 필요/)).toBeNull();
  });

  describe("반려된 내 거래와 승인할 예산", () => {
    const treasurer = role(1, "총무", { can_confirm: true });
    const president = role(2, "학회장", { can_approve: true });
    const vice = role(3, "부학회장", { can_proxy_approve: true });
    const roles = [treasurer, president, vice];
    const officers = [officer(1, treasurer, "김총무"), officer(2, president, "이학회장"), officer(3, vice, "박부학회장")];
    const as = (n: 1 | 2 | 3, over: Partial<OrgContextValue> = {}) => makeCtx({ userId: `u${n}`, roles, myRoles: [roles[n - 1]], ...over });
    const drafted = (status: Budget["status"] = "draft") => {
      vi.mocked(listBudgets).mockResolvedValue({ budgets: [{ id: 5, status } as Budget], names: new Map() });
      vi.mocked(listBudgetLines).mockResolvedValue([{ id: 1 } as BudgetLine]);
      vi.mocked(listYearOfficers).mockResolvedValue(officers);
    };
    const drawer = () => within(document.getElementById("notifications")!);
    const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

    it("종 숫자는 서랍에 적힌 건수의 합이고, 누르면 바로 그 거래와 예산 편성으로 간다", async () => {
      vi.mocked(myInbox).mockResolvedValue([waiting(1), waiting(2)]);
      vi.mocked(myRequestInbox).mockResolvedValue([{ id: 3 } as ChangeRequest]);
      vi.mocked(countEvidenceNeeded).mockResolvedValue(4);
      vi.mocked(listMyRejected).mockResolvedValue([5]);
      drafted();
      renderLayout(as(2));
      await userEvent.click(await screen.findByRole("button", { name: "알림 9건" }));
      const links = drawer().getAllByRole("link");
      expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["승인 요청 대기 3건 (거래 2건 · 변경 요청 1건)", "/inbox"],
        ["반려된 내 거래 1건", "/ledger/5"],
        ["임시 예산 승인 대기 1건", "/ledger/budget#edit"],
        ["증빙 필요 4건", "/ledger/bank"],
      ]);
      expect(links.map((a) => Number(/(\d+)건/.exec(a.textContent)![1])).reduce((a, b) => a + b)).toBe(9);
      expect(listMyRejected).toHaveBeenCalledWith(2, "u2");
      expect(screen.getByRole("link", { name: "승인 요청3" })).toBeInTheDocument(); // the menu counts only what I sign
      await userEvent.click(links[1]);
      expect(screen.getByText("장부 본문")).toBeInTheDocument();
    });

    it("여러 건이 반려됐으면 내 반려 거래만 거른 장부로 간다", async () => {
      vi.mocked(listMyRejected).mockResolvedValue([5, 8, 9]);
      renderLayout(as(1));
      await screen.findByRole("button", { name: "알림 3건" });
      expect(document.querySelector("#notifications a")).toHaveAttribute("href", "/ledger?status=rejected&mine=1");
    });

    it("예산은 지금 승인할 수 있는 사람에게만: 총무에게도, 학회장이 있는 부학회장에게도 없고, 학회장이 공석이면 부학회장에게 있다", async () => {
      drafted();
      renderLayout(as(1));
      await settle();
      expect(listBudgets).not.toHaveBeenCalled(); // nobody who cannot approve asks
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
      cleanup();
      renderLayout(as(3));
      await waitFor(() => expect(listYearOfficers).toHaveBeenCalled());
      await settle();
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
      cleanup();
      vi.mocked(listYearOfficers).mockResolvedValue([officers[0], officer(2, president, "이학회장", { status: "revoked" }), officers[2]]);
      renderLayout(as(3));
      expect(await screen.findByRole("button", { name: "알림 1건" })).toBeInTheDocument();
    });

    it("줄이 없는 초안과 이미 승인된 예산은 알리지 않는다", async () => {
      drafted();
      vi.mocked(listBudgetLines).mockResolvedValue([]);
      renderLayout(as(2));
      await waitFor(() => expect(listBudgetLines).toHaveBeenCalledWith(5));
      await settle();
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
      cleanup();
      drafted("approved");
      renderLayout(as(2));
      await waitFor(() => expect(listBudgets).toHaveBeenCalled());
      await settle();
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
    });

    it("마감 요청 중에는 예산을 승인할 수 없으므로 알리지 않는다", async () => {
      vi.mocked(listMyRejected).mockResolvedValue([5]);
      vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 9, status: "requested" } as FiscalYearClosing], names: new Map() });
      drafted();
      renderLayout(as(2));
      await waitFor(() => expect(listYearOfficers).toHaveBeenCalled());
      await settle();
      expect(screen.getByRole("button", { name: "알림 1건" })).toBeInTheDocument(); // only the rejected row
    });

    it("읽기 전용 연도에서는 어느 쪽도 묻지 않는다", async () => {
      vi.mocked(listMyRejected).mockResolvedValue([5]);
      drafted();
      renderLayout(as(2, { readOnlyReason: "closed" }));
      await settle();
      expect(listMyRejected).not.toHaveBeenCalled();
      expect(listBudgets).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
    });

    it("쓰기가 끝나면 다시 세고, 읽지 못한 줄만 빠진다", async () => {
      vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
      vi.mocked(listMyRejected).mockResolvedValue([5]);
      drafted();
      renderLayout(as(2));
      await screen.findByRole("button", { name: "알림 3건" });
      vi.mocked(listMyRejected).mockResolvedValue([]); // submitted again
      vi.mocked(listBudgets).mockRejectedValue(new Error("x"));
      window.dispatchEvent(new Event(LEDGER_CHANGED));
      expect(await screen.findByRole("button", { name: "알림 1건" })).toBeInTheDocument();
    });

    it("연도를 바꾸면 앞 연도의 건수를 보이지 않는다", async () => {
      vi.mocked(listMyRejected).mockResolvedValueOnce([5]).mockReturnValue(new Promise(() => {}));
      vi.mocked(listBudgets).mockResolvedValueOnce({ budgets: [{ id: 5, status: "draft" } as Budget], names: new Map() }).mockReturnValue(new Promise(() => {}));
      vi.mocked(listBudgetLines).mockResolvedValue([{ id: 1 } as BudgetLine]);
      vi.mocked(listYearOfficers).mockResolvedValue(officers);
      const { rerender } = render(layout(as(2)));
      await screen.findByRole("button", { name: "알림 2건" });
      rerender(layout(as(2, { year: year(3, 2027) })));
      expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
    });
  });

  it("서랍은 바깥을 누르거나 Esc를 누르면 닫히고, 안을 눌러도 열려 있다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    const drawer = screen.getByRole("complementary", { name: "알림" });
    await userEvent.click(within(drawer).getByRole("list"));
    expect(screen.getByRole("complementary", { name: "알림" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("대시보드 본문"));
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "알림 1건" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("서랍을 열면 닫기 버튼으로 초점이 가고, 닫기 버튼·Esc로 닫으면 종으로 돌아온다", async () => {
    renderLayout(makeCtx());
    const bell = screen.getByRole("button", { name: "알림" });
    for (const close of [() => userEvent.click(screen.getByRole("button", { name: "알림 서랍 닫기" })), () => userEvent.keyboard("{Escape}")]) {
      await userEvent.click(bell);
      const drawer = screen.getByRole("complementary", { name: "알림" });
      expect(within(drawer).getByRole("heading", { name: "알림" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "알림 서랍 닫기" })).toHaveFocus();
      await close();
      expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
      expect(bell).toHaveFocus();
    }
  });

  it("뒤 배경은 누르기가 끝나야 닫힌다(누르는 순간 사라지면 그 아래 버튼이 눌린다)", async () => {
    renderLayout(makeCtx());
    await userEvent.click(screen.getByRole("button", { name: "알림" }));
    const backdrop = document.getElementById("notifications")!.previousElementSibling!;
    expect(backdrop).toHaveClass("fixed", "top-14"); // below the top bar: the bell and the profile stay reachable
    fireEvent.pointerDown(backdrop);
    expect(screen.getByRole("complementary", { name: "알림" })).toBeInTheDocument();
    fireEvent.click(backdrop);
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
    expect(backdrop).not.toBeInTheDocument();
  });

  it("모션이 켜져 있으면 배경은 흐려지며 사라지고, 그 사이 다시 열면 같은 배경이 되돌아온다", async () => {
    allowMotion();
    renderLayout(makeCtx());
    const bell = screen.getByRole("button", { name: "알림" });
    await userEvent.click(bell);
    const drawer = document.getElementById("notifications")!;
    const backdrop = drawer.previousElementSibling!;
    fireEvent.click(backdrop);
    expect(drawer).toHaveAttribute("inert"); // closed at once for the keyboard and screen readers
    expect(backdrop).toHaveClass("pointer-events-none", "opacity-0");
    fireEvent.click(bell);
    expect(drawer).not.toHaveAttribute("inert");
    expect(drawer.previousElementSibling).toBe(backdrop);
    expect(backdrop).not.toHaveClass("opacity-0");
    fireEvent.click(bell);
    await waitFor(() => expect(backdrop).not.toBeInTheDocument());
  });

  it("상단에 지금 보는 연도를 보인다(모바일에서는 연도 선택이 메뉴 안에 있다)", () => {
    renderLayout(makeCtx());
    expect(within(screen.getByRole("banner")).getByText("2026")).toHaveClass("md:hidden");
  });

  it("좁은 화면에서는 읽기 전용이면 역할 대신 배지를 보인다", () => {
    const { rerender } = render(<MemoryRouter><Layout ctx={makeCtx({ readOnlyReason: "pending" })} email="" onSignOut={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText("총무", { exact: false })).toHaveClass("hidden", "sm:inline");
    rerender(<MemoryRouter><Layout ctx={makeCtx()} email="" onSignOut={vi.fn()} /></MemoryRouter>);
    expect(screen.getByText("총무", { exact: false })).not.toHaveClass("hidden");
  });

  it("서랍의 줄을 누르면 그 화면으로 가고 서랍은 닫힌다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(2);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 3건" }));
    await userEvent.click(screen.getByRole("link", { name: /증빙 필요 2건/ }));
    expect(screen.getByText("은행 대조 본문")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "알림 3건" }));
    await userEvent.click(screen.getByRole("link", { name: /승인 요청 대기 1건/ }));
    expect(screen.getByText("승인 요청 본문")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("지금 보고 있는 화면의 줄을 눌러도 서랍은 닫힌다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx(), "/inbox");
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    await userEvent.click(screen.getByRole("link", { name: /승인 요청 대기 1건/ }));
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("서랍이 열린 채 장부 쓰기가 끝나면 요약도 다시 센다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    expect(await screen.findByRole("link", { name: /승인 요청 대기 1건/ })).toBeInTheDocument();
    vi.mocked(myInbox).mockResolvedValue([]);
    act(() => {
      window.dispatchEvent(new Event(LEDGER_CHANGED));
    });
    expect(await screen.findByText("확인할 알림이 없습니다.")).toBeInTheDocument();
  });

  it("대기 건수가 없으면 종에 숫자가 없다", async () => {
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
  });

  describe("묻는 중에 자리를 옮기면 확인 창은 '아니요'로 닫힌다", () => {
    let go!: NavigateFunction;
    const Page = () => ((go = useNavigate()), null);
    const ui = (ctx: OrgContextValue) => (
      <MemoryRouter initialEntries={["/ledger/3", "/settings"]} initialIndex={1}>
        <Routes>
          <Route element={<Layout ctx={ctx} email="me@x.kr" onSignOut={vi.fn()} />}>
            <Route path="*" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    const open = (ctx = makeCtx()) => {
      const view = render(ui(ctx));
      const answered = vi.fn();
      act(() => void confirmDialog({ title: "실행할까요?", message: "설명" }).then(answered));
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      return { ...view, answered, refused: () => waitFor(() => expect(answered).toHaveBeenCalledExactlyOnceWith(false)) };
    };

    it.each([
      ["다른 화면", "/ledger"],
      ["뒤로 가기", -1],
      ["같은 화면의 다른 구역(#)", "/settings#officers"],
      ["같은 화면의 다른 내용(?)", "/settings?like=7"],
    ] as const)("%s", async (_, to) => {
      const { refused } = open();
      act(() => void go(to as string));
      await refused();
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it.each([
      ["다른 연도", makeCtx({ year: year(1, 2025) })],
      ["다른 학과", makeCtx({ organization: { ...org, id: 9 } })],
    ])("%s", async (_, next) => {
      const { rerender, refused } = open();
      rerender(ui(next));
      await refused();
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("로그아웃(화면 전체가 사라짐)", async () => {
      const { unmount, refused } = open();
      unmount();
      await refused();
    });

    it("같은 연도·학과를 새로 읽은 것만으로는 닫히지 않는다", async () => {
      const { rerender, answered } = open();
      rerender(ui(makeCtx({ organization: { ...org } }))); // new objects, same ids
      await act(async () => {});
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      expect(answered).not.toHaveBeenCalled();
    });
  });

  describe("마감 요청 중 동결 안내", () => {
    const requested = { id: 5, fiscal_year_id: 2, status: "requested" } as FiscalYearClosing;
    const freezeText = /마감 요청 중이라 기록과 수정이 잠겨 있습니다/;

    it("열린 연도에 요청 중인 마감이 있으면 모든 화면 위에 안내와 마감 화면 링크를 보인다", async () => {
      vi.mocked(listClosings).mockResolvedValue({ closings: [requested], names: new Map() });
      renderLayout(makeCtx());
      expect(await screen.findByText(freezeText)).toBeInTheDocument();
      expect(listClosings).toHaveBeenCalledWith(2);
      expect(screen.getByRole("link", { name: "연도 마감 화면" })).toHaveAttribute("href", "/ledger/closing");
      expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    });

    it("마감 화면에서는 같은 안내를 중복해서 보이지 않는다", async () => {
      vi.mocked(listClosings).mockResolvedValue({ closings: [requested], names: new Map() });
      renderLayout(makeCtx(), "/ledger/closing");
      await waitFor(() => expect(listClosings).toHaveBeenCalled());
      expect(await screen.findByText("마감 본문")).toBeInTheDocument();
      expect(screen.queryByText(freezeText)).toBeNull();
    });

    it("철회됐거나 확정된 마감, 닫힌 연도, 읽지 못한 경우에는 안내가 없다", async () => {
      for (const [closings, ctx] of [
        [[{ ...requested, status: "cancelled" }], makeCtx()],
        [[{ ...requested, status: "closed" }], makeCtx()],
        [[requested], makeCtx({ year: { ...makeCtx().year!, status: "closed" }, readOnlyReason: "closed" })],
      ] as const) {
        vi.mocked(listClosings).mockResolvedValue({ closings: [...closings] as FiscalYearClosing[], names: new Map() });
        cleanup();
        renderLayout(ctx);
        await waitFor(() => expect(screen.getByText("대시보드 본문")).toBeInTheDocument());
        await act(async () => {});
        expect(screen.queryByText(freezeText)).toBeNull();
      }
      vi.mocked(listClosings).mockRejectedValue(new Error("x"));
      cleanup();
      renderLayout(makeCtx());
      await act(async () => {});
      expect(screen.queryByText(freezeText)).toBeNull();
    });

    it("철회로 마감 요청이 사라지면(쓰기 뒤) 안내가 없어진다", async () => {
      vi.mocked(listClosings).mockResolvedValue({ closings: [requested], names: new Map() });
      renderLayout(makeCtx());
      expect(await screen.findByText(freezeText)).toBeInTheDocument();
      vi.mocked(listClosings).mockResolvedValue({ closings: [{ ...requested, status: "cancelled" } as FiscalYearClosing], names: new Map() });
      act(() => {
        window.dispatchEvent(new Event(LEDGER_CHANGED));
      });
      await waitFor(() => expect(screen.queryByText(freezeText)).toBeNull());
    });
  });
});
