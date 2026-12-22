import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countEvidenceNeeded, listBankRows } from "../../lib/db/bank";
import { listCategories, listEvents, listTransactions, loadFeeData } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { BankRow } from "../../types/bank";
import type { Category, Transaction } from "../../types/ledger";
import LedgerListPage from "../LedgerListPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/bank");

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

function renderPage(ctx = makeCtx()) {
  render(
    <MemoryRouter initialEntries={["/ledger"]}>
      <Routes>
        <Route path="/ledger" element={<LedgerListPage ctx={ctx} />} />
        <Route path="/ledger/:id" element={<p>상세 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(countEvidenceNeeded).mockReset().mockResolvedValue(0);
  vi.mocked(listBankRows).mockReset();
  vi.mocked(loadFeeData).mockReset();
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

  it("행사 열을 보여주고 행사로 거른다", async () => {
    const user = userEvent.setup();
    vi.mocked(listTransactions).mockResolvedValue([tx(1, { event_id: 5 }), tx(2, {})]);
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(within(table).getByRole("cell", { name: "MT" })).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    await user.selectOptions(screen.getByLabelText("행사"), "5");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText("건1")).toBeInTheDocument();
  });

  it("종류·항목·상태 필터로 표를 좁히고 행 클릭 시 상세로 이동한다", async () => {
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByRole("table", { name: "거래 목록" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("전년도 정정")).toBeInTheDocument();
    expect(within(table).getByText("중복 의심")).toBeInTheDocument();
    expect(within(table).getByText("증빙")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("종류"), "expense");
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    await user.selectOptions(screen.getByLabelText("상태"), "draft");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("항목"), "1");
    expect(screen.getByText("거래가 없습니다.")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("항목"), "");

    await user.click(within(table).getByText("건3"));
    expect(screen.getByText("상세 화면")).toBeInTheDocument();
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

  it("작성·은행 대조·회비 설정 버튼을 보여주고, 증빙 필요가 있을 때만 은행 대조에 건수를 단다", async () => {
    vi.mocked(countEvidenceNeeded).mockResolvedValue(3);
    renderPage();
    expect(await screen.findByRole("link", { name: /은행 대조/ })).toHaveAttribute("href", "/ledger/bank");
    expect(await screen.findByLabelText("증빙 필요 3건")).toHaveTextContent("3");
    expect(screen.getByRole("link", { name: "회비 설정" })).toHaveAttribute("href", "/ledger/fees");
    expect(screen.getByRole("link", { name: "거래 작성" })).toHaveAttribute("href", "/ledger/new");
  });

  it("예산 버튼은 모든 임원에게 보이고 예산 화면으로 간다", async () => {
    renderPage(makeCtx({ canReadRoster: false, readOnlyReason: "closed" }));
    expect(await screen.findByRole("link", { name: "예산" })).toHaveAttribute("href", "/ledger/budget");
  });

  it("결산 버튼은 명단 권한과 읽기 전용 여부와 상관없이 모든 임원에게 보인다", async () => {
    renderPage(makeCtx({ canReadRoster: false, readOnlyReason: "closed" }));
    expect(await screen.findByRole("link", { name: "결산" })).toHaveAttribute("href", "/ledger/settlement");
  });

  it("연도 마감 버튼은 모든 임원에게 보이고 마감 화면으로 간다", async () => {
    renderPage(makeCtx({ canReadRoster: false, readOnlyReason: "closed" }));
    expect(await screen.findByRole("link", { name: "연도 마감" })).toHaveAttribute("href", "/ledger/closing");
  });

  it("입금 확인 필요가 있으면 은행 대조에 따로 건수를 단다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([{ id: 1, counterparty: "홍길동", remit_memo: "", in_amount: 30000, out_amount: 0, occurred_at: "2026-06-16T01:00:00+00:00", transaction_id: null } as BankRow]);
    vi.mocked(loadFeeData).mockResolvedValue({ students: [{ id: 1, org_id: 1, name: "홍길동", student_no: "2024000001", status: "enrolled", cohort: 2024, created_at: "", updated_at: "", entry_type: "regular" }], fees: [], payments: [], entries: [], refunds: [], refundEntries: [] });
    renderPage();
    expect(await screen.findByLabelText("입금 확인 필요 1건")).toHaveTextContent("1");
    expect(screen.queryByLabelText(/증빙 필요/)).not.toBeInTheDocument();
  });

  it("증빙 필요가 없으면 건수 배지 없이 버튼만 보인다", async () => {
    renderPage();
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.getByRole("link", { name: "은행 대조" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/증빙 필요/)).not.toBeInTheDocument();
  });

  it("명단을 읽을 수 없으면 은행 대조·회비 설정 버튼이 없고 증빙 필요를 세지도 않는다", async () => {
    renderPage(makeCtx({ canReadRoster: false }));
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.queryByRole("link", { name: /은행 대조/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "회비 설정" })).not.toBeInTheDocument();
    // 참가비 기준은 조직 임원 누구나 읽으므로 행사 화면 진입은 명단 권한과 무관하다
    expect(screen.getByRole("link", { name: "행사" })).toHaveAttribute("href", "/ledger/events");
    expect(screen.getByRole("link", { name: "거래 작성" })).toBeInTheDocument();
    expect(countEvidenceNeeded).not.toHaveBeenCalled();
  });

  it("읽기 전용 연도에서는 거래 작성만 숨고 은행 대조·회비 설정은 그대로다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByRole("table", { name: "거래 목록" });
    expect(screen.queryByRole("link", { name: "거래 작성" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /은행 대조/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "회비 설정" })).toBeInTheDocument();
  });
});
