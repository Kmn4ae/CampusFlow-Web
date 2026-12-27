import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "../../components/Toast";
import { approveBudget, getBudgetExecution, listBudgetLines, listBudgets, upsertBudgetDraft } from "../../lib/db/budget";
import { listClosings } from "../../lib/db/closing";
import { listCategories, listEvents } from "../../lib/db/ledger";
import { listYearOfficers } from "../../lib/db/org";
import { answer, mountConfirm } from "../../test/confirm";
import { allowMotion } from "../../test/motion";
import { OWN_TITLES, makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { Budget, BudgetExecution, BudgetLine, ExecutionLine } from "../../types/budget";
import type { FiscalYearClosing } from "../../types/closing";
import type { Category, LedgerEvent } from "../../types/ledger";
import type { OrgContextValue } from "../../types/org";
import BudgetPage from "../BudgetPage";

vi.mock("../../lib/db/budget");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/org");
vi.mock("../../components/Toast");

const treasurer = role(1, "총무", { can_confirm: true });
const president = role(2, "학회장", { can_approve: true });
const officers = [officer(1, treasurer, "김총무"), officer(2, president, "이학회장")];
const cats = [
  { id: 1, kind: "expense", name: "식비", hidden: false },
  { id: 2, kind: "expense", name: "인쇄", hidden: false },
  { id: 3, kind: "expense", name: "옛항목", hidden: true },
  { id: 9, kind: "income", name: "후원", hidden: false },
] as Category[];
const evs = [{ id: 10, name: "MT", hidden: false }, { id: 11, name: "옛행사", hidden: true }] as LedgerEvent[];

const budget = (id: number, version_no: number, status: Budget["status"], over: Partial<Budget> = {}): Budget => ({
  id, org_id: 1, fiscal_year_id: 2, version_no, title: version_no === 1 ? "본예산" : "추경", status, note: "", created_by: "u1", updated_by: "u1",
  approved_by: status === "draft" ? null : "u2", approved_at: status === "draft" ? null : "2026-03-05T00:00:00Z", created_at: "", updated_at: `2026-03-0${version_no}T00:00:00.123456+00:00`, ...over,
});
const bline = (id: number, budget_id: number, category_id: number, event_id: number | null, amount: number): BudgetLine => ({
  id, org_id: 1, fiscal_year_id: 2, budget_id, category_id, event_id, planned_amount_krw: amount, rationale: "",
});
const xline = (id: number, category_id: number, name: string, planned: number, confirmed: number, pending = 0, event: [number, string] | null = null): ExecutionLine => ({
  id, category_id, category_name: name, event_id: event?.[0] ?? null, event_name: event?.[1] ?? null, planned_krw: planned, rationale: "",
  confirmed_krw: confirmed, pending_krw: pending, remaining_krw: planned - confirmed - pending,
  execution_rate_pct: planned ? Math.round((confirmed * 1000) / planned) / 10 : null,
});
const execOf = (lines: ExecutionLine[]): BudgetExecution => ({
  budget: { id: 1, version_no: 1, title: "본예산", note: "", approved_at: "" },
  lines,
  summary: { planned_krw: 3000, confirmed_krw: 1200, pending_krw: 300, remaining_krw: 1500, execution_rate_pct: 40, unbudgeted_confirmed_krw: 70, unbudgeted_pending_krw: 0 },
});

const names = new Map([["u1", "김총무"], ["u2", "이학회장"]]);
let lines: Record<number, BudgetLine[]>;
const setBudgets = (...budgets: Budget[]) => vi.mocked(listBudgets).mockResolvedValue({ budgets, names });
const openTab = async (name: string) => userEvent.click(screen.getByRole("tab", { name }));
const ctxAs = (userId: string, over: Partial<OrgContextValue> = {}) =>
  makeCtx({ userId, myRoles: userId === "u2" ? [president] : [treasurer], ...over });
const renderPage = (ctx: OrgContextValue) =>
  render(
    <MemoryRouter>
      <BudgetPage ctx={ctx} />
    </MemoryRouter>,
  );

beforeEach(() => {
  lines = {};
  vi.mocked(listBudgets).mockReset();
  setBudgets();
  vi.mocked(getBudgetExecution).mockReset().mockResolvedValue(null);
  vi.mocked(listBudgetLines).mockReset().mockImplementation(async (id: number) => lines[id] ?? []);
  vi.mocked(upsertBudgetDraft).mockReset().mockResolvedValue(5);
  vi.mocked(approveBudget).mockReset().mockResolvedValue();
  vi.mocked(listCategories).mockReset().mockResolvedValue(cats);
  vi.mocked(listEvents).mockReset().mockResolvedValue(evs);
  vi.mocked(listYearOfficers).mockReset().mockResolvedValue(officers);
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names });
  vi.mocked(notify).mockReset();
  mountConfirm();
});

