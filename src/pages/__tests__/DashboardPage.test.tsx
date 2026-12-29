import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countEvidenceNeeded, listBankRows } from "../../lib/db/bank";
import { getBudgetExecution, listBudgetLines, listBudgets } from "../../lib/db/budget";
import { listClosings, listHandoverAcknowledgements } from "../../lib/db/closing";
import { listYearOfficers } from "../../lib/db/org";
import type { Budget, BudgetExecution, BudgetLine, ExecutionLine } from "../../types/budget";
import { listCategories, listLedgerEntries, listMyRejected, listTransactions, loadFeeData, myInbox, myRequestInbox } from "../../lib/db/ledger";
import type { BankRow } from "../../types/bank";
import type { Category, ChangeRequest, Student, Transaction } from "../../types/ledger";
import type { FiscalYearClosing, HandoverAck } from "../../types/closing";
import { makeCtx, officer, role, year } from "../../test/orgFixtures";
import DashboardPage from "../DashboardPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/bank");
vi.mock("../../lib/db/budget");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/org");

const tx = (id: number, kind: Transaction["kind"], amount: number, more: Partial<Transaction> = {}) =>
  ({ id, kind, amount, occurred_on: "2026-03-01", category_id: null, summary: "", ...more }) as Transaction;
const renderDash = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <DashboardPage ctx={ctx} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(listHandoverAcknowledgements).mockReset().mockResolvedValue({ acks: [], names: new Map() });
  vi.mocked(getBudgetExecution).mockReset().mockResolvedValue(null);
  vi.mocked(loadFeeData).mockReset().mockResolvedValue({ students: [], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
  vi.mocked(listLedgerEntries).mockReset().mockResolvedValue([]);
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
  vi.mocked(listMyRejected).mockReset().mockResolvedValue([]);
  vi.mocked(listBudgets).mockReset().mockResolvedValue({ budgets: [], names: new Map() });
  vi.mocked(countEvidenceNeeded).mockReset().mockResolvedValue(0);
  vi.mocked(listBankRows).mockReset();
  vi.mocked(listTransactions).mockReset();
  vi.mocked(listCategories).mockReset().mockResolvedValue([
    { id: 1, name: "학생회비" } as Category,
    { id: 2, name: "식비" } as Category,
  ]);
});

afterEach(() => vi.useRealTimers());

