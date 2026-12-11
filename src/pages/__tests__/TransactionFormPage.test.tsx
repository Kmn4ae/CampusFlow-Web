import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listCategories, listEvents, loadTransactionDetail, saveDraft, submitTransaction } from "../../lib/db/ledger";
import { makeCtx, role, year } from "../../test/orgFixtures";
import type { Category, LedgerEvent, Transaction } from "../../types/ledger";
import { notify } from "../../components/Toast";
import TransactionFormPage from "../TransactionFormPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../components/Toast");

const cats: Category[] = [
  { id: 2, org_id: 1, kind: "expense", name: "행사비", sort_order: 1, hidden: false, created_at: "" },
];
const approved: Transaction = {
  id: 7, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 2, occurred_on: "2026-04-01", amount: 3000,
  summary: "간식", counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record",
  status: "approved", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null,
  created_at: "", updated_at: "", event_id: null,
};
const ev = (id: number, name: string, hidden = false): LedgerEvent => ({ id, org_id: 1, fiscal_year_id: 2, name, hidden, created_at: "" });

function renderPage(ctx = makeCtx(), path = "/ledger/new") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/ledger/new" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="/ledger/:id/edit" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="/ledger/:id" element={<p>상세 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const closed2025 = [year(2, 2026), year(1, 2025, { status: "closed" })];

// The default date is "today": pin it inside the fixture year (2026-03-01..2027-02-28) so the tests do not
// start failing when the real calendar leaves it. Only Date is faked, so userEvent's timers keep running.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00+09:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.mocked(listCategories).mockResolvedValue(cats);
  vi.mocked(listEvents).mockResolvedValue([ev(5, "MT"), ev(6, "옛 행사", true)]);
  vi.mocked(saveDraft).mockResolvedValue(11);
  vi.mocked(submitTransaction).mockResolvedValue("confirming");
  vi.mocked(loadTransactionDetail).mockResolvedValue({
    tx: approved, actions: [], signoffs: [], history: [], revisions: [], names: new Map(),
  });
});

async function fill(user: ReturnType<typeof userEvent.setup>, amount: string) {
  await screen.findByLabelText("금액");
  await user.selectOptions(screen.getByLabelText("항목"), "2");
  await user.clear(screen.getByLabelText("금액"));
  await user.type(screen.getByLabelText("금액"), amount);
  await user.type(screen.getByLabelText("적요"), "회의 간식");
}