describe("집행률 현황", () => {
  it("승인된 예산이 없으면 안내한다", async () => {
    renderPage(ctxAs("u1"));
    expect(await screen.findByText(/승인된 예산이 없습니다/)).toBeInTheDocument();
  });

  it("요약 카드·줄 표·배지·예산 외 집행을 보인다(확정 기준 배지, 결재 진행 포함 초과는 따로)", async () => {
    setBudgets(budget(1, 1, "approved"));
    vi.mocked(getBudgetExecution).mockResolvedValue(
      execOf([
        xline(1, 1, "식비", 1000, 100),
        xline(2, 2, "인쇄", 1000, 900),
        xline(3, 1, "식비", 500, 600, 0, [10, "MT"]),
        xline(4, 2, "인쇄", 500, 300, 250, [10, "MT"]),
      ]),
    );
    renderPage(ctxAs("u1"));
    const section = await screen.findByRole("region", { name: "집행률 현황" });
    expect(within(section).getAllByText("확정 집행률")[0].closest("div")).toHaveTextContent("40.0%");
    expect(within(section).getByText("총 예산").closest("div")).toHaveTextContent("3,000원");
    const rows = within(section).getAllByRole("row");
    expect(within(rows[1]).queryByText("주의")).toBeNull();
    expect(within(rows[2]).getByText("주의")).toBeInTheDocument();
    expect(within(rows[3]).getByText("초과")).toBeInTheDocument();
    expect(within(rows[4]).queryByText(/주의|^초과$/)).toBeNull();
    expect(within(rows[4]).getByText("결재 진행 포함 시 초과")).toBeInTheDocument();
    expect(within(section).getByText(/예산 외 집행: 확정 70원/)).toBeInTheDocument();
  });
});