describe("DashboardPage", () => {
  it("잔액 카드와 승인 요청 대기 건수 링크를 보여준다", async () => {
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 1000), tx(2, "income", 500), tx(3, "expense", 200)]);
    vi.mocked(myInbox).mockResolvedValue([tx(4, "expense", 1), tx(5, "expense", 1)]);
    renderDash();
    expect(await screen.findByText("1,300원")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "승인 요청 대기 2건" })).toHaveAttribute("href", "/inbox");
    expect(listLedgerEntries).toHaveBeenCalledWith(2);
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("승인 요청 건수는 거래와 변경 요청의 합이다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(4, "expense", 1)]);
    vi.mocked(myRequestInbox).mockResolvedValue([{ id: 1 } as ChangeRequest, { id: 2 } as ChangeRequest]);
    renderDash();
    expect(await screen.findByRole("link", { name: "승인 요청 대기 3건" })).toBeInTheDocument();
  });

  it("장부 조회가 실패해도 기존 내용은 유지하고 안내만 보여준다", async () => {
    vi.mocked(listLedgerEntries).mockImplementation(() => Promise.reject(new Error("boom")));
    renderDash();
    expect(await screen.findByRole("alert")).toHaveTextContent("장부 정보를 불러오지 못했습니다.");
    expect(screen.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /승인 요청/ })).toBeNull();
  });

  it("조직·연도·기간·상태를 보여주고 내 역할은 톱 바로 옮겨 여기엔 없다", () => {
    renderDash();
    expect(screen.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(screen.getByText("2026년도 · 도약")).toBeInTheDocument();
    expect(screen.getByText("2026-03-01 ~ 2027-02-28")).toBeInTheDocument();
    expect(screen.getByText("진행 중")).toBeInTheDocument();
    expect(screen.queryByText("내 역할")).toBeNull();
  });

  it("읽기 전용 사유를 상태 배지로 보여준다", () => {
    renderDash(makeCtx({ myRoles: [], readOnlyReason: "closed" }));
    expect(screen.getByText("마감됨")).toBeInTheDocument();
  });

  describe("누르지 않아도 보이는 수입·지출 개요", () => {
    const overview = () => screen.findByRole("region", { name: "수입·지출 개요" });
    const months = (panel: HTMLElement) => within(within(panel).getByRole("list", { name: "월별 금액" })).getAllByRole("listitem");

    it("달마다 수입과 지출을 막대로 세운다. 이월금은 수입이 아니고, 오지 않은 달은 자리만 있다", async () => {
      vi.setSystemTime("2026-06-30T15:30:00Z"); // 7월 in Korea
      vi.mocked(listLedgerEntries).mockResolvedValue([
        tx(1, "carryover", 9000),
        tx(2, "income", 500, { category_id: 1, occurred_on: "2026-04-02" }),
        tx(3, "expense", 200, { category_id: 2, occurred_on: "2026-05-03" }),
      ]);
      renderDash();
      const panel = await overview();
      const columns = [...within(panel).getByRole("img", { name: "월별 수입·지출 막대그래프" }).children];
      expect(columns).toHaveLength(12);
      const heights = columns.map((c) => [...c.children].map((bar) => Math.round(parseFloat((bar as HTMLElement).style.height))));
      expect(heights).toEqual([[0, 0], [83, 0], [0, 33], ...Array(9).fill([0, 0])]); // of an axis that ends at 600원
      expect(months(panel).map((m) => m.getAttribute("aria-label"))).toEqual([
        "3월 · 수입 0원 · 지출 0원 · 월말 잔액 9,000원",
        "4월 · 수입 500원 · 지출 0원 · 월말 잔액 9,500원",
        ...["5월 · 수입 0원 · 지출 200원", "6월 · 수입 0원 · 지출 0원", "7월 · 수입 0원 · 지출 0원"].map((m) => `${m} · 월말 잔액 9,300원`),
      ]);
    });

    it("지출이 많은 항목부터 다섯 개를 보이고 나머지는 하나로 묶는다. 여섯 개까지는 묶지 않는다", async () => {
      const spent = (n: number) => Array.from({ length: n }, (_, i) => tx(i + 1, "expense", 100 * (i + 1), { category_id: i + 1 }));
      const rows = async () => within(within(await overview()).getByText("항목별 지출").closest("figure")!).getAllByRole("listitem").map((li) => li.textContent);
      vi.mocked(listCategories).mockResolvedValue(Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: `항목${i + 1}` }) as Category));
      vi.mocked(listLedgerEntries).mockResolvedValue(spent(8)); // 3,600원
      renderDash();
      expect(await rows()).toEqual(["항목8800원22%", "항목7700원19%", "항목6600원17%", "항목5500원14%", "항목4400원11%", "그 밖 3개600원17%"]);
      cleanup();
      vi.mocked(listLedgerEntries).mockResolvedValue(spent(6));
      renderDash();
      expect(await rows()).toHaveLength(6);
      expect(screen.queryByText(/그 밖/)).toBeNull();
    });

    it("쓴 돈이 있으면 비율을 0%로 적지 않는다", async () => {
      vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "expense", 1_000_000, { category_id: 1 }), tx(2, "expense", 1_000, { category_id: 2 })]);
      renderDash();
      const figure = within(await overview()).getByRole("heading", { name: "항목별 지출", level: 3 }).closest("figure")!;
      expect(within(figure).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["학생회비1,000,000원100%", "식비1,000원<1%"]);
    });

    it("탭 키로는 한 번만 서고 화살표로 달을 오가며, 가리킨 달의 금액이 뜨고 Esc로 닫힌다", async () => {
      vi.setSystemTime("2027-02-10T00:00:00Z");
      vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "income", 500, { occurred_on: "2026-04-02" })]);
      renderDash();
      const all = months(await overview());
      expect(all.filter((m) => m.tabIndex === 0)).toEqual([all[0]]);
      act(() => all[0].focus());
      await userEvent.keyboard("{ArrowRight}");
      expect(all[1]).toHaveFocus();
      expect(screen.getByRole("tooltip")).toHaveTextContent("4월수입 500원지출 0원월말 잔액 500원");
      await userEvent.keyboard("{Escape}"); // it lies over other months
      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(all[1]).toHaveFocus();
      await userEvent.keyboard("{ArrowLeft}{ArrowLeft}"); // stops at the first
      expect(all[0]).toHaveFocus();
      expect(screen.getByRole("tooltip")).toHaveTextContent("3월수입 0원");
    });

    it("금액을 누르면 그 자리에 그 금액의 그래프가 서고, 다시 누르면 개요로 돌아온다", async () => {
      vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "income", 500, { category_id: 1 })]);
      renderDash();
      await overview();
      const card = screen.getByRole("button", { name: "총 수입 500원" });
      await userEvent.click(card);
      expect(screen.getByRole("region", { name: "상세 그래프" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "수입·지출 개요" })).toBeNull();
      await userEvent.click(card);
      expect(await overview()).toBeInTheDocument();
    });

    it("승인된 수입·지출이 없으면(이월금만 있어도) 빈 그래프 대신 안내한다", async () => {
      for (const rows of [[], [tx(1, "carryover", 9000)]]) {
        vi.mocked(listLedgerEntries).mockResolvedValue(rows);
        renderDash();
        const panel = await overview();
        expect(panel).toHaveTextContent("그래프로 보일 거래가 아직 없습니다.");
        expect(within(panel).queryByRole("img")).toBeNull();
        cleanup();
      }
    });
  });

  it("카드를 누르면 그 상세 그래프가 열리고, 같은 카드를 다시 누르면 접힌다", async () => {
    vi.mocked(listLedgerEntries).mockResolvedValue([
      tx(1, "carryover", 1000, { summary: "첫 해 이월" }),
      tx(2, "income", 500, { category_id: 1, occurred_on: "2026-04-02" }),
      tx(3, "expense", 200, { category_id: 2, occurred_on: "2026-05-03" }),
    ]);
    const user = userEvent.setup();
    renderDash();
    const card = await screen.findByRole("button", { name: "총 수입 500원" });
    expect(card).toHaveAttribute("aria-pressed", "false");
    await user.click(card);
    expect(card).toHaveAttribute("aria-pressed", "true");
    const panel = screen.getByRole("region", { name: "상세 그래프" });
    expect(within(panel).getByText("항목별 수입")).toBeInTheDocument();
    expect(within(panel).getByText("학생회비")).toBeInTheDocument();
    expect(within(panel).getByText("월별 수입")).toBeInTheDocument();
    await user.click(card);
    expect(screen.queryByRole("region", { name: "상세 그래프" })).toBeNull();
  });

  it("다른 카드를 누르면 그 카드의 그래프로 바뀌고, 데이터가 없으면 안내한다", async () => {
    const user = userEvent.setup();
    renderDash();
    await user.click(await screen.findByRole("button", { name: /총 지출/ }));
    expect(screen.getByText("승인된 지출이 없습니다.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "현재 잔액 0원" }));
    expect(screen.getByRole("button", { name: /총 지출/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("승인된 거래가 없습니다.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /이월금/ }));
    expect(screen.getByText("승인된 이월금이 없습니다.")).toBeInTheDocument();
    expect(screen.getByText("자금 구성")).toBeInTheDocument();
  });

  it("현재 잔액 카드는 누적 잔액 선 그래프와 월별 요약을 보여준다", async () => {
    vi.setSystemTime("2027-02-10T00:00:00Z"); // the last month of the year has come
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 1000), tx(2, "expense", 300, { occurred_on: "2026-04-10" })]);
    const user = userEvent.setup();
    renderDash();
    await user.click(await screen.findByRole("button", { name: /현재 잔액/ }));
    expect(screen.getByRole("img", { name: /월별 누적 잔액 추이, 2월 말 700원/ })).toBeInTheDocument();
    const months = within(screen.getByRole("list", { name: "월별 금액" })).getAllByRole("listitem");
    expect(months).toHaveLength(12); // every month of the year, 3월 … 2월
    expect(within(screen.getByText("월별 누적 잔액").closest("figure")!).getByText("1,000원")).toBeInTheDocument(); // a gridline
    await user.hover(months[1]);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("4월");
    expect(tip).toHaveTextContent("지출 300원");
    expect(tip).toHaveTextContent("월말 잔액 700원");
    await user.unhover(months[1]);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.getByRole("table", { name: "월별 수입·지출 요약" })).toBeInTheDocument();
  });

  it.each([
    ["한국 시각으로 이번 달까지", "2026-06-30T15:30:00Z", "2026-04-10", "7월", 5],
    ["앞선 날짜로 적힌 거래가 있으면 그 달까지", "2026-06-30T15:30:00Z", "2026-09-02", "9월", 7],
    ["시작 전인 연도는 전년도 정정만 있어도 첫 달은", "2026-01-05T00:00:00Z", "2025-12-20", "3월", 1],
    ["지난 연도는 끝까지", "2028-01-05T00:00:00Z", "2026-04-10", "2월", 12],
  ])("오지 않은 달의 월말 잔액은 말하지 않는다: %s", async (_, now, spentOn, last, count) => {
    vi.setSystemTime(now);
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 1000, { occurred_on: spentOn }), tx(2, "expense", 300, { occurred_on: spentOn })]);
    renderDash();
    await userEvent.click(await screen.findByRole("button", { name: /현재 잔액/ }));
    expect(screen.getByRole("img", { name: `월별 누적 잔액 추이, ${last} 말 700원` })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "월별 금액" })).getAllByRole("listitem")).toHaveLength(count);
    expect(within(screen.getByRole("table", { name: "월별 수입·지출 요약" })).getAllByRole("row")).toHaveLength(count + 1);
  });

  it("그래프의 마지막 달을 가리킨 채 달 수가 적은 연도로 옮겨도 화면이 깨지지 않는다", async () => {
    vi.setSystemTime("2026-06-30T15:30:00Z");
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 1000)]);
    const ctx = makeCtx();
    const { rerender } = renderDash({ ...ctx, year: ctx.years[1] }); // 2025: over, all twelve months
    await userEvent.click(await screen.findByRole("button", { name: /현재 잔액/ }));
    fireEvent.mouseEnter(within(screen.getByRole("list", { name: "월별 금액" })).getAllByRole("listitem")[11]);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    rerender(<MemoryRouter><DashboardPage ctx={ctx} /></MemoryRouter>); // 2026: five so far
    expect(await screen.findByRole("button", { name: /현재 잔액/ })).toBeInTheDocument();
  });

  it("최근 승인 거래는 이월금을 뺀 수입·지출 5건을 거래일이 늦은 순(같은 날은 나중에 적은 순)으로 보인다", async () => {
    const entries = [
      tx(1, "carryover", 9000, { summary: "이월", occurred_on: "2026-12-31" }), // the latest date, and still not in it
      tx(2, "income", 500, { summary: "회비", category_id: 1, occurred_on: "2026-05-01" }),
      tx(3, "expense", 100, { summary: "가장 오래된 지출", occurred_on: "2026-03-02" }),
      tx(4, "expense", 200, { summary: "간식", category_id: 2, occurred_on: "2026-05-01" }),
      tx(5, "expense", 300, { summary: "버스", occurred_on: "2026-04-10" }),
      tx(6, "income", 700, { summary: "후원", occurred_on: "2026-04-20" }),
      tx(7, "expense", 400, { summary: "인쇄", occurred_on: "2026-06-30" }),
    ];
    const order = entries.map((t) => t.id);
    vi.mocked(listLedgerEntries).mockResolvedValue(entries);
    renderDash();
    const section = await screen.findByRole("region", { name: "최근 승인 거래" });
    const rows = within(within(section).getByRole("list")).getAllByRole("link");
    expect(rows.map((a) => a.getAttribute("href"))).toEqual(["/ledger/7", "/ledger/4", "/ledger/2", "/ledger/6", "/ledger/5"]);
    expect(rows[1]).toHaveTextContent("간식2026-05-01 · 식비−200원");
    expect(rows[2]).toHaveTextContent("회비2026-05-01 · 학생회비+500원");
    expect(rows[0]).toHaveTextContent("인쇄2026-06-30−400원"); // no category, no stray separator
    expect(within(section).getByRole("link", { name: "장부 전체 보기" })).toHaveAttribute("href", "/ledger");
    expect(entries.map((t) => t.id)).toEqual(order); // the charts read the same rows
    expect(listLedgerEntries).toHaveBeenCalledTimes(1);
  });

  it("이월금만 있는 연도는 최근 거래가 없다고 알린다", async () => {
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 9000)]);
    renderDash();
    const section = await screen.findByRole("region", { name: "최근 승인 거래" });
    expect(section).toHaveTextContent("승인된 수입·지출이 아직 없습니다.");
    expect(within(section).queryByRole("list")).toBeNull();
  });

  it("잔액 카드에서 바로 작성하고 장부로 간다; 읽기 전용이면 작성이 없고, 마감 요청 중이면 눌리지 않는다", async () => {
    renderDash();
    const actions = async () => within(await screen.findByRole("group", { name: "잔액 요약" }));
    expect((await actions()).getByRole("link", { name: "거래 작성" })).toHaveAttribute("href", "/ledger/new");
    expect((await actions()).getByRole("link", { name: "장부 보기" })).toHaveAttribute("href", "/ledger");
    cleanup();
    renderDash(makeCtx({ readOnlyReason: "closed" }));
    expect((await actions()).getByRole("link", { name: "장부 보기" })).toBeInTheDocument();
    expect(screen.queryByText("거래 작성")).toBeNull();
    cleanup();
    vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 5, fiscal_year_id: 2, status: "requested" } as FiscalYearClosing], names: new Map() });
    renderDash();
    expect((await actions()).getByRole("button", { name: "거래 작성" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "거래 작성" })).toBeNull();
    expect(screen.getByText("마감 요청 중")).toBeInTheDocument(); // the title does not go on saying 진행 중
    expect(screen.queryByText("진행 중")).toBeNull();
  });

  it("장부를 읽는 동안은 뼈대만 보이고, 실패하면 오류로 바뀐다", async () => {
    let fail!: (e: Error) => void;
    vi.mocked(listLedgerEntries).mockReturnValue(new Promise((_, no) => (fail = no)));
    renderDash();
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중…");
    expect(screen.getByRole("heading", { name: "컴퓨터학과" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "잔액 요약" })).toBeNull();
    fail(new Error("x"));
    expect(await screen.findByRole("alert")).toHaveTextContent("장부 정보를 불러오지 못했습니다.");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("region", { name: "최근 승인 거래" })).toBeNull();
  });

  it("명단을 읽을 수 있으면 학생 명단 특이사항을 인원수로만 보여주고(금액 카드 없음), 아니면 명단을 부르지도 않는다", async () => {
    const student = (id: number, status: "enrolled" | "unknown" = "enrolled"): Student => ({
      id, org_id: 1, student_no: `202600000${id}`, name: `학생${id}`, status, cohort: 2026, created_at: "", updated_at: "", entry_type: "regular",
    });
    vi.mocked(loadFeeData).mockResolvedValue({
      students: [student(1), student(2), student(3, "unknown")],
      fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 300000, created_at: "", updated_at: "" }],
      payments: [{ id: 1, org_id: 1, student_id: 2, source: "legacy", transaction_id: null, amount: 100000, basis: "excel", request_id: 1, created_at: "" }],
      entries: [], refunds: [], refundEntries: [], openRefunds: [],
    });
    renderDash();
    const link = await screen.findByRole("link", { name: /학생 명단 특이사항/ });
    expect(link).toHaveTextContent("미납 1명 · 금액 불일치 1명 · 상태 확인 필요 1명");
    expect(link).toHaveAttribute("href", "/students");
    expect(screen.queryByText("받아야 할 금액")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "학생회비" })).not.toBeInTheDocument();
    cleanup();
    vi.mocked(loadFeeData).mockClear();
    renderDash(makeCtx({ canReadRoster: false }));
    await screen.findByText("승인 요청 대기 0건");
    expect(screen.queryByRole("link", { name: /학생 명단 특이사항/ })).not.toBeInTheDocument();
    expect(loadFeeData).not.toHaveBeenCalled();
  });

  it("명단 조회가 실패하면 그 줄만 오류를 보이고 나머지는 그대로다", async () => {
    vi.mocked(loadFeeData).mockRejectedValue(new Error("x"));
    renderDash();
    expect(await screen.findByText("학생 명단 정보를 불러오지 못했습니다.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "승인 요청 대기 0건" })).toBeInTheDocument();
  });

  it("증빙 필요 건수 링크는 은행 대조로 간다", async () => {
    vi.mocked(countEvidenceNeeded).mockResolvedValue(3);
    renderDash();
    expect(await screen.findByRole("link", { name: "증빙 필요 3건 거래와 연결 안 된 은행 출금" })).toHaveAttribute("href", "/ledger/bank");
    expect(countEvidenceNeeded).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
  });

  it("입금 확인 필요 건수 링크는 은행 대조로 간다; 확인할 입금이 없으면 줄이 없다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([{ id: 1, counterparty: "홍길동", remit_memo: "", in_amount: 30000, out_amount: 0, occurred_at: "2026-06-16T01:00:00+00:00", transaction_id: null } as BankRow]);
    vi.mocked(listTransactions).mockResolvedValue([]);
    vi.mocked(loadFeeData).mockResolvedValue({ students: [{ id: 1, org_id: 1, name: "홍길동", student_no: "2024000001", status: "enrolled", cohort: 2024, created_at: "", updated_at: "", entry_type: "regular" }], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
    renderDash();
    expect(await screen.findByRole("link", { name: "입금 확인 필요 1건" })).toHaveAttribute("href", "/ledger/bank");
    cleanup();
    vi.mocked(listBankRows).mockResolvedValue([]);
    renderDash();
    expect(await screen.findByRole("link", { name: "승인 요청 대기 0건" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("link", { name: /입금 확인 필요/ })).not.toBeInTheDocument();
  });

  it("반려된 내 거래는 한 건이면 그 거래로, 여러 건이면 거른 장부로 간다; 없거나 읽기 전용 연도면 줄이 없다", async () => {
    vi.mocked(listMyRejected).mockResolvedValue([7]);
    renderDash();
    expect(await screen.findByRole("link", { name: "반려된 내 거래 1건" })).toHaveAttribute("href", "/ledger/7");
    cleanup();
    vi.mocked(listMyRejected).mockResolvedValue([7, 8]);
    renderDash();
    expect(await screen.findByRole("link", { name: "반려된 내 거래 2건" })).toHaveAttribute("href", "/ledger?status=rejected&mine=1");
    cleanup();
    for (const [ctx, ids] of [[makeCtx(), []], [makeCtx({ readOnlyReason: "closed" }), [7]]] as const) {
      vi.mocked(listMyRejected).mockResolvedValue([...ids]);
      renderDash(ctx);
      await screen.findByRole("link", { name: "승인 요청 대기 0건" });
      expect(screen.queryByRole("link", { name: /반려된/ })).toBeNull();
      cleanup();
    }
  });

  it("승인할 예산이 있는 학회장에게는 예산 편성으로 가는 줄이 있고, 마감 요청 중이면 없다", async () => {
    const president = role(2, "학회장", { can_approve: true });
    const ctx = makeCtx({ userId: "u2", myRoles: [president] });
    vi.mocked(listBudgets).mockResolvedValue({ budgets: [{ id: 5, status: "draft" } as Budget], names: new Map() });
    vi.mocked(listBudgetLines).mockResolvedValue([{ id: 1 } as BudgetLine]);
    vi.mocked(listYearOfficers).mockResolvedValue([officer(2, president, "이학회장")]);
    renderDash(ctx);
    expect(await screen.findByRole("link", { name: "임시 예산 승인 대기 1건" })).toHaveAttribute("href", "/ledger/budget#edit");
    cleanup();
    vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 9, status: "requested" } as FiscalYearClosing], names: new Map() });
    renderDash(ctx);
    await screen.findByText("마감 요청 중");
    expect(screen.queryByRole("link", { name: /임시 예산/ })).toBeNull();
  });

  it("명단을 읽을 수 없으면 증빙 필요를 조회하지 않고, 조회가 실패해도 나머지는 그대로다", async () => {
    renderDash(makeCtx({ canReadRoster: false }));
    expect(await screen.findByRole("link", { name: "승인 요청 대기 0건" })).toBeInTheDocument();
    expect(countEvidenceNeeded).not.toHaveBeenCalled();
    cleanup();
    vi.mocked(countEvidenceNeeded).mockRejectedValue(new Error("x"));
    renderDash();
    expect(await screen.findByRole("link", { name: "승인 요청 대기 0건" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /증빙 필요/ })).not.toBeInTheDocument();
  });
});

