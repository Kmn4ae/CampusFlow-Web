import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countEvidenceNeeded } from "../../lib/db/bank";
import { LEDGER_CHANGED, listCategories, listEvents, myInbox, myRequestInbox } from "../../lib/db/ledger";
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
vi.mock("../../lib/db/bank");

beforeEach(() => {
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
  vi.mocked(countEvidenceNeeded).mockReset().mockResolvedValue(0);
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(listEvents).mockResolvedValue([]);
});

const waiting = (id: number) =>
  ({ id, kind: "expense", summary: `회의 간식 ${id}`, amount: 1000, occurred_on: "2026-04-01", status: "confirming" }) as Transaction;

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
  it("메뉴로 라우트를 이동하고, 이메일·로그아웃은 프로필을 열어야 보인다", async () => {
    const onSignOut = renderLayout(makeCtx());
    expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "임원" }));
    expect(screen.getByText("임원 본문")).toBeInTheDocument();
    expect(screen.queryByText("me@x.kr")).toBeNull();
    expect(screen.queryByRole("button", { name: /로그아웃/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    expect(screen.getByText("me@x.kr")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /로그아웃/ }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("메뉴를 순서대로 보여주고 /ledger/* 에서 장부가 활성이다", () => {
    renderLayout(makeCtx(), "/ledger/5");
    const links = within(screen.getByRole("navigation")).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["대시보드", "장부", "승인함", "학생·회비", "은행 대조", "임원", "설정"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/ledger", "/inbox", "/students", "/bank", "/officers", "/settings"]);
    expect(screen.getByRole("link", { name: "장부" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "대시보드" })).not.toHaveAttribute("aria-current");
  });

  it("명단을 읽을 수 없는 지난 임원에게는 학생·회비·은행 대조 메뉴가 없다", () => {
    renderLayout(makeCtx({ canReadRoster: false }));
    const links = within(screen.getByRole("navigation")).getAllByRole("link");
    expect(links.map((a) => a.textContent)).not.toContain("학생·회비");
    expect(links.map((a) => a.textContent)).not.toContain("은행 대조");
    expect(countEvidenceNeeded).not.toHaveBeenCalled();
  });

  it("증빙 필요 건수를 은행 대조 메뉴와 알림 종에 보여준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([{ id: 1 } as Transaction]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(4);
    renderLayout(makeCtx());
    expect(await screen.findByRole("link", { name: "은행 대조4" })).toHaveAttribute("href", "/bank");
    expect(screen.getByRole("link", { name: "승인함1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "알림 5건" })).toBeInTheDocument();
    expect(countEvidenceNeeded).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
  });

  it("증빙 필요 건수를 못 읽으면 배지 없이 둔다", async () => {
    vi.mocked(countEvidenceNeeded).mockRejectedValue(new Error("x"));
    renderLayout(makeCtx());
    await waitFor(() => expect(countEvidenceNeeded).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "은행 대조" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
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

  it("톱 바에 로고 하나와 '나의 역할'(겸직이면 모두)을 보여준다", () => {
    renderLayout(makeCtx({ myRoles: [role(2, "학회장", { can_approve: true }), role(1, "총무", { can_confirm: true })] }));
    expect(screen.getAllByText("CampusFlow")).toHaveLength(1);
    expect(screen.getByText("나의 역할 : 학회장 · 총무")).toBeInTheDocument();
  });

  it("역할이 없으면 역할 문구 없이 읽기 전용 배지만 보인다", () => {
    renderLayout(makeCtx({ myRoles: [], readOnlyReason: "not_member" }));
    expect(screen.queryByText(/나의 역할/)).toBeNull();
    expect(screen.getByText("읽기 전용 · 이전 연도 열람")).toBeInTheDocument();
  });

  it("로고를 누르면 대시보드로 가고 열린 메뉴·패널을 닫는다", async () => {
    renderLayout(makeCtx(), "/officers");
    await userEvent.click(screen.getByRole("button", { name: /메뉴/ }));
    await userEvent.click(screen.getByRole("button", { name: "내 정보" }));
    await userEvent.click(screen.getByRole("link", { name: "CampusFlow" }));
    expect(screen.getByText("대시보드 본문")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /메뉴/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
  });

  it("프로필은 이메일·학과·연도·역할과 권한을 보여준다", async () => {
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
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "내 정보" })).toBeNull();
  });

  it("서랍은 처음 열기 전엔 목록을 읽지 않고, 닫힌 뒤에도 내용을 둔 채 숨긴다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    const bell = await screen.findByRole("button", { name: "알림 1건" });
    const drawer = document.getElementById("notifications")!;
    expect(drawer).toHaveAttribute("aria-hidden", "true");
    expect(listCategories).not.toHaveBeenCalled(); // the inbox list has not loaded
    await userEvent.click(bell);
    expect(drawer).toHaveAttribute("aria-hidden", "false");
    expect(drawer).not.toHaveAttribute("inert");
    expect(await within(drawer).findByText(/회의 간식 1/)).toBeInTheDocument();
    await userEvent.click(bell);
    expect(drawer).toHaveAttribute("aria-hidden", "true");
    expect(drawer).toHaveAttribute("inert");
    expect(drawer).toHaveTextContent("회의 간식 1"); // still there while it slides out
  });

  it("종은 대기 건수를 숫자로 보이고, 누르면 오른쪽 서랍에 승인할 일을 펼치고 다시 누르면 닫는다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1), waiting(2)]);
    renderLayout(makeCtx());
    const bell = await screen.findByRole("button", { name: "알림 2건" });
    expect(screen.getByRole("link", { name: "승인함2" })).toBeInTheDocument(); // the menu keeps its count too
    expect(bell).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(bell);
    expect(bell).toHaveAttribute("aria-expanded", "true");
    const drawer = screen.getByRole("complementary", { name: "알림" });
    expect(await within(drawer).findByRole("link", { name: /회의 간식 1/ })).toHaveAttribute("href", "/ledger/1");
    await userEvent.click(bell);
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("서랍은 바깥을 누르거나 Esc를 누르면 닫히고, 안을 눌러도 열려 있다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    const drawer = screen.getByRole("complementary", { name: "알림" });
    await userEvent.click(await within(drawer).findByRole("heading", { name: "승인함" }));
    expect(screen.getByRole("complementary", { name: "알림" })).toBeInTheDocument();
    await userEvent.click(screen.getByText("대시보드 본문"));
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "알림 1건" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("서랍의 항목을 누르면 그 거래로 가고 서랍은 닫힌다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    await userEvent.click(await screen.findByRole("link", { name: /회의 간식 1/ }));
    expect(screen.getByText("장부 본문")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("지금 보고 있는 거래를 서랍에서 눌러도 서랍은 닫힌다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx(), "/ledger/1");
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    await userEvent.click(await screen.findByRole("link", { name: /회의 간식 1/ }));
    expect(screen.queryByRole("complementary", { name: "알림" })).toBeNull();
  });

  it("서랍이 열린 채 장부 쓰기가 끝나면 서랍 목록도 다시 불러온다", async () => {
    vi.mocked(myInbox).mockResolvedValue([waiting(1)]);
    renderLayout(makeCtx());
    await userEvent.click(await screen.findByRole("button", { name: "알림 1건" }));
    expect(await screen.findByRole("link", { name: /회의 간식 1/ })).toBeInTheDocument();
    vi.mocked(myInbox).mockResolvedValue([]);
    act(() => {
      window.dispatchEvent(new Event(LEDGER_CHANGED));
    });
    expect(await screen.findByText("처리할 거래가 없습니다.")).toBeInTheDocument();
  });

  it("대기 건수가 없으면 종에 숫자가 없다", async () => {
    renderLayout(makeCtx());
    await waitFor(() => expect(myInbox).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "알림" })).toBeInTheDocument();
  });
});
