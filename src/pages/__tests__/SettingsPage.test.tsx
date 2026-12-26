import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerErrorMessage, listCategories, listEvents, loadWarningCounts, reorderCategories, requestChange } from "../../lib/db/ledger";
import { createOfficerInvite, listMembershipRemovals, listOfficerInvites } from "../../lib/db/officers";
import { listYearOfficers } from "../../lib/db/org";
import { listClosings } from "../../lib/db/closing";
import { notify } from "../../components/Toast";
import { makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { Category } from "../../types/ledger";
import SettingsPage from "../SettingsPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/org");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/officers");
vi.mock("../../components/Toast");

const REQUESTED = "변경 요청을 등록했습니다. 승인되면 반영됩니다(승인 요청).";
const cat = (id: number, kind: Category["kind"], name: string, hidden = false): Category => ({
  id, org_id: 1, kind, name, sort_order: id, hidden, created_at: "", student_fee: false, event_fee: false, student_refund: false,
});

// Opens a settings tab by its name
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

function renderPage(ctx = makeCtx(), tab = "기본 설정", path = "/settings") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SettingsPage ctx={ctx} />
    </MemoryRouter>,
  );
  if (tab !== "기본 설정") openTab(tab);
  return ctx;
}

beforeEach(() => {
  vi.mocked(listCategories).mockResolvedValue([cat(1, "income", "회비"), cat(2, "expense", "행사비"), cat(3, "expense", "간식비", true)]);
  vi.mocked(listEvents).mockResolvedValue([{ id: 5, org_id: 1, fiscal_year_id: 2, name: "MT", hidden: false, created_at: "" }]);
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(requestChange).mockResolvedValue(9);
  vi.mocked(reorderCategories).mockResolvedValue();
  vi.mocked(listYearOfficers).mockResolvedValue([officer(1, role(1, "총무"), "김총무")]);
  vi.mocked(loadWarningCounts).mockResolvedValue(new Map());
  vi.mocked(listClosings).mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [], names: new Map() });
  vi.mocked(listMembershipRemovals).mockResolvedValue({ removals: [], names: new Map() });
});

const row = (name: string) => screen.getByText(name).closest("li")!;
// Drag one list row onto another (jsdom has no DataTransfer; the page does not need one)
function drag(from: string, to: string) {
  fireEvent.dragStart(row(from));
  fireEvent.dragOver(row(to));
  fireEvent.drop(row(to));
}
const names = (list: string) =>
  within(screen.getByRole("region", { name: list })).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent);