describe("편성", () => {
  it("권한 없는 임원(역할 없음)에게는 편집 화면이 없다", async () => {
    renderPage(ctxAs("u3", { myRoles: [] }));
    await screen.findByText(/승인된 예산이 없습니다/);
    expect(screen.queryByRole("tab", { name: "예산 편성" })).toBeNull();
    expect(screen.queryByRole("region", { name: "예산 편성" })).toBeNull();
  });

  it("열려 있지 않은 연도는 편집하지 않고 이유를 말한다", async () => {
    renderPage(ctxAs("u1", { readOnlyReason: "closed", year: year(2, 2026, { status: "closed" }) }));
    await openTab("예산 편성");
    expect(await screen.findByText(/열려 있는 회계연도에서만/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "초안 만들기" })).toBeNull();
  });

  it("마감 요청 중에는 동결 안내만 보인다", async () => {
    vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 5, status: "requested" } as FiscalYearClosing], names });
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    expect(await screen.findByText(/연도 마감 요청 중이라/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "초안 만들기" })).toBeNull();
  });

  it("빈 초안도 저장한다(제목만): 줄은 빈 배열", async () => {
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByText(/본예산 편성/);
    expect(screen.getByRole("button", { name: "초안 만들기" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("제목"), "  본예산 ");
    await userEvent.click(screen.getByRole("button", { name: "초안 만들기" }));
    expect(upsertBudgetDraft).toHaveBeenCalledWith(2, "본예산", "", []);
    await waitFor(() => expect(notify).toHaveBeenCalledWith("예산 초안을 저장했습니다."));
  });

  it("줄을 추가해 저장: 금액은 숫자, 행사·근거가 비면 키를 뺀다, 숨긴 항목은 고를 수 없다", async () => {
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByText(/본예산 편성/);
    await userEvent.type(screen.getByLabelText("제목"), "본예산");
    await userEvent.click(screen.getByRole("button", { name: "+ 줄 추가" }));
    const select = screen.getByLabelText("항목 1");
    expect(within(select).queryByText(/옛항목/)).toBeNull();
    expect(within(select).queryByText("후원")).toBeNull(); // income
    await userEvent.selectOptions(select, "1");
    await userEvent.type(screen.getByLabelText("금액 1"), "1,500");
    await userEvent.click(screen.getByRole("button", { name: "초안 만들기" }));
    expect(upsertBudgetDraft).toHaveBeenCalledWith(2, "본예산", "", [{ category_id: 1, planned_amount_krw: 1500 }]);
  });

  it("같은 항목·행사를 두 번 넣으면 저장할 수 없다", async () => {
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByText(/본예산 편성/);
    await userEvent.type(screen.getByLabelText("제목"), "본예산");
    for (let i = 1; i <= 2; i++) {
      await userEvent.click(screen.getByRole("button", { name: "+ 줄 추가" }));
      await userEvent.selectOptions(screen.getByLabelText(`항목 ${i}`), "1");
      await userEvent.type(screen.getByLabelText(`금액 ${i}`), "5");
    }
    expect(screen.getByText(/2번 줄\(식비\): 같은 항목·행사가 이미 있습니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "초안 만들기" })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("행사 2"), "10"); // another event: allowed
    expect(screen.getByRole("button", { name: "초안 만들기" })).toBeEnabled();
  });

  it("저장 실패는 DB 문구를 보이고 입력을 지키며, 소수 금액은 막는다", async () => {
    vi.mocked(upsertBudgetDraft).mockRejectedValue(new Error("예산 항목 1번: 숨긴 항목은 예산에 넣을 수 없습니다"));
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByText(/본예산 편성/);
    await userEvent.type(screen.getByLabelText("제목"), "본예산");
    await userEvent.click(screen.getByRole("button", { name: "+ 줄 추가" }));
    await userEvent.selectOptions(screen.getByLabelText("항목 1"), "1");
    await userEvent.type(screen.getByLabelText("금액 1"), "1.5");
    expect(screen.getByText(/금액은 0 이상의 정수/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("금액 1"));
    await userEvent.type(screen.getByLabelText("금액 1"), "0"); // 0원 line is allowed
    await userEvent.click(screen.getByRole("button", { name: "초안 만들기" }));
    expect(await screen.findByText("예산 항목 1번: 숨긴 항목은 예산에 넣을 수 없습니다")).toBeInTheDocument();
    expect(screen.getByLabelText("금액 1")).toHaveValue("0");
  });

  it("기존 초안을 불러와 고치고 저장한다", async () => {
    setBudgets(budget(5, 1, "draft"));
    lines[5] = [bline(1, 5, 1, null, 1000)];
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    expect(await screen.findByLabelText("금액 1")).toHaveValue("1000");
    expect(screen.getByRole("button", { name: "초안 저장" })).toBeDisabled(); // nothing changed
    await userEvent.clear(screen.getByLabelText("금액 1"));
    await userEvent.type(screen.getByLabelText("금액 1"), "2000");
    await userEvent.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(upsertBudgetDraft).toHaveBeenCalledWith(2, "본예산", "", [{ category_id: 1, planned_amount_krw: 2000 }]);
  });
});

