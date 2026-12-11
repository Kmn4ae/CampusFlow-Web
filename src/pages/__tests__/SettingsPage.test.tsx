import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelRequest, ledgerErrorMessage, listCategories, listEvents, listRequests, rejectRequest, reorderCategories,
  requestActions, requestChange, signRequest,
} from "../../lib/db/ledger";
import { notify } from "../../components/Toast";
import { makeCtx, year } from "../../test/orgFixtures";
import type { Category, ChangeRequest, RequestAction } from "../../types/ledger";
import SettingsPage from "../SettingsPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../components/Toast");

const cat = (id: number, kind: Category["kind"], name: string, hidden = false): Category => ({
  id, org_id: 1, kind, name, sort_order: id, hidden, created_at: "",
});
const req = (id: number, over: Partial<ChangeRequest> = {}): ChangeRequest => ({
  id, org_id: 1, fiscal_year_id: 2, kind: "category_add", payload: { kind: "expense", name: "회의비" },
  status: "approving", author_id: "u1", rejected_reason: "", stage_entered_at: "", decided_at: null,
  created_at: "2026-04-01T01:00:00+00:00", updated_at: "2026-04-02T03:04:05.123456+00:00", ...over,
});

function renderPage(ctx = makeCtx(), actions: RequestAction[] = [], requests: ChangeRequest[] = []) {
  vi.mocked(listRequests).mockResolvedValue({ requests, names: new Map([["u1", "김철수"]]) });
  vi.mocked(requestActions).mockResolvedValue(actions);
  render(
    <MemoryRouter>
      <SettingsPage ctx={ctx} />
    </MemoryRouter>,
  );
  return ctx;
}

beforeEach(() => {
  vi.mocked(listCategories).mockResolvedValue([cat(1, "income", "회비"), cat(2, "expense", "행사비"), cat(3, "expense", "간식비", true)]);
  vi.mocked(listEvents).mockResolvedValue([{ id: 5, org_id: 1, fiscal_year_id: 2, name: "MT", hidden: false, created_at: "" }]);
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(requestChange).mockResolvedValue(9);
  vi.mocked(rejectRequest).mockResolvedValue();
  vi.mocked(cancelRequest).mockResolvedValue();
  vi.mocked(signRequest).mockResolvedValue("approving");
  vi.mocked(reorderCategories).mockResolvedValue();
});

// Drag one list row onto another (jsdom has no DataTransfer; the page does not need one)
function drag(from: string, to: string) {
  const row = (name: string) => screen.getByText(name).closest("li")!;
  fireEvent.dragStart(row(from));
  fireEvent.dragOver(row(to));
  fireEvent.drop(row(to));
}
const names = (list: string) =>
  within(screen.getByRole("region", { name: list })).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent);

