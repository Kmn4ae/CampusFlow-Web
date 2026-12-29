import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listClosings } from "../../lib/db/closing";
import { listCategories, listEvents, listTransactions } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { FiscalYearClosing } from "../../types/closing";
import type { Category, Transaction } from "../../types/ledger";
import LedgerListPage from "../LedgerListPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/closing");

const cat = (id: number, kind: "income" | "expense", name: string): Category => ({
  id, org_id: 1, kind, name, sort_order: id, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false,
});
const tx = (id: number, over: Partial<Transaction>): Transaction => ({
  id, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 2, occurred_on: "2026-04-01", amount: 1000,
  summary: `건${id}`, counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record",
  status: "approved", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null,
  created_at: "", updated_at: "", event_id: null,
  evidence_path: "", evidence_hash: "", evidence_fingerprint: "", evidence_total: null, duplicate_suspect: false, ...over,
});

/** The transactions of the list, without its head and its foot. */
const entries = (table: HTMLElement) => [...(table as HTMLTableElement).tBodies[0].rows];
const amounts = (row: HTMLTableRowElement) => [row.cells[4].textContent, row.cells[5].textContent];

function renderPage(ctx = makeCtx()) {
  return render(
    <MemoryRouter initialEntries={["/ledger"]}>
      <Routes>
        <Route path="/ledger" element={<LedgerListPage ctx={ctx} />} />
        <Route path="/ledger/:id" element={<p>상세 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(listCategories).mockResolvedValue([cat(1, "income", "회비"), cat(2, "expense", "행사비")]);
  vi.mocked(listEvents).mockResolvedValue([{ id: 5, org_id: 1, fiscal_year_id: 2, name: "MT", hidden: false, created_at: "" }]);
  vi.mocked(listTransactions).mockResolvedValue([
    tx(1, { kind: "income", category_id: 1, amount: 5000 }),
    tx(2, {}),
    tx(3, { status: "draft", prior_year_correction: true, duplicate_suspect: true, evidence_path: "u1/evidence/a.jpg" }),
  ]);
});

describe("LedgerListPage", () => {
  it("잔액에는 승인된 record 행만 들어간다(승인된 void·미승인 행 제외)", async () => {
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, { kind: "income", category_id: 1, amount: 50000 }),
      tx(2, { amount: 7000 }),
      tx(3, { action: "void", amount: 300 }),
      tx(4, { status: "approving", amount: 11 }),
    ]);
    renderPage();
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.getByText("현재 잔액").parentElement).toHaveTextContent("43,000원");
  });

  it("행사를 적요 옆에 보여주고 행사로 거른다", async () => {
    const user = userEvent.setup();
    vi.mocked(listTransactions).mockResolvedValue([tx(1, { event_id: 5 }), tx(2, {})]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(entries(table)[0].cells[3]).toHaveTextContent(/^건1 · MT /);
    expect(entries(table)[1].cells[3]).not.toHaveTextContent("MT");
    expect(entries(table)).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("행사"), "5");
    expect(entries(table)).toHaveLength(1);
    expect(within(table).getByText("건1")).toBeInTheDocument();
  });

  it("수입과 지출은 제 열에 서고, 장부에 들어간 금액만 색이 있다. 이월금은 수입 열에 이월로 적힌다", async () => {
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, { kind: "income", category_id: 1, amount: 50000 }),
      tx(2, { amount: 7000 }),
      tx(3, { amount: 900, status: "approving" }),
      tx(4, { amount: 300, action: "void", replaces_id: 9 }),
      tx(5, { kind: "carryover", category_id: null, amount: 1000 }),
      tx(6, { amount: 20, status: "replaced" }),
    ]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["번호", "날짜", "항목", "적요", "금액", "수입", "지출", "상태"]);
    expect(entries(table).map((r) => [r.cells[0].textContent, ...amounts(r)])).toEqual([
      ["#1", "50,000원", ""], ["#2", "", "7,000원"], ["#3", "", "900원"], ["#4", "", "300원"], ["#5", "이월1,000원", ""], ["#6", "", "20원"],
    ]);
    const [income, spent, waiting, request, carryover, replaced] = entries(table).map((r) => (r.cells[4].textContent ? r.cells[4] : r.cells[5]));
    expect(income).toHaveClass("text-income");
    expect(spent).toHaveClass("text-expense");
    expect(carryover).not.toHaveClass("text-income");
    for (const cell of [waiting, request, replaced]) expect(cell).toHaveClass("text-ink-muted");
    // On a phone the two are one column: of each row only the cell that holds the amount is there
    for (const r of entries(table)) expect([r.cells[4], r.cells[5]].filter((c) => c.classList.contains("max-sm:hidden")).map((c) => c.textContent)).toEqual([""]);
    expect(entries(table)[3]).toHaveTextContent("취소 요청"); // not a second expense
    expect(entries(table)[4].cells[2]).toHaveTextContent("이월금");
  });

  it("표의 끝에 거른 결과의 승인 합계와 순액을 적고, 이월금·대기·취소 요청은 넣지 않는다", async () => {
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, { kind: "income", category_id: 1, amount: 50000 }),
      tx(2, { amount: 7000 }),
      tx(3, { amount: 900, status: "approving" }),
      tx(4, { amount: 300, action: "void", replaces_id: 9 }),
      tx(5, { kind: "carryover", category_id: null, amount: 1000 }),
    ]);
    renderPage();
    const table = (await screen.findByRole("table", { name: "거래 목록" })) as HTMLTableElement;
    const foot = () => [...table.tFoot!.rows].map((r) => [...r.cells].map((c) => c.textContent));
    expect(foot()).toEqual([["", "승인 2건 · 이월금 제외합계", "50,000원", "7,000원", ""], ["", "수입 − 지출순액", "43,000원", ""]]);
    expect(table.tFoot).toHaveClass("print:table-row-group"); // a table-footer-group is printed on every sheet
    await userEvent.selectOptions(screen.getByLabelText("종류"), "expense");
    expect(foot()).toEqual([["", "승인 1건 · 이월금 제외합계", "0원", "7,000원", ""], ["", "수입 − 지출순액", "-7,000원", ""]]);
  });

  it("증빙 없는 일반 지출은 적요 옆에 그렇게 적는다. 수입·환불·취소 요청과 장부에서 빠진 거래에는 적지 않는다", async () => {
    vi.mocked(listCategories).mockResolvedValue([cat(1, "income", "회비"), cat(2, "expense", "행사비"), { ...cat(3, "expense", "환불"), student_refund: true }]);
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, {}),
      tx(2, { status: "draft" }),
      tx(3, { evidence_path: "u1/evidence/a.jpg" }),
      tx(4, { kind: "income", category_id: 1 }),
      tx(5, { category_id: 3 }),
      tx(6, { action: "void" }),
      ...(["cancelled", "replaced", "voided"] as const).map((status, i) => tx(7 + i, { status })),
    ]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(entries(table).filter((r) => r.textContent!.includes("증빙 없음")).map((r) => r.cells[0].textContent)).toEqual(["#1", "#2"]);
    expect(within(table).getAllByText("증빙 없음")[0].closest("td")).toHaveTextContent(/^건1/); // beside the summary, on a phone too
  });

  it("종류·항목·상태 필터로 표를 좁히고 행 클릭 시 상세로 이동한다", async () => {
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(entries(table)).toHaveLength(3);
    for (const text of ["임시저장", "전년도 정정", "중복 의심", "증빙"]) {
      const [phone, wide] = within(table).getAllByText(text); // a phone has no room for the column: it reads them under the summary
      expect(phone.parentElement).toHaveClass("lg:hidden");
      expect(wide.closest("td")).toHaveClass("max-lg:hidden");
    }

    await user.selectOptions(screen.getByLabelText("종류"), "expense");
    expect(entries(table)).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("상태"), "draft");
    expect(entries(table)).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("항목"), "1");
    expect(screen.getByText("조건에 맞는 거래가 없습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull(); // no column heads over nothing
    await user.selectOptions(screen.getByLabelText("항목"), "");

    await user.click(screen.getByText("건3"));
    expect(screen.getByText("상세 화면")).toBeInTheDocument();
  });

  it("알림의 주소는 내 반려 거래만 걸러 열고, 이미 장부에 있어도 다른 조건을 지우고 새로 읽는다", async () => {
    const user = userEvent.setup();
    vi.mocked(listTransactions).mockReset().mockResolvedValue([
      tx(1, { status: "rejected" }),
      tx(2, { status: "rejected", author_id: "u9" }),
      tx(3, { status: "rejected" }),
      tx(4, {}),
    ]);
    render(
      <MemoryRouter initialEntries={["/ledger"]}>
        <Link to="/ledger?status=rejected&mine=1">알림</Link>
        <Link to="/ledger">장부 메뉴</Link>
        <LedgerListPage ctx={makeCtx()} />
      </MemoryRouter>,
    );
    const rows = async () => entries(await screen.findByRole("table", { name: "거래 목록" })).map((r) => /건\d/.exec(r.textContent)![0]);
    expect(await rows()).toEqual(["건1", "건2", "건3", "건4"]);
    await user.type(screen.getByLabelText("적요 검색"), "건1");
    expect(await rows()).toEqual(["건1"]);
    await user.click(screen.getByRole("link", { name: "장부 메뉴" }));
    expect(screen.getByLabelText("적요 검색")).toHaveValue("건1"); // the menu keeps what was chosen, as before
    await user.click(screen.getByRole("link", { name: "알림" }));
    expect(await rows()).toEqual(["건1", "건3"]);
    expect(listTransactions).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("상태")).toHaveValue("rejected");
    const mine = screen.getByRole("checkbox", { name: "내가 작성한 거래만" });
    expect(mine).toBeChecked();
    await user.click(mine);
    expect(await rows()).toEqual(["건1", "건2", "건3"]);
    await user.click(screen.getByRole("link", { name: "알림" })); // the same address again
    expect(await rows()).toEqual(["건1", "건3"]);
  });

  it("주소의 상태가 없는 말이면 거르지 않는다", async () => {
    render(
      <MemoryRouter initialEntries={["/ledger?status=constructor"]}>
        <LedgerListPage ctx={makeCtx()} />
      </MemoryRouter>,
    );
    expect(entries(await screen.findByRole("table", { name: "거래 목록" }))).toHaveLength(3);
    expect(screen.getByLabelText("상태")).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "내가 작성한 거래만" })).not.toBeChecked();
  });

  it("행마다 날짜 칸이 상세 링크라 키보드(Tab·Enter)로도 열리고, 표는 가로 스크롤 상자 안에 있다", async () => {
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(table.parentElement).toHaveClass("overflow-x-auto");
    const link = within(table).getAllByRole("link", { name: "2026-04-01" })[0];
    expect(link).toHaveAttribute("href", "/ledger/1");
    expect(within(table).queryAllByRole("row").some((r) => r.hasAttribute("tabindex"))).toBe(false); // one tab stop per row, not two
    link.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("상세 화면")).toBeInTheDocument();
  });

  it("읽기 전용이면 거래 작성 링크를 숨긴다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.queryByText("거래 작성")).not.toBeInTheDocument();
  });

  it("쓰기 가능하면 거래 작성 링크를 보여준다", async () => {
    renderPage();
    expect(await screen.findByRole("link", { name: "거래 작성" })).toHaveAttribute("href", "/ledger/new");
  });

  it("조회 실패 시 한국어 오류를 보여준다", async () => {
    vi.mocked(listTransactions).mockRejectedValue(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("장부를 불러오지 못했습니다.");
  });

  it("머리에는 거래 작성만 있다: 다른 화면은 메뉴로 간다", async () => {
    renderPage();
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.getByRole("link", { name: "거래 작성" })).toHaveAttribute("href", "/ledger/new");
    for (const name of ["예산", "행사", "결산", "연도 마감", "은행 대조", "회비 설정"]) {
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
  });

  it("읽기 전용 연도에서는 거래 작성이 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.queryByRole("link", { name: "거래 작성" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "거래 작성" })).not.toBeInTheDocument();
  });

  it("마감 요청 중이면 거래 작성은 눌리지 않고, 빈 목록도 작성을 권하지 않는다", async () => {
    vi.mocked(listTransactions).mockResolvedValue([]);
    const view = renderPage();
    expect(await screen.findByText("'거래 작성'으로 첫 거래를 적어 주세요.")).toBeInTheDocument();
    view.unmount();
    vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 5, fiscal_year_id: 2, status: "requested" } as FiscalYearClosing], names: new Map() });
    renderPage();
    expect(await screen.findByRole("button", { name: "거래 작성" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "거래 작성" })).not.toBeInTheDocument();
    expect(await screen.findByText("아직 거래가 없습니다.")).toBeInTheDocument();
    expect(screen.queryByText(/첫 거래를 적어/)).not.toBeInTheDocument();
    expect(listClosings).toHaveBeenLastCalledWith(2);
  });

  it("읽는 동안에도 제목과 거래 작성은 있고, 목록 자리에는 뼈대를 보인다", async () => {
    let done!: (rows: Transaction[]) => void;
    vi.mocked(listTransactions).mockReturnValue(new Promise((r) => (done = r)));
    renderPage();
    expect(screen.getByRole("heading", { name: "장부" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "거래 작성" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중…");
    done([tx(1, {})]);
    expect(await screen.findByRole("table", { name: "거래 목록" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("적요 검색과 기간으로 거르고, 합계는 승인된 record 행의 수입·지출·순액이다", async () => {
    const user = userEvent.setup();
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, { kind: "income", category_id: 1, amount: 50000, summary: "MT 회비", occurred_on: "2026-05-01" }),
      tx(2, { amount: 7000, summary: "mt 간식", occurred_on: "2026-05-31" }),
      tx(3, { amount: 900, summary: "MT 버스", status: "approving", occurred_on: "2026-05-10" }),
      tx(4, { amount: 300, summary: "MT 취소", action: "void", occurred_on: "2026-05-10" }),
      tx(5, { kind: "carryover", category_id: null, amount: 1000, summary: "이월", occurred_on: "2026-03-01" }),
      tx(6, { amount: 20, summary: "전년 정정", prior_year_correction: true, occurred_on: "2025-12-01" }),
    ]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    const bar = screen.getByRole("group", { name: "검색 결과 합계" });
    // unfiltered: the same income and expense as the cards, the carryover in neither
    expect(bar).toHaveTextContent("검색 결과 6건 · 이월금을 뺀 승인 3건 합계수입50,000원지출7,020원순액42,980원");
    const cards = screen.getByLabelText("잔액 요약");
    expect(cards).toHaveTextContent("수입50,000원");
    expect(cards).toHaveTextContent("지출7,020원");
    // the whole year as a range keeps the 전년도 정정 row
    await user.type(screen.getByLabelText("시작일"), "2026-03-01");
    await user.type(screen.getByLabelText("종료일"), "2027-02-28");
    expect(bar).toHaveTextContent("수입50,000원지출7,020원");
    // both ends are inside the range
    await user.clear(screen.getByLabelText("시작일"));
    await user.type(screen.getByLabelText("시작일"), "2026-05-01");
    await user.clear(screen.getByLabelText("종료일"));
    await user.type(screen.getByLabelText("종료일"), "2026-05-31");
    expect(entries(table)).toHaveLength(4);
    await user.type(screen.getByLabelText("적요 검색"), "  Mt 간 ");
    expect(entries(table)).toHaveLength(1);
    expect(bar).toHaveTextContent("검색 결과 1건 · 이월금을 뺀 승인 1건 합계수입0원지출7,000원순액-7,000원");
  });

  it("시작일이 종료일보다 뒤면 안내하고 날짜 조건을 빼며 합계를 숨긴다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("table", { name: "거래 목록" });
    await user.type(screen.getByLabelText("시작일"), "2026-06-01");
    await user.type(screen.getByLabelText("종료일"), "2026-05-01");
    expect(screen.getByRole("alert")).toHaveTextContent("날짜 조건은 적용하지 않았습니다");
    const table = screen.getByRole<HTMLTableElement>("table", { name: "거래 목록" }); // another one: after 시작일 alone the list was empty
    expect(entries(table)).toHaveLength(3);
    expect(screen.queryByRole("group", { name: "검색 결과 합계" })).not.toBeInTheDocument();
    expect(table.tFoot).toBeNull();
  });

  it("연도가 바뀌면 시작일·종료일을 비운다", async () => {
    const user = userEvent.setup();
    const view = (ctx: ReturnType<typeof makeCtx>) => (
      <MemoryRouter>
        <LedgerListPage ctx={ctx} />
      </MemoryRouter>
    );
    const ctx = makeCtx();
    const { rerender } = render(view(ctx));
    await user.type(await screen.findByLabelText("시작일"), "2026-06-01");
    await user.type(screen.getByLabelText("종료일"), "2026-07-01");
    rerender(view(makeCtx({ year: { ...ctx.year!, id: 3 } })));
    expect(await screen.findByLabelText("시작일")).toHaveValue("");
    expect(screen.getByLabelText("종료일")).toHaveValue("");
  });

  it("수정됨·취소 승인됨 행만 취소선을 긋고, 취소·반려는 흐리게만 한다", async () => {
    vi.mocked(listTransactions).mockResolvedValue([
      tx(1, { status: "replaced" }),
      tx(2, { status: "voided" }),
      tx(3, { status: "rejected" }),
    ]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    for (const name of ["건1", "건2"]) {
      expect(within(table).getByText(name)).toHaveClass("line-through");
      expect(within(table).getByText(name).closest("tr")).toHaveClass("text-ink-muted");
    }
    expect(within(table).getAllByText("수정됨")).toHaveLength(2); // the column, and the phone's line
    expect(within(table).getAllByText("취소 승인됨")).toHaveLength(2);
    expect(within(table).getByText("건3")).not.toHaveClass("line-through");
    expect(within(table).getByText("건3").closest("tr")).toHaveClass("text-ink-muted");
  });
});