describe("승인", () => {
  const withDraft = () => {
    setBudgets(budget(5, 1, "draft"));
    lines[5] = [bline(1, 5, 1, null, 1000)];
  };

  it("학회장 자리만 승인 버튼이 있고, 읽은 updated_at을 그대로 넘긴다", async () => {
    withDraft();
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    const button = await screen.findByRole("button", { name: "승인" });
    await userEvent.click(button);
    expect(await answer("예산 승인")).toBe("예산을 승인할까요?\n「본예산」\n\n이전 승인본은 대체되고, 승인된 예산은 고칠 수 없습니다(바꾸려면 추경).");
    expect(approveBudget).toHaveBeenCalledWith(5, "2026-03-01T00:00:00.123456+00:00");
    await waitFor(() => expect(notify).toHaveBeenCalledWith("예산을 승인했습니다."));
  });

  it("총무에게는 승인 버튼이 없고 안내한다", async () => {
    withDraft();
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByLabelText("금액 1");
    expect(screen.queryByRole("button", { name: "승인" })).toBeNull();
    expect(screen.getByText(/승인은 학회장/)).toBeInTheDocument();
  });

  it("승인하는 자리는 조직이 정한 역할 이름으로 부른다", async () => {
    withDraft();
    renderPage(ctxAs("u1", { roles: OWN_TITLES }));
    await openTab("예산 편성");
    expect(await screen.findByText("승인은 회장(공석이면 부회장)만 할 수 있습니다.")).toBeInTheDocument();
  });

  it("저장하지 않은 변경이 있으면 승인할 수 없다", async () => {
    withDraft();
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    await userEvent.type(await screen.findByLabelText("근거 1"), "x");
    expect(screen.getByRole("button", { name: "승인" })).toBeDisabled();
    expect(screen.getByText(/먼저 저장하세요/)).toBeInTheDocument();
  });

  it("줄이 없는 초안은 승인할 수 없다", async () => {
    setBudgets(budget(5, 1, "draft"));
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    await screen.findByLabelText("제목");
    expect(screen.getByRole("button", { name: "승인" })).toBeDisabled();
    expect(screen.getByText(/항목이 1개 이상/)).toBeInTheDocument();
  });

  it("확인 창에서 취소하면 승인하지 않고, 낡은 화면 오류는 그대로 보인다", async () => {
    withDraft();
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "승인" }));
    await answer("취소");
    expect(approveBudget).not.toHaveBeenCalled();
    vi.mocked(approveBudget).mockRejectedValue(new Error("초안이 그 사이 바뀌었습니다. 다시 불러온 뒤 승인하세요"));
    await userEvent.click(screen.getByRole("button", { name: "승인" }));
    await answer("예산 승인");
    expect(await screen.findByText(/그 사이 바뀌었습니다/)).toBeInTheDocument();
  });

  it("낡은 승인 오류 뒤에는 다시 불러오기로 최신 초안을 읽어 새 확인값으로 승인한다", async () => {
    withDraft();
    vi.mocked(approveBudget).mockRejectedValueOnce(new Error("초안이 그 사이 바뀌었습니다"));
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "승인" }));
    await answer("예산 승인");
    await screen.findByText(/그 사이 바뀌었습니다/);
    setBudgets(budget(5, 1, "draft", { updated_at: "2026-03-09T00:00:00.999999+00:00" }));
    await userEvent.click(screen.getByRole("button", { name: "최신 내용 다시 불러오기" }));
    await waitFor(() => expect(screen.queryByText(/그 사이 바뀌었습니다/)).toBeNull());
    await userEvent.click(await screen.findByRole("button", { name: "승인" }));
    await answer("예산 승인");
    expect(approveBudget).toHaveBeenLastCalledWith(5, "2026-03-09T00:00:00.999999+00:00");
  });
});

describe("최신 내용 다시 불러오기", () => {
  it("고치던 내용이 있으면 먼저 묻고, 거절하면 적던 내용이 그대로다", async () => {
    setBudgets(budget(5, 1, "draft"));
    lines[5] = [bline(1, 5, 1, null, 1000)];
    vi.mocked(approveBudget).mockRejectedValueOnce(new Error("초안이 그 사이 바뀌었습니다"));
    renderPage(ctxAs("u2"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "승인" }));
    await answer("예산 승인");
    await screen.findByText(/그 사이 바뀌었습니다/);
    await userEvent.type(screen.getByLabelText("근거 1"), "x");
    const reads = vi.mocked(listBudgets).mock.calls.length;
    const refresh = screen.getByRole("button", { name: "최신 내용 다시 불러오기" });
    await userEvent.click(refresh);
    expect(await answer("취소")).toBe("저장하지 않은 변경을 버릴까요?\n최신 내용을 다시 불러오면 저장하지 않은 변경이 사라질 수 있습니다.");
    expect(listBudgets).toHaveBeenCalledTimes(reads);
    expect(screen.getByLabelText("근거 1")).toHaveValue("x");
    await userEvent.click(refresh);
    await answer("버리고 불러오기");
    await waitFor(() => expect(listBudgets).toHaveBeenCalledTimes(reads + 1));
  });
});