describe("SettingsPage", () => {
  it("기존 조직 정보와 역할 권한도 그대로 보여준다", async () => {
    renderPage();
    expect(await screen.findByText("cs")).toBeInTheDocument();
    expect(screen.getByText("3월")).toBeInTheDocument();
    expect(screen.getAllByText("승인").length).toBeGreaterThan(0);
  });

  it("지연 기준 일수 변경 요청은 현재 연도로 {days}를 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    const form = await screen.findByRole("form", { name: "지연 기준 일수" });
    const field = within(form).getByRole("spinbutton");
    await user.clear(field);
    await user.type(field, "5");
    await user.click(within(form).getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "overdue_days", { days: 5 });
  });

  it("항목 추가 요청은 {kind, name}을 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    const list = await screen.findByRole("region", { name: "지출 항목" });
    await user.type(within(list).getByRole("textbox"), "회의비");
    await user.click(within(list).getByRole("button", { name: "추가 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_add", { kind: "expense", name: "회의비" });
  });

  it("숨기기·다시 보이기는 category_hide/category_show와 id를 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    const list = await screen.findByRole("region", { name: "지출 항목" });
    await user.click(within(within(list).getByText("행사비").closest("li")!).getByRole("button", { name: "숨기기" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_hide", { id: 2 });
    await user.click(within(within(list).getByText("간식비").closest("li")!).getByRole("button", { name: "다시 보이기" }));
    expect(requestChange).toHaveBeenCalledWith(2, "category_show", { id: 3 });
  });

  it("읽기 전용 연도는 요청 컨트롤을 모두 숨기고 데이터는 보여준다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }), ["approve", "reject"], [req(1)]);
    expect(await screen.findByText("행사비")).toBeInTheDocument();
    expect(screen.getByText("MT")).toBeInTheDocument();
    expect(screen.getByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(screen.getByText("행사비").closest("li")).toHaveAttribute("draggable", "false");
    expect(screen.queryByText("순서 변경은 PC 버전에서 해 주세요.")).not.toBeInTheDocument();
  });

  it("대기 중 요청 행은 requestActions의 버튼만 보여준다", async () => {
    renderPage(makeCtx(), ["approve", "cancel"], [req(1), req(2, { status: "approved" })]);
    expect(await screen.findByRole("button", { name: "승인" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "요청 취소" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "반려" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "확인" })).not.toBeInTheDocument();
    expect(requestActions).toHaveBeenCalledTimes(1);
    expect(requestActions).toHaveBeenCalledWith(1);
  });

  it("반려는 공백 사유면 비활성이고, 불러온 요청 원본으로 호출한다", async () => {
    const user = userEvent.setup();
    const r = req(1);
    renderPage(makeCtx(), ["reject"], [r]);
    const reject = await screen.findByRole("button", { name: "반려" });
    const reason = screen.getByLabelText("반려 사유");
    await user.type(reason, "   ");
    expect(reject).toBeDisabled();
    await user.type(reason, "중복");
    await user.click(reject);
    expect(rejectRequest).toHaveBeenCalledWith(r, "   중복");
    expect(vi.mocked(rejectRequest).mock.calls[0][0].updated_at).toBe("2026-04-02T03:04:05.123456+00:00");
  });

  it("승인되어 반영되면 ctx.reload를 부른다", async () => {
    const user = userEvent.setup();
    vi.mocked(signRequest).mockResolvedValue("approved");
    const ctx = renderPage(makeCtx(), ["approve"], [req(1)]);
    await user.click(await screen.findByRole("button", { name: "승인" }));
    expect(signRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(ctx.reload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("승인했습니다. 변경이 반영되었습니다.");
  });

  it("항목을 끌어 놓으면 숨긴 항목까지 새 순서로 바로 저장하고 알린다", async () => {
    renderPage();
    await screen.findByText("간식비");
    expect(names("지출 항목")).toEqual(["행사비", "간식비"]);
    drag("간식비", "행사비");
    expect(names("지출 항목")).toEqual(["간식비", "행사비"]);
    expect(reorderCategories).toHaveBeenCalledWith(2, "expense", [3, 2]);
    await waitFor(() => expect(notify).toHaveBeenCalledWith("항목 순서가 저장되었습니다."));
  });

  it("순서 저장이 실패하면 원래 순서로 돌리고 오류를 보여준다", async () => {
    vi.mocked(reorderCategories).mockRejectedValue(new Error("항목 목록이 바뀌었습니다. 화면을 새로고침해 주세요"));
    renderPage();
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
    vi.mocked(listRequests).mockResolvedValue({ requests: [], names: new Map() });
    vi.mocked(requestActions).mockResolvedValue([]);
    await screen.findByText("간식비");
    drag("간식비", "행사비");
    vi.mocked(listCategories).mockResolvedValue([cat(7, "expense", "B학과 항목")]);
    rerender(<MemoryRouter><SettingsPage ctx={{ ...ctx, organization: { ...ctx.organization!, id: 9 } }} /></MemoryRouter>);
    await screen.findByText("B학과 항목");
    await act(async () => fail(new Error("실패")));
    expect(screen.getByText("B학과 항목")).toBeInTheDocument();
    expect(screen.queryByText("간식비")).not.toBeInTheDocument();
  });

  it("행사 목록은 끌 수 없고, 폰에서는 PC 버전 안내를 보여준다", async () => {
    renderPage();
    await screen.findByText("MT");
    expect(screen.getByText("MT").closest("li")).toHaveAttribute("draggable", "false");
    expect(screen.getByText("간식비").closest("li")).toHaveAttribute("draggable", "true");
    expect(screen.getAllByText("순서 변경은 PC 버전에서 해 주세요.")).toHaveLength(2); // 수입·지출 항목만
  });

  it("아직 승인 대기면 ctx.reload를 부르지 않는다", async () => {
    const user = userEvent.setup();
    const ctx = renderPage(makeCtx(), ["confirm"], [req(1, { status: "confirming" })]);
    await user.click(await screen.findByRole("button", { name: "확인" }));
    expect(signRequest).toHaveBeenCalled();
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it("요청 취소는 window.confirm을 통과해야 한다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx(), ["cancel"], [req(1)]);
    const cancel = await screen.findByRole("button", { name: "요청 취소" });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await user.click(cancel);
    expect(cancelRequest).not.toHaveBeenCalled();
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    await user.click(cancel);
    expect(cancelRequest).toHaveBeenCalledWith(1);
  });

  it("requestChange의 한국어 오류를 보여준다", async () => {
    const user = userEvent.setup();
    vi.mocked(requestChange).mockRejectedValue(new Error("이미 있는 항목 이름입니다."));
    renderPage();
    const list = await screen.findByRole("region", { name: "수입 항목" });
    await user.type(within(list).getByRole("textbox"), "회비");
    await user.click(within(list).getByRole("button", { name: "추가 요청" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 있는 항목 이름입니다.");
  });

  it("연도가 바뀌면 그 연도로 다시 불러온다", async () => {
    const ctx = makeCtx();
    vi.mocked(listRequests).mockResolvedValue({ requests: [], names: new Map() });
    const { rerender } = render(<MemoryRouter><SettingsPage ctx={ctx} /></MemoryRouter>);
    await screen.findByText("MT");
    rerender(<MemoryRouter><SettingsPage ctx={{ ...ctx, year: year(1, 2025) }} /></MemoryRouter>);
    await screen.findByText("MT");
    expect(listEvents).toHaveBeenLastCalledWith(1);
  });
});