describe("TransactionFormPage", () => {
  it("소수 금액은 오류를 보이고 두 버튼을 비활성화한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1000.5");
    expect(screen.getByRole("alert")).toHaveTextContent("정수");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeDisabled();
  });

  it("선택 연도가 아닌 거래는 폼을 열지 않는다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, fiscal_year_id: 1 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(),
    });
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByRole("alert")).toHaveTextContent("선택한 회계연도의 거래가 아닙니다");
  });

  it("적요가 공백뿐이면 저장할 수 없다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1000");
    await user.clear(screen.getByLabelText("적요"));
    await user.type(screen.getByLabelText("적요"), "   ");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
  });

  it("임시저장은 저장만 하고 상세로 이동한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1,000");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: null, fiscal_year_id: 2, kind: "expense", category_id: 2, amount: 1000, occurred_on: "2026-06-15", prior_year_correction: false }));
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it("행사를 골라 event_id로 보내고 숨긴 행사는 목록에 없다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1000");
    expect(screen.queryByLabelText("행사")).not.toBeInTheDocument(); // folded until asked for
    await user.click(screen.getByRole("button", { name: "+ 행사 연결" }));
    expect(screen.queryByRole("option", { name: "옛 행사" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("행사"), "5");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ event_id: 5 }));
  });

  it("고를 행사가 없으면(숨긴 것뿐이면) 행사 칸도 연결 버튼도 없다", async () => {
    vi.mocked(listEvents).mockResolvedValue([ev(6, "옛 행사", true)]);
    renderPage();
    await screen.findByLabelText("금액");
    expect(screen.queryByRole("button", { name: "+ 행사 연결" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("행사")).not.toBeInTheDocument();
  });

  it("상대방 칸 이름은 지출이면 지급처, 수입이면 입금자·기관명이다", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByLabelText("지급처")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    expect(screen.getByLabelText("입금자·기관명")).toBeInTheDocument();
  });

  it("임시저장·제출이 끝나면 완료 알림을 띄운다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1000");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(notify).toHaveBeenLastCalledWith("임시저장했습니다.");
  });

  it("행사를 고르지 않으면 event_id는 null이다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "1000");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ event_id: null }));
  });

  it("수정본은 원본의 행사를 유지하고 숨긴 행사도 지금 값이면 보인다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, event_id: 6 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(),
    });
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByLabelText("행사")).toHaveValue("6");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ replaces_id: 7, event_id: 6 }));
  });

  it("저장된 숨긴 행사·항목은 다른 값을 골랐다가도 다시 고를 수 있다", async () => {
    const user = userEvent.setup();
    vi.mocked(listCategories).mockResolvedValue([...cats, { ...cats[0], id: 3, name: "옛 항목", hidden: true }]);
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, event_id: 6, category_id: 3 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(),
    });
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    const event = await screen.findByLabelText("행사");
    await user.selectOptions(event, "");
    await user.selectOptions(event, "6");
    expect(event).toHaveValue("6");
    const category = screen.getByLabelText("항목");
    await user.selectOptions(category, "2");
    await user.selectOptions(category, "3");
    expect(category).toHaveValue("3");
  });

  it("저장 후 제출은 저장한 id로 제출한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "2000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(submitTransaction).toHaveBeenCalledWith(11);
    expect(notify).toHaveBeenLastCalledWith("제출했습니다.");
  });

  it("이월금은 총무에게만 보이고 0원을 허용한다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx({ years: [year(2, 2026)] }));
    await user.selectOptions(await screen.findByLabelText("종류"), "carryover");
    expect(screen.queryByLabelText("항목")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("행사")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("금액"), "0");
    await user.type(screen.getByLabelText("적요"), "이월금");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ kind: "carryover", category_id: null, amount: 0, occurred_on: "2026-03-01", event_id: null }));
  });

  it("이월금 옵션은 쓰기 권한이 없거나 마감된 직전 연도가 있으면 없다", async () => {
    renderPage(makeCtx({ years: closed2025 }));
    expect(await screen.findByLabelText("종류")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "이월금" })).not.toBeInTheDocument();
  });

  it("이월금 옵션은 can_confirm 역할이 없으면 없다", async () => {
    renderPage(makeCtx({ years: [year(2, 2026)], myRoles: [role(2, "학회장", { can_approve: true })] }));
    expect(await screen.findByLabelText("종류")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "이월금" })).not.toBeInTheDocument();
  });

  it("전년도 정정 체크는 마감된 직전 연도가 있을 때만 보이고 날짜 범위를 바꾼다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx({ years: closed2025 }));
    await user.click(await screen.findByLabelText("전년도 정정"));
    expect(screen.getByLabelText("날짜")).toHaveAttribute("min", "2025-03-01");
    expect(screen.getByLabelText("날짜")).toHaveValue("2026-02-28");
  });

  it("마감된 직전 연도가 없으면 전년도 정정 체크가 없다", async () => {
    renderPage(makeCtx({ years: [year(2, 2026), year(1, 2025)] }));
    await screen.findByLabelText("종류");
    expect(screen.queryByLabelText("전년도 정정")).not.toBeInTheDocument();
  });

  it("수정본 작성은 원본 값으로 채우고 종류를 고정하며 replaces_id를 보낸다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByLabelText("금액")).toHaveValue("3000");
    expect(screen.getByLabelText("종류")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: null, replaces_id: 7, kind: "expense", amount: 3000 }));
  });

  it("수정 화면은 edit 권한이 없으면 막는다", async () => {
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByRole("alert")).toHaveTextContent("수정할 수 없는 거래입니다.");
  });
});