describe("예산 집행 요약", () => {
  const xl = (id: number, name: string, planned: number, confirmed: number, pending = 0): ExecutionLine => ({
    id, category_id: id, category_name: name, event_id: null, event_name: null, planned_krw: planned, rationale: "",
    confirmed_krw: confirmed, pending_krw: pending, remaining_krw: planned - confirmed - pending,
    execution_rate_pct: planned ? Math.round((confirmed * 1000) / planned) / 10 : null,
  });
  const exec = (lines: ExecutionLine[]): BudgetExecution => ({
    budget: { id: 1, version_no: 1, title: "본예산", note: "", approved_at: "" },
    lines,
    summary: { planned_krw: 3000, confirmed_krw: 1200, pending_krw: 300, remaining_krw: 1500, execution_rate_pct: 40, unbudgeted_confirmed_krw: 0, unbudgeted_pending_krw: 0 },
  });

  it("전체 확정 집행률과 80%·100% 줄 배지, 예산 화면 링크를 보인다", async () => {
    vi.mocked(getBudgetExecution).mockResolvedValue(exec([xl(1, "식비", 1000, 100), xl(2, "인쇄", 1000, 900), xl(3, "회식", 1000, 1200), xl(4, "교통", 1000, 500, 600)]));
    renderDash();
    const section = await screen.findByRole("region", { name: "예산 집행" });
    expect(section).toHaveTextContent("확정 집행률 40.0%");
    expect(within(section).getByRole("link", { name: "예산 보기" })).toHaveAttribute("href", "/ledger/budget");
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(3); // 식비 (10%) is not worth a line
    expect(items[0]).toHaveTextContent("인쇄");
    expect(within(items[0]).getByText("주의")).toBeInTheDocument();
    expect(within(items[1]).getByText("초과")).toBeInTheDocument();
    expect(items[2]).toHaveTextContent("결재 진행 포함 시 초과");
    expect(getBudgetExecution).toHaveBeenCalledWith(2);
  });

  it.each([
    ["확정에 이어 결재 진행까지", { planned_krw: 3000, confirmed_krw: 1200, pending_krw: 300 }, ["50%", "40%"], false],
    ["예산을 넘으면 끝까지만, 위험색으로", { planned_krw: 1000, confirmed_krw: 1500, pending_krw: 200 }, ["100%", "100%"], true],
    ["결재 진행이 음수(정정)여도 0 아래로 가지 않게", { planned_krw: 1000, confirmed_krw: 100, pending_krw: -400 }, ["0%", "10%"], false],
    ["예산이 0원이면 막대 없이", { planned_krw: 0, confirmed_krw: 500, pending_krw: 0 }, [], false],
  ])("막대는 %s 그린다", async (_, amounts, widths, over) => {
    const e = exec([]);
    vi.mocked(getBudgetExecution).mockResolvedValue({ ...e, summary: { ...e.summary, ...amounts } });
    renderDash();
    const section = await screen.findByRole("region", { name: "예산 집행" });
    const bars = [...section.querySelectorAll<HTMLElement>("[style]")];
    expect(bars.map((b) => b.style.width)).toEqual(widths);
    expect(bars.some((b) => b.classList.contains("bg-danger"))).toBe(over);
  });

  it("승인된 예산이 없거나 읽지 못하면 카드가 없고 다른 내용은 그대로다", async () => {
    renderDash();
    expect(await screen.findByText("컴퓨터학과")).toBeInTheDocument();
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "예산 집행" })).toBeNull();
    const placeholder = () => document.querySelector(".animate-pulse");
    await waitFor(() => expect(placeholder()).toBeNull()); // the card's place does not go on pulsing
    cleanup();
    vi.mocked(getBudgetExecution).mockRejectedValue(new Error("x"));
    renderDash();
    expect(await screen.findByText("컴퓨터학과")).toBeInTheDocument();
    await waitFor(() => expect(placeholder()).toBeNull());
    expect(screen.queryByRole("region", { name: "예산 집행" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("연도를 바꾸면 이전 연도의 예산 요약은 즉시 사라지고 새 연도의 응답으로 바뀐다", async () => {
    let releaseOld!: () => void;
    vi.mocked(getBudgetExecution).mockImplementation((id) =>
      id === 2 ? Promise.resolve(exec([xl(1, "식비", 1000, 900)])) : new Promise((res) => (releaseOld = () => res(exec([xl(9, "새연도", 1000, 900)])))),
    );
    const ctx = makeCtx();
    const view = renderDash(ctx);
    await screen.findByRole("region", { name: "예산 집행" });
    view.rerender(
      <MemoryRouter>
        <DashboardPage ctx={makeCtx({ year: { ...ctx.year!, id: 1, year: 2025 } })} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region", { name: "예산 집행" })).toBeNull();
    releaseOld();
    expect(await screen.findByRole("region", { name: "예산 집행" })).toHaveTextContent("새연도");
    expect(getBudgetExecution).toHaveBeenLastCalledWith(1);
  });
});

describe("인수인계 확인 안내", () => {
  const closed2026 = year(2, 2026, { status: "closed" });
  const ctxFor = (status: "pending" | "open" | "closed", over = {}) => {
    const y = year(3, 2027, { status });
    return makeCtx({ years: [y, closed2026], year: y, ...over });
  };
  const record = (status: FiscalYearClosing["status"]) => ({ closings: [{ id: 5, fiscal_year_id: 2, status } as FiscalYearClosing], names: new Map() });
  const acks = (...users: string[]) => ({ acks: users.map((user_id, i) => ({ id: i, user_id, note: "", acknowledged_at: "" }) as HandoverAck), names: new Map() });
  const link = () => screen.queryByRole("link", { name: /인수인계 확인 필요/ });
  beforeEach(() => {
    vi.mocked(listClosings).mockResolvedValue(record("closed"));
  });

  it.each(["pending", "open"] as const)("%s 연도의 임원이 아직 확인하지 않았으면 마감 화면으로 가는 한 줄을 보인다", async (status) => {
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue(acks("u2")); // someone else did
    renderDash(ctxFor(status));
    expect(await screen.findByRole("link", { name: "2027년도 인수인계 확인 필요 (2026년도 마감)" })).toHaveAttribute("href", "/ledger/closing");
    expect(listClosings).toHaveBeenCalledWith(2);
    expect(listHandoverAcknowledgements).toHaveBeenCalledWith(5);
  });

  it("확인했거나 마감 기록이 없으면 보이지 않는다", async () => {
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue(acks("u1"));
    const view = renderDash(ctxFor("open"));
    await waitFor(() => expect(listHandoverAcknowledgements).toHaveBeenCalled());
    await screen.findByRole("link", { name: /승인 요청 대기/ });
    expect(link()).toBeNull();
    view.unmount();
    vi.mocked(listHandoverAcknowledgements).mockClear();
    for (const status of ["cancelled", "requested"] as const) {
      vi.mocked(listClosings).mockResolvedValue(record(status));
      const v = renderDash(ctxFor("open"));
      await screen.findByRole("link", { name: /승인 요청 대기/ });
      expect(link()).toBeNull();
      v.unmount();
    }
    expect(listHandoverAcknowledgements).not.toHaveBeenCalled();
  });

  it("마감된 연도, 임원이 아닌 사람, 직전 연도가 마감되지 않은 때는 묻지도 않는다", async () => {
    for (const ctx of [ctxFor("closed"), ctxFor("open", { myRoles: [] }), makeCtx()]) {
      const view = renderDash(ctx);
      await screen.findByRole("link", { name: /승인 요청 대기/ });
      expect(link()).toBeNull();
      // The year on screen is asked about too (is it frozen?): only the year before must not be
      expect(listClosings).not.toHaveBeenCalledWith(ctx.years.find((y) => y.year === ctx.year!.year - 1)!.id);
      vi.mocked(listClosings).mockClear();
      view.unmount();
    }
    expect(listHandoverAcknowledgements).not.toHaveBeenCalled();
  });

  it("조회가 실패하면 조용히 숨기고 다른 카드는 그대로다", async () => {
    vi.mocked(listHandoverAcknowledgements).mockRejectedValue(new Error("x"));
    renderDash(ctxFor("open"));
    expect(await screen.findByRole("link", { name: "승인 요청 대기 0건" })).toBeInTheDocument();
    await waitFor(() => expect(listHandoverAcknowledgements).toHaveBeenCalled());
    expect(link()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("연도를 바꾸면 바로 사라지고, 늦게 온 이전 연도의 응답은 새 연도에 붙지 않는다", async () => {
    const ctx = ctxFor("open");
    const view = renderDash(ctx);
    await screen.findByRole("link", { name: /인수인계 확인 필요/ });
    const show = (c: ReturnType<typeof makeCtx>) =>
      view.rerender(
        <MemoryRouter>
          <DashboardPage ctx={c} />
        </MemoryRouter>,
      );
    const y2028 = year(4, 2028);
    let late!: (v: ReturnType<typeof acks>) => void;
    vi.mocked(listHandoverAcknowledgements).mockReturnValue(new Promise((r) => (late = r)));
    const next = makeCtx({ years: [y2028, year(3, 2027, { status: "closed" }), closed2026], year: y2028 });
    show(next);
    expect(link()).toBeNull(); // at once, before anything answers
    await waitFor(() => expect(listHandoverAcknowledgements).toHaveBeenCalledTimes(2));
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue(acks());
    show(ctx);
    await screen.findByRole("link", { name: "2027년도 인수인계 확인 필요 (2026년도 마감)" });
    await act(async () => late(acks())); // 2028's answer: neither shown nor in the way of 2027's
    expect(link()).toHaveTextContent("2027년도 인수인계 확인 필요");
    show(next);
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue(acks("u1")); // confirmed meanwhile
    show(ctx);
    await act(async () => {});
    expect(link()).toBeNull(); // the line of the earlier visit does not come back
  });

  it("처리할 일은 조치할 것을 위로, 0건은 아래로 흐리게 두되 링크는 남긴다", async () => {
    vi.mocked(countEvidenceNeeded).mockResolvedValue(3);
    renderDash();
    const section = await screen.findByRole("region", { name: "처리할 일" });
    await within(section).findByRole("link", { name: "증빙 필요 3건 거래와 연결 안 된 은행 출금" });
    await within(section).findByRole("link", { name: /학생 명단 특이사항/ });
    const zero = await within(section).findByRole("link", { name: "승인 요청 대기 0건" });
    expect(within(section).getAllByRole("link")[0]).toHaveTextContent("증빙 필요 3건");
    expect(zero).toHaveClass("text-ink-muted");
    expect(zero).toHaveAttribute("href", "/inbox");
  });

  it("항목별 그래프는 0원 달에도 0%를 적어 열을 맞추고, 자금 구성에는 비율 열이 없다", async () => {
    vi.setSystemTime("2027-02-10T00:00:00Z"); // twelve months to show
    const user = userEvent.setup();
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "income", 500, { category_id: 1 })]);
    renderDash();
    await user.click(await screen.findByRole("button", { name: /수입/ }));
    const panel = screen.getByRole("region", { name: "상세 그래프" });
    expect(within(panel).getAllByText("0%")).toHaveLength(11);
    await user.click(screen.getByRole("button", { name: /이월금/ }));
    expect(within(screen.getByRole("region", { name: "상세 그래프" })).queryByText(/%/)).not.toBeInTheDocument();
  });
});