describe("추경 초안 복사", () => {
  const approvedWith = (exec: ExecutionLine[]) => {
    setBudgets(budget(1, 1, "approved"));
    vi.mocked(getBudgetExecution).mockResolvedValue(execOf(exec));
  };

  it("승인본이 있고 초안이 없을 때만 버튼이 있고, 눌러도 저장하지 않고 편집 화면만 채운다", async () => {
    approvedWith([xline(1, 1, "식비", 1000, 0), xline(2, 2, "인쇄", 500, 0, 0, [10, "MT"])]);
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" }));
    expect(upsertBudgetDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("제목")).toHaveValue("본예산 추경");
    expect(screen.getByLabelText("금액 1")).toHaveValue("1000");
    expect(screen.getByLabelText("금액 2")).toHaveValue("500");
    expect(screen.queryByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "초안 만들기" }));
    expect(upsertBudgetDraft).toHaveBeenCalledWith(2, "본예산 추경", "", [
      { category_id: 1, planned_amount_krw: 1000 },
      { category_id: 2, event_id: 10, planned_amount_krw: 500 },
    ]);
  });

  it("그 사이 숨긴 항목·행사의 줄은 표시하고 고치거나 지울 때까지 저장을 막는다", async () => {
    approvedWith([xline(1, 3, "옛항목", 700, 0), xline(2, 1, "식비", 500, 0, 0, [11, "옛행사"])]);
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" }));
    expect(screen.getByText(/1번 줄\(옛항목\): 숨긴 항목입니다/)).toBeInTheDocument();
    expect(screen.getByText(/2번 줄\(식비\): 숨긴 행사입니다/)).toBeInTheDocument();
    expect(screen.getByLabelText("금액 1")).toHaveValue("700"); // the amount stays visible
    expect(screen.getByText(/예산 합계/)).toHaveTextContent("예산 합계 1,200원");
    await userEvent.type(screen.getByLabelText("금액 1"), "x"); // not a number: left out of the sum
    expect(screen.getByText(/예산 합계/)).toHaveTextContent("예산 합계 500원");
    expect(screen.getByRole("button", { name: "초안 만들기" })).toBeDisabled();
    const delButtons = screen.getAllByRole("button", { name: /줄 삭제/ });
    await userEvent.click(delButtons[0]);
    await userEvent.selectOptions(screen.getByLabelText("행사 1"), "10");
    expect(screen.getByRole("button", { name: "초안 만들기" })).toBeEnabled();
  });

  it("복사 취소로 되돌릴 수 있다", async () => {
    approvedWith([xline(1, 1, "식비", 1000, 0)]);
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await userEvent.click(await screen.findByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" }));
    await userEvent.click(screen.getByRole("button", { name: "복사 취소" }));
    expect(screen.getByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" })).toBeInTheDocument();
  });

  it("이미 초안이 있으면 복사 버튼이 없다(초안은 연도에 하나)", async () => {
    setBudgets(budget(5, 2, "draft"), budget(1, 1, "approved"));
    vi.mocked(getBudgetExecution).mockResolvedValue(execOf([xline(1, 1, "식비", 1000, 0)]));
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByRole("button", { name: "초안 저장" });
    expect(screen.queryByRole("button", { name: "현재 승인본을 복사해 추경 초안 만들기" })).toBeNull();
  });
});

describe("버전 이력·비교", () => {
  it("두 버전의 차이를 항목 단위로 보인다", async () => {
    setBudgets(budget(2, 2, "approved"), budget(1, 1, "superseded"));
    lines[1] = [bline(1, 1, 1, null, 1000), bline(2, 1, 2, null, 300)];
    lines[2] = [bline(3, 2, 1, null, 1500), bline(4, 2, 1, 10, 200)];
    renderPage(ctxAs("u1"));
    await openTab("버전 이력");
    const table = await screen.findByRole("table", { name: "버전 비교" });
    const rows = within(table).getAllByRole("row").map((r) => r.textContent);
    expect(rows.some((t) => /식비/.test(t ?? "") && /1,000원/.test(t ?? "") && /1,500원/.test(t ?? "") && /\+500원/.test(t ?? "") && /변경/.test(t ?? ""))).toBe(true);
    expect(rows.some((t) => /인쇄/.test(t ?? "") && /-300원/.test(t ?? "") && /삭제/.test(t ?? ""))).toBe(true);
    expect(rows.some((t) => /식비 · MT/.test(t ?? "") && /추가/.test(t ?? ""))).toBe(true);
    expect(within(table).getByText("합계").closest("tr")).toHaveTextContent("+400원");
    expect(screen.getByRole("table", { name: "버전 비교" })).toBeInTheDocument();
  });

  it("버전이 하나뿐이면 비교 선택이 없다", async () => {
    setBudgets(budget(1, 1, "approved"));
    renderPage(ctxAs("u1"));
    await openTab("버전 이력");
    await screen.findByRole("region", { name: "버전 이력" });
    expect(screen.queryByLabelText("기준 버전")).toBeNull();
  });
});

