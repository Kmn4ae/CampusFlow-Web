import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LEDGER_CHANGED, myInbox, myRequestInbox } from "../../lib/db/ledger";
import { makeCtx, org, role } from "../../test/orgFixtures";
import type { ChangeRequest, Transaction } from "../../types/ledger";
import type { OrgContextValue } from "../../types/org";
import Layout from "../Layout";

// Stateful stub: survives only if the same instance stays mounted
vi.mock("../UploadWorkbench", () => ({
  default: () => {
    const [v, setV] = useState("");
    return <input aria-label="큐" value={v} onChange={(e) => setV(e.target.value)} />;
  },
}));
vi.mock("../ReceiptsListView", () => ({ default: () => <p>목록</p> }));
vi.mock("../../lib/db/ledger");

beforeEach(() => {
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
});

function renderLayout(ctx: OrgContextValue, path = "/") {
  const onSignOut = vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout ctx={ctx} email="me@x.kr" onSignOut={onSignOut} />}>
          <Route index element={<p>대시보드 본문</p>} />
          <Route path="ledger/:id" element={<p>장부 본문</p>} />
          {/* The menu no longer links the receipts screen; its route and mount stay, reached here by a plain link */}
          <Route path="officers" element={<><p>임원 본문</p><Link to="/receipts">영수증으로</Link></>} />
          <Route path="receipts" element={null} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return onSignOut;
}

describe("Layout", () => {
  it("메뉴로 라우트를 이동하고 이메일·로그아웃을 제공한다", async () => {
    const onSignOut = renderLayout(makeCtx());
    expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "임원" }));
    expect(screen.getByText("임원 본문")).toBeInTheDocument();
    expect(screen.getByText("me@x.kr")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /로그아웃/ }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("메뉴 여섯 개를 순서대로 보여주고 /ledger/* 에서 장부가 활성이다", () => {
    renderLayout(makeCtx(), "/ledger/5");
    const links = within(screen.getByRole("navigation")).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["대시보드", "장부", "승인함", "임원", "설정"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/ledger", "/inbox", "/officers", "/settings"]);
    expect(screen.getByRole("link", { name: "장부" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "대시보드" })).not.toHaveAttribute("aria-current");
  });

  it("승인함 메뉴에 거래와 변경 요청의 합을 배지로 보여준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(myRequestInbox).mockResolvedValue([{ id: 2 } as ChangeRequest, { id: 3 } as ChangeRequest]);
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: "승인함3" })).toBeInTheDocument();
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("장부 쓰기가 끝나면 같은 화면에서도 배지를 다시 센다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(myRequestInbox).mockResolvedValue([]);
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: "승인함1" })).toBeInTheDocument();
    vi.mocked(myInbox).mockResolvedValue([]);
    act(() => {
      window.dispatchEvent(new Event(LEDGER_CHANGED));
    });
    expect(await screen.findByRole("link", { name: "승인함" })).toBeInTheDocument();
  });

  it("건수 조회가 실패하면 배지가 없다", async () => {
    vi.mocked(myInbox).mockRejectedValue(new Error("x"));
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "승인함" })).toBeInTheDocument();
  });

  it("회계연도 select는 ctx.years 순서·라벨을 따르고 변경을 알린다", async () => {
    const ctx = makeCtx();
    renderLayout(ctx);
    const opts = screen.getAllByRole("option").map((o) => o.textContent);
    expect(opts).toEqual(["2026년도 · 도약", "2025년도"]);
    await userEvent.selectOptions(screen.getByLabelText("회계연도"), "1");
    expect(ctx.selectYear).toHaveBeenCalledWith(1);
  });

  it("조직이 2개 이상일 때만 조직 select를 보여준다", () => {
    renderLayout(makeCtx());
    expect(screen.queryByLabelText("학과")).toBeNull();
  });

  it("조직이 2개 이상이면 조직 select를 보여준다", async () => {
    const ctx = makeCtx({ organizations: [org, { ...org, id: 2, name: "수학과" }] });
    renderLayout(ctx);
    await userEvent.selectOptions(screen.getByLabelText("학과"), "2");
    expect(ctx.selectOrganization).toHaveBeenCalledWith(2);
  });

  it.each([
    ["pending", "읽기 전용 · 인계 대기"],
    ["closed", "읽기 전용 · 마감됨"],
    ["not_member", "읽기 전용 · 이전 연도 열람"],
  ] as const)("읽기 전용 배지: %s", (reason, text) => {
    renderLayout(makeCtx({ readOnlyReason: reason }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("읽기 전용 사유가 없으면 배지가 없다", () => {
    renderLayout(makeCtx());
    expect(screen.queryByText(/읽기 전용/)).toBeNull();
  });

  it("모바일 메뉴 토글이 aria-expanded를 바꾼다", async () => {
    renderLayout(makeCtx());
    const toggle = screen.getByRole("button", { name: /메뉴/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("영수증 화면은 다른 경로를 다녀와도 같은 인스턴스를 유지한다", async () => {
    renderLayout(makeCtx());
    const input = () => screen.getByLabelText("큐", { selector: "input" });
    expect(input().closest("[hidden]")).not.toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "임원" }));
    await userEvent.click(screen.getByRole("link", { name: "영수증으로" }));
    expect(input().closest("[hidden]")).toBeNull();
    await userEvent.type(input(), "abc");
    await userEvent.click(screen.getByRole("link", { name: "임원" }));
    expect(input().closest("[hidden]")).not.toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "영수증으로" }));
    expect(input()).toHaveValue("abc");
  });

  it("저장된 영수증 목록은 영수증 화면이 보일 때만 마운트한다", async () => {
    renderLayout(makeCtx(), "/receipts");
    await userEvent.click(screen.getByRole("tab", { name: /저장된 영수증/ }));
    expect(screen.getByText("목록")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "임원" }));
    // Unmounted, not just hidden: no stale modal key handler while away
    expect(screen.queryByText("목록")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "영수증으로" }));
    expect(screen.getByText("목록")).toBeInTheDocument();
  });

  it("끝에 /가 붙은 영수증 주소에서도 영수증 화면을 보여준다", () => {
    renderLayout(makeCtx(), "/receipts/");
    expect(screen.getByLabelText("큐", { selector: "input" }).closest("[hidden]")).toBeNull();
  });

  it("톱 바에 로고 하나와 내 역할(겸직이면 모두)을 보여준다", () => {
    renderLayout(makeCtx({ myRoles: [role(1, "총무", { can_confirm: true }), role(3, "부학회장", { can_proxy_approve: true })] }));
    expect(screen.getAllByText("CampusFlow")).toHaveLength(1);
    const roles = within(screen.getByRole("list", { name: "내 역할" }));
    expect(roles.getByText("총무").parentElement).toHaveTextContent("총무 확인");
    expect(roles.getByText("부학회장").parentElement).toHaveTextContent("부학회장 대행");
  });

  it("알림 버튼은 승인함으로 가고 대기 건수를 숫자로 보여준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction, { id: 2 } as Transaction]);
    renderLayout(makeCtx());
    const bell = await screen.findByRole("link", { name: "알림 2건" });
    expect(bell).toHaveAttribute("href", "/inbox");
    expect(screen.getByRole("link", { name: "승인함2" })).toBeInTheDocument(); // the menu keeps its count too
  });

  it("대기 건수가 없으면 알림 버튼에 숫자가 없다", async () => {
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "알림" })).toBeInTheDocument();
  });
});