describe("SettingsPage", () => {
  it("탭은 기본 설정 · 항목·행사 · 임원·역할 셋이고, 열린 탭의 내용만 보여준다", async () => {
    renderPage();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["기본 설정", "항목·행사", "임원·역할"]);
    expect(await screen.findByText("cs")).toBeInTheDocument();
    expect(screen.getByText("3월")).toBeInTheDocument();
    expect(screen.queryByText("행사비")).toBeNull(); // other tabs stay closed
    openTab("임원·역할");
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("김총무")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "역할" })).getAllByText("승인").length).toBeGreaterThan(0);
    expect(screen.queryByText("cs")).toBeNull();
  });

  it("항목·행사 탭은 수입 항목, 지출 항목, 그 연도 행사를 한 화면에 보여준다", async () => {
    renderPage(makeCtx(), "항목·행사");
    expect(await screen.findByRole("region", { name: "수입 항목" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "지출 항목" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "2026년 행사" })).toBeInTheDocument();
    expect(names("수입 항목")).toEqual(["회비"]);
    expect(names("2026년 행사")).toEqual(["MT"]);
  });

  it("변경 요청 탭은 없다: /settings#requests로 들어오면 승인 요청 화면으로 보낸다", async () => {
    render(
      <MemoryRouter initialEntries={["/settings#requests"]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage ctx={makeCtx()} />} />
          <Route path="/inbox" element={<p>승인 요청 화면</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("승인 요청 화면")).toBeInTheDocument();
  });

  it("/settings#officers로 들어오면 임원·역할 탭이 열린다", async () => {
    render(
      <MemoryRouter initialEntries={["/settings#officers"]}>
        <SettingsPage ctx={makeCtx()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("김총무")).toBeInTheDocument();
  });

  it("같은 화면에서 /settings#officers 링크를 누르면 임원·역할 탭으로 바뀐다", async () => {
    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <Link to="/settings#officers">임원으로</Link>
        <SettingsPage ctx={makeCtx()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("tab", { name: "기본 설정" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("link", { name: "임원으로" }));
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("김총무")).toBeInTheDocument();
  });

  it("방금 만든 초대 링크는 다른 설정 탭에 다녀와도 남아 있고, 돌아오면 임원과 초대를 다시 읽는다", async () => {
    const president = role(2, "학회장", { can_approve: true });
    const token = "ab".repeat(32);
    vi.mocked(listYearOfficers).mockReset().mockResolvedValue([officer(1, president, "이학회")]);
    vi.mocked(createOfficerInvite).mockResolvedValue({ id: 1, token, expires_at: "2099-01-01T00:00:00Z", target_email: "a@x.kr" });
    const user = userEvent.setup();
    renderPage(makeCtx({ roles: [role(1, "총무"), president] }));
    await screen.findByText("cs");
    expect(listYearOfficers).not.toHaveBeenCalled(); // nothing is read for a tab that was never opened
    openTab("임원·역할");
    const invites = within(await screen.findByRole("region", { name: "2026년도 임원 초대" }));
    await user.selectOptions(await invites.findByLabelText("역할"), "총무");
    await user.type(invites.getByLabelText("이메일"), "a@x.kr");
    await user.click(invites.getByRole("button", { name: "초대 링크 만들기" }));
    const link = await screen.findByText(new RegExp(`/invite/${token}`));
    await act(async () => {});

    openTab("항목·행사");
    expect(await screen.findByRole("region", { name: "수입 항목" })).toBeInTheDocument();
    expect(link).not.toBeVisible();
    expect(screen.queryByRole("region", { name: "임원" })).toBeNull(); // to a screen reader too only the open tab is there
    vi.mocked(listYearOfficers).mockClear().mockResolvedValue([officer(1, president, "이학회"), officer(5, role(1, "총무"), "새총무")]);
    openTab("임원·역할");
    expect(link).toBeVisible();
    expect(await screen.findByText("새총무")).toBeInTheDocument();
    expect(link).toBeVisible();
    expect(listYearOfficers).toHaveBeenCalledTimes(1);
  });

  it("탭은 화살표·Home·End로 옮겨 다니며 고른다", async () => {
    const user = userEvent.setup();
    renderPage();
    const basic = screen.getByRole("tab", { name: "기본 설정" });
    expect(basic).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveAttribute("tabindex", "-1");
    basic.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "항목·행사" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "항목·행사" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(basic).toHaveFocus(); // wraps around
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "임원·역할" })).toHaveAttribute("aria-selected", "true");
  });

  it("지연 기준 일수 변경 요청은 현재 연도로 {days}를 보내고 승인 요청 안내를 알린다", async () => {
    const user = userEvent.setup();
    renderPage();
    const form = await screen.findByRole("form", { name: "지연 기준 일수" });
    const field = within(form).getByRole("spinbutton");
    await user.clear(field);
    await user.type(field, "5");
    await user.click(within(form).getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "overdue_days", { days: 5 });
    await waitFor(() => expect(notify).toHaveBeenCalledWith(REQUESTED));
  });

  it("항목 추가 요청은 {kind, name}을 보낸다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "지출 항목" });
    await user.type(within(list).getByRole("textbox"), "회의비");
    await user.click(within(list).getByRole("button", { name: "추가 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_add", { kind: "expense", name: "회의비" });
  });

  it("행사 추가 요청은 {name}을 보낸다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "2026년 행사" });
    await user.type(within(list).getByRole("textbox"), "체육대회");
    await user.click(within(list).getByRole("button", { name: "추가 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "event_add", { name: "체육대회" });
  });

  it("숨기기·다시 보이기는 category_hide/category_show와 id를 보낸다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "지출 항목" });
    await user.click(within(within(list).getByText("행사비").closest("li")!).getByRole("button", { name: "숨기기" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_hide", { id: 2 });
    await user.click(within(within(list).getByText("간식비").closest("li")!).getByRole("button", { name: "다시 보이기" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_show", { id: 3 });
  });

  it("읽기 전용 연도는 요청 컨트롤을 모두 숨기고 데이터는 보여준다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    const panel = () => screen.getByRole("tabpanel");
    const noControls = () => {
      expect(within(panel()).queryByRole("button")).not.toBeInTheDocument();
      expect(within(panel()).queryByRole("textbox")).not.toBeInTheDocument();
      expect(within(panel()).queryByRole("spinbutton")).not.toBeInTheDocument();
    };
    noControls();
    openTab("항목·행사");
    expect(await screen.findByText("행사비")).toBeInTheDocument();
    expect(screen.getByText("MT")).toBeInTheDocument();
    noControls();
    expect(screen.getByText("행사비").closest("li")).toHaveAttribute("draggable", "false");
    expect(screen.queryByText("순서 변경은 PC 버전에서 해 주세요.")).not.toBeInTheDocument();
  });

  it("항목을 끌어 놓으면 숨긴 항목까지 새 순서로 바로 저장하고 알린다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    drag("간식비", "행사비");
    expect(names("지출 항목")).toEqual(["간식비", "행사비"]);
    expect(reorderCategories).toHaveBeenCalledWith(2, "expense", [3, 2]);
    await waitFor(() => expect(notify).toHaveBeenCalledWith("항목 순서가 저장되었습니다."));
  });

  it("끄는 동안 놓일 자리를 미리 보여주고, 놓지 않고 끝나면 원래 순서로 돌아가며 저장하지 않는다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    fireEvent.dragStart(row("간식비"));
    fireEvent.dragOver(row("행사비"));
    expect(names("지출 항목")).toEqual(["간식비", "행사비"]);
    fireEvent.dragOver(row("행사비")); // and back, before it is dropped
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    fireEvent.drop(row("간식비"));
    expect(reorderCategories).not.toHaveBeenCalled(); // where it was: nothing to save
    fireEvent.dragStart(row("간식비"));
    fireEvent.dragOver(row("행사비"));
    fireEvent.dragEnd(row("간식비"));
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    expect(reorderCategories).not.toHaveBeenCalled();
  });

  it("끄는 동안 목록이 새로 읽혀 항목이 늘어도, 놓으면 화면에 보이는 항목을 모두 그 순서로 저장한다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    let arrive!: (c: Category[]) => void;
    vi.mocked(listCategories).mockReturnValue(new Promise((r) => (arrive = r)));
    drag("간식비", "행사비"); // saved, and the list is being read again
    await waitFor(() => expect(listCategories).toHaveBeenCalledTimes(2));
    fireEvent.dragStart(row("행사비"));
    fireEvent.dragOver(row("간식비"));
    await act(async () => arrive([cat(3, "expense", "간식비"), cat(2, "expense", "행사비"), cat(4, "expense", "회식비")]));
    const shown = names("지출 항목");
    fireEvent.drop(row("행사비"));
    const saved = vi.mocked(reorderCategories).mock.lastCall![2].map((id) => ({ 2: "행사비", 3: "간식비", 4: "회식비" })[id]);
    expect(saved).toHaveLength(3);
    expect(saved).toEqual(shown);
  });

  it("끌기가 끝났다는 신호(dragend)가 오지 않아도 마우스가 다시 움직이면 원래 순서로 돌아간다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    fireEvent.dragStart(row("간식비"));
    fireEvent.dragOver(row("행사비"));
    expect(names("지출 항목")).toEqual(["간식비", "행사비"]);
    fireEvent.pointerMove(window);
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    expect(reorderCategories).not.toHaveBeenCalled();
  });

  it("마우스가 그 줄의 가운데를 지나야 자리를 바꾸고, 제자리에 놓으면 저장하지 않는다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40 } as DOMRect);
    // jsdom has no DragEvent, and what fireEvent makes instead has no clientY
    const over = (y: number) => fireEvent(row("간식비"), new MouseEvent("dragover", { bubbles: true, cancelable: true, clientY: y }));
    fireEvent.dragStart(row("행사비"));
    over(110);
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    fireEvent.drop(row("간식비"));
    expect(reorderCategories).not.toHaveBeenCalled();
    fireEvent.dragStart(row("행사비"));
    over(121);
    fireEvent.drop(row("간식비").parentElement!); // in a gap between gliding rows
    expect(reorderCategories).toHaveBeenCalledOnce();
    expect(names("지출 항목")).toEqual(["간식비", "행사비"]);
  });

  it("순서 저장이 실패하면 원래 순서로 돌리고 오류를 보여준다", async () => {
    vi.mocked(reorderCategories).mockRejectedValue(new Error("항목 목록이 바뀌었습니다. 화면을 새로고침해 주세요"));
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("간식비");
    drag("간식비", "행사비");
    expect(await screen.findByRole("alert")).toHaveTextContent("항목 목록이 바뀌었습니다");
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    expect(notify).not.toHaveBeenCalledWith("항목 순서가 저장되었습니다.");
  });

  it("순서 저장이 실패해도 그사이 학과가 바뀌었으면 이전 학과 데이터로 되돌리지 않는다", async () => {
    let fail!: (e: Error) => void;
    vi.mocked(reorderCategories).mockReturnValue(new Promise((_, r) => (fail = r)));
    const ctx = makeCtx();
    const { rerender } = render(<MemoryRouter><SettingsPage ctx={ctx} /></MemoryRouter>);
    openTab("항목·행사");
    await screen.findByText("간식비");
    drag("간식비", "행사비");
    vi.mocked(listCategories).mockResolvedValue([cat(7, "expense", "B학과 항목")]);
    rerender(<MemoryRouter><SettingsPage ctx={{ ...ctx, organization: { ...ctx.organization!, id: 9 } }} /></MemoryRouter>);
    await screen.findByText("B학과 항목");
    await act(async () => fail(new Error("실패")));
    expect(screen.getByText("B학과 항목")).toBeInTheDocument();
    expect(screen.queryByText("간식비")).not.toBeInTheDocument();
  });

  it("수입·지출 항목은 끌 수 있고 행사 목록은 끌 수 없다. 폰에서는 PC 버전 안내를 보여준다", async () => {
    renderPage(makeCtx(), "항목·행사");
    await screen.findByText("MT");
    expect(screen.getByText("MT").closest("li")).toHaveAttribute("draggable", "false");
    expect(screen.getByText("간식비").closest("li")).toHaveAttribute("draggable", "true");
    expect(screen.getAllByText("순서 변경은 PC 버전에서 해 주세요.")).toHaveLength(2); // 수입·지출 항목만
  });

  it("requestChange의 한국어 오류를 보여준다", async () => {
    const user = userEvent.setup();
    vi.mocked(requestChange).mockRejectedValue(new Error("이미 있는 항목 이름입니다."));
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "수입 항목" });
    await user.type(within(list).getByRole("textbox"), "회비");
    await user.click(within(list).getByRole("button", { name: "추가 요청" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 있는 항목 이름입니다.");
  });

  it("연도가 바뀌면 그 연도로 다시 불러온다", async () => {
    const ctx = makeCtx();
    const { rerender } = render(<MemoryRouter><SettingsPage ctx={ctx} /></MemoryRouter>);
    openTab("항목·행사");
    await screen.findByText("MT");
    rerender(<MemoryRouter><SettingsPage ctx={{ ...ctx, year: year(1, 2025) }} /></MemoryRouter>);
    await screen.findByText("MT");
    expect(listEvents).toHaveBeenLastCalledWith(1);
  });

  it("학생회비 항목에는 숨기기 버튼이 없다(DB가 거부)", async () => {
    vi.mocked(listCategories).mockResolvedValue([{ ...cat(1, "income", "학생회비"), student_fee: true, event_fee: false }, cat(4, "income", "후원")]);
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "수입 항목" });
    expect(within(within(list).getByText("학생회비").closest("li")!).queryByRole("button", { name: "숨기기" })).not.toBeInTheDocument();
    expect(within(within(list).getByText("후원").closest("li")!).getByRole("button", { name: "숨기기" })).toBeInTheDocument();
  });

  it("행사 참가비·환불 항목에도 숨기기 버튼이 없다(DB가 거부)", async () => {
    vi.mocked(listCategories).mockResolvedValue([
      { ...cat(1, "income", "행사 참가비"), event_fee: true },
      { ...cat(2, "expense", "환불"), student_refund: true },
    ]);
    renderPage(makeCtx(), "항목·행사");
    const income = await screen.findByRole("region", { name: "수입 항목" });
    const expense = screen.getByRole("region", { name: "지출 항목" });
    expect(within(within(income).getByText("행사 참가비").closest("li")!).queryByRole("button", { name: "숨기기" })).not.toBeInTheDocument();
    expect(within(within(expense).getByText("환불").closest("li")!).queryByRole("button", { name: "숨기기" })).not.toBeInTheDocument();
  });

  it("학과 영문 식별자는 바꿀 수 없다고 말하고, 지연 기준 일수에는 단위가 붙는다", async () => {
    renderPage();
    expect(screen.getByText("학과 영문 식별자")).toBeInTheDocument();
    expect(screen.getByText("운영자가 정한 값이며 바꿀 수 없습니다")).toBeInTheDocument();
    const form = await screen.findByRole("form", { name: "지연 기준 일수" });
    expect(form.closest("dd")).toHaveTextContent("3일");
    expect(within(form).getByRole("spinbutton")).toHaveValue(3);
    expect(within(form).getByText("일")).toBeInTheDocument();
  });

  it("학생 기록과 연결된 기본 항목은 배지와 숨길 수 없는 이유를 보여준다", async () => {
    vi.mocked(listCategories).mockResolvedValue([{ ...cat(1, "income", "학생회비"), student_fee: true }, cat(4, "income", "후원")]);
    renderPage(makeCtx(), "항목·행사");
    const list = await screen.findByRole("region", { name: "수입 항목" });
    const fee = within(list).getByText("학생회비").closest("li")!;
    expect(within(fee).getByText("기본 항목")).toBeInTheDocument();
    expect(within(fee).getByText("납부·환불 기록과 연결되어 숨길 수 없습니다")).toBeInTheDocument();
    expect(within(within(list).getByText("후원").closest("li")!).queryByText("기본 항목")).toBeNull();
  });
});