describe("탭", () => {
  it("처음은 집행률 현황이고, 작성 중인 편성은 다른 탭에 다녀와도 그대로다", async () => {
    renderPage(ctxAs("u1"));
    await screen.findByText(/승인된 예산이 없습니다/);
    expect(screen.getByRole("tab", { name: "집행률 현황" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("region", { name: "예산 편성" })).toBeNull();
    await openTab("예산 편성");
    await userEvent.type(screen.getByLabelText("제목"), "쓰던 예산");
    await openTab("버전 이력");
    expect(screen.queryByRole("region", { name: "예산 편성" })).toBeNull();
    await openTab("예산 편성");
    expect(screen.getByLabelText("제목")).toHaveValue("쓰던 예산");
  });

  it("/ledger/budget#edit로 들어오면 승인 버튼이 있는 예산 편성이 열리고, 이 화면에서 그 링크를 눌러도 바뀐다", async () => {
    setBudgets(budget(5, 1, "draft"));
    lines[5] = [bline(1, 5, 1, null, 100)];
    const at = (path: string) =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <Link to="/ledger/budget#edit">알림</Link>
          <BudgetPage ctx={ctxAs("u2")} />
        </MemoryRouter>,
      );
    const { unmount } = at("/ledger/budget#edit");
    expect(await screen.findByRole("button", { name: "승인" })).toBeVisible();
    unmount();
    at("/ledger/budget");
    await screen.findByRole("tab", { name: "집행률 현황", selected: true });
    await userEvent.click(screen.getByRole("link", { name: "알림" }));
    expect(await screen.findByRole("button", { name: "승인" })).toBeVisible();
    await openTab("집행률 현황");
    await userEvent.click(screen.getByRole("link", { name: "알림" })); // the very same address again
    expect(screen.getByRole("tab", { name: "예산 편성" })).toHaveAttribute("aria-selected", "true");
  });

  it("저장 뒤 다시 읽어도 열려 있던 탭에 남는다", async () => {
    renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await userEvent.type(await screen.findByLabelText("제목"), "본예산");
    await userEvent.click(screen.getByRole("button", { name: "초안 만들기" }));
    await waitFor(() => expect(listBudgets).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("region", { name: "예산 편성" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "예산 편성" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("연도 전환·오류", () => {
  it("읽기 실패는 안내와 다시 불러오기 버튼, 누르면 다시 읽는다", async () => {
    vi.mocked(getBudgetExecution).mockRejectedValueOnce(new Error("x"));
    renderPage(ctxAs("u1"));
    expect(await screen.findByRole("alert")).toHaveTextContent("예산 정보를 불러오지 못했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByText(/승인된 예산이 없습니다/)).toBeInTheDocument();
  });

  it("연도를 바꾸면 이전 연도의 예산을 즉시 버리고 새 연도를 읽는다", async () => {
    setBudgets(budget(1, 1, "approved", { title: "2026 본예산" }));
    vi.mocked(getBudgetExecution).mockImplementation(async (id) => (id === 2 ? execOf([xline(1, 1, "식비", 1000, 0)]) : null));
    const ctx = ctxAs("u1");
    const { rerender } = renderPage(ctx);
    await screen.findByRole("region", { name: "집행률 현황" });
    let release!: () => void;
    vi.mocked(listBudgets).mockImplementation(() => new Promise((res) => (release = () => res({ budgets: [], names }))));
    rerender(
      <MemoryRouter>
        <BudgetPage ctx={{ ...ctx, year: year(1, 2025) }} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region", { name: "집행률 현황" })).toBeNull(); // not the old year's numbers while loading
    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();
    release();
    expect(await screen.findByText(/승인된 예산이 없습니다/)).toBeInTheDocument();
    expect(getBudgetExecution).toHaveBeenLastCalledWith(1);
  });

  it("옛 연도의 늦은 응답은 새 연도 화면을 덮지 않는다", async () => {
    let releaseOld!: () => void;
    vi.mocked(getBudgetExecution).mockImplementation((id) =>
      id === 2 ? new Promise((res) => (releaseOld = () => res(execOf([xline(1, 1, "식비", 1000, 0)])))) : Promise.resolve(null),
    );
    const ctx = ctxAs("u1");
    const { rerender } = renderPage(ctx);
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalledWith(2));
    rerender(
      <MemoryRouter>
        <BudgetPage ctx={{ ...ctx, year: year(1, 2025) }} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/승인된 예산이 없습니다/)).toBeInTheDocument();
    releaseOld();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("region", { name: "집행률 현황" })?.textContent ?? "").not.toMatch(/식비/);
  });
});

describe("줄 삭제 되돌리기", () => {
  const amounts = () => screen.getAllByLabelText(/^금액/).map((el) => (el as HTMLInputElement).value);
  const removeLine = (n: number) => userEvent.click(screen.getByRole("button", { name: `${n}번 줄 삭제` }));
  const action = () => vi.mocked(notify).mock.lastCall![1]!.action!;
  const open = async () => {
    vi.mocked(notify).mockReset();
    setBudgets(budget(5, 1, "draft"));
    lines[5] = [bline(1, 5, 1, null, 1000), bline(2, 5, 2, null, 2000), bline(3, 5, 1, 10, 3000)];
    const view = renderPage(ctxAs("u1"));
    await openTab("예산 편성");
    await screen.findByLabelText("금액 3");
    return view;
  };

  it("지우면 알리고, 되돌리기를 누르면 고치던 값 그대로 원래 자리에 돌아온다", async () => {
    await open();
    await userEvent.type(screen.getByLabelText("금액 2"), "5");
    await removeLine(2);
    expect(amounts()).toEqual(["1000", "3000"]);
    expect(notify).toHaveBeenCalledWith("2번 줄을 지웠습니다.", { action: { label: "되돌리기", onClick: expect.any(Function) } });
    act(() => action().onClick());
    expect(amounts()).toEqual(["1000", "20005", "3000"]);
  });

  it("접히는 동안에도 합계와 저장에서는 이미 빠져 있고, 잇달아 지워도 순서가 섞이지 않는다", async () => {
    allowMotion();
    await open();
    await removeLine(1);
    await removeLine(1); // what was line 2
    const folding = [...document.querySelectorAll<HTMLElement>(".fold")];
    expect(folding.map((f) => [f.inert || f.hasAttribute("inert"), f.querySelector<HTMLInputElement>("[aria-label^=금액]")!.value])).toEqual([[true, "1000"], [true, "2000"], [false, "3000"]]);
    expect(screen.getByText(/예산 합계/)).toHaveTextContent("예산 합계 3,000원");
    act(() => action().onClick()); // on the way: the second one turns around
    await waitFor(() => expect(amounts()).toEqual(["2000", "3000"]));
  });

  it("처음부터 있던 줄은 펼치지 않고, 새로 넣거나 되돌린 줄만 펼친다", async () => {
    await open();
    const unfolds = () => [...document.querySelectorAll(".fold")].map((f) => f.classList.contains("fold-in"));
    expect(unfolds()).toEqual([false, false, false]);
    await userEvent.click(screen.getByRole("button", { name: "+ 줄 추가" }));
    expect(unfolds()).toEqual([false, false, false, true]);
    await removeLine(1);
    act(() => action().onClick());
    expect(unfolds()).toEqual([true, false, false, true]);
  });

  it("저장을 시작하면 되돌리기를 거둔다(그 사이 되돌린 줄은 저장되지 않고 사라진다)", async () => {
    const dismiss = vi.fn();
    vi.mocked(upsertBudgetDraft).mockReturnValue(new Promise(() => {}));
    await open();
    vi.mocked(notify).mockReturnValue(dismiss);
    await removeLine(1);
    expect(dismiss).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(upsertBudgetDraft).toHaveBeenCalledOnce();
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("편집기가 사라지면 되돌릴 줄도 없으므로 알림을 거둔다", async () => {
    const dismiss = vi.fn();
    const view = await open();
    vi.mocked(notify).mockReturnValue(dismiss);
    await removeLine(1);
    expect(dismiss).not.toHaveBeenCalled();
    view.unmount();
    expect(dismiss).toHaveBeenCalledOnce();
  });
});
