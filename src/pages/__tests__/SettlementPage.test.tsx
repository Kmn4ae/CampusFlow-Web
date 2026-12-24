import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, exportSettlementExcel, exportSettlementPdf } from "../../lib/api";
import { listBankRows } from "../../lib/db/bank";
import { evidenceUrls, listCategories, listEvents, listLedgerEntries } from "../../lib/db/ledger";
import { listYearOfficers } from "../../lib/db/org";
import { listSnapshots } from "../../lib/db/publicSettlement";
import { makeCtx, officer, role } from "../../test/orgFixtures";
import type { BankRow } from "../../types/bank";
import type { Category, Transaction } from "../../types/ledger";
import SettlementPage from "../SettlementPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/bank");
vi.mock("../../lib/db/org");
vi.mock("../../lib/db/publicSettlement");
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), exportSettlementExcel: vi.fn(), exportSettlementPdf: vi.fn() }));

const cat = (id: number, kind: Category["kind"], name: string, over: Partial<Category> = {}): Category => ({
  id, org_id: 1, kind, name, sort_order: id, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false, ...over,
});
const categories = [cat(1, "expense", "식비"), cat(2, "income", "학생회비", { student_fee: true }), cat(3, "expense", "환불", { student_refund: true })];
const tx = (id: number, over: Partial<Transaction>): Transaction =>
  ({
    id, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 1, occurred_on: "2026-05-01", amount: 1000, summary: "", counterparty: "",
    memo: "", prior_year_correction: false, replaces_id: null, action: "record", status: "approved", event_id: null,
    evidence_path: "", evidence_hash: "", evidence_fingerprint: "", evidence_total: null, duplicate_suspect: false, ...over,
  }) as Transaction;
const entries = [
  tx(1, { kind: "carryover", category_id: null, occurred_on: "2026-03-01", amount: 100000 }),
  tx(2, { kind: "income", category_id: 2, occurred_on: "2026-04-01", amount: 50000, summary: "홍길동 회비", counterparty: "김학생" }),
  tx(3, { occurred_on: "2026-05-01", amount: 20000, summary: "회의 간식", counterparty: "편의점", evidence_path: "u/evidence/a.jpg" }),
  tx(4, { occurred_on: "2026-05-02", amount: 7000, summary: "영수증 PDF", evidence_path: "u/evidence/b.pdf" }),
  tx(5, { category_id: 3, occurred_on: "2026-05-03", amount: 30000, summary: "김환불 환불" }),
];
const bank = (id: number, over: Partial<BankRow>): BankRow =>
  ({
    id, org_id: 1, seq: id, occurred_at: "2026-04-01T03:00:00Z", type_label: "입금", counterparty: "박보낸", remit_memo: "", in_amount: 0, out_amount: 0,
    balance: 0, transaction_id: null, imported_by: null, imported_at: "", ...over,
  }) as BankRow;

const renderPage = (ctx = makeCtx(), url = "/ledger/settlement") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <SettlementPage ctx={ctx} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(listLedgerEntries).mockResolvedValue(entries);
  vi.mocked(listCategories).mockResolvedValue(categories);
  vi.mocked(listEvents).mockResolvedValue([]);
  vi.mocked(listYearOfficers).mockResolvedValue([officer(1, role(1, "총무"), "홍총무")]);
  vi.mocked(listBankRows).mockResolvedValue([]);
  vi.mocked(evidenceUrls).mockResolvedValue(new Map());
  vi.mocked(listSnapshots).mockResolvedValue({ snapshots: [], names: new Map() });
  vi.mocked(exportSettlementExcel).mockReset().mockResolvedValue();
  vi.mocked(exportSettlementPdf).mockReset().mockResolvedValue();
  vi.spyOn(window, "print").mockImplementation(() => {});
});

describe("SettlementPage", () => {
  it("수지결산서: 기간의 기초·기말과 거래를 보이고, 학생 돈의 거래처·적요는 항목 이름으로 가린다", async () => {
    renderPage();
    const sheet = await screen.findByRole("heading", { name: /수지결산서/ });
    const article = sheet.closest("article")!;
    expect(within(article).getByText("컴퓨터학과 2026년도 수지결산서")).toBeInTheDocument();
    expect(within(article).getByRole("row", { name: /기초 잔액/ })).toHaveTextContent("100,000원");
    expect(within(article).getByRole("row", { name: /기말 잔액/ })).toHaveTextContent("93,000원"); // 100,000 + 50,000 - 20,000 - 7,000 - 30,000 - 0
    expect(within(article).getByText(/회의 간식/)).toBeInTheDocument();
    expect(article).not.toHaveTextContent("김학생"); // income counterparty
    expect(article).not.toHaveTextContent("홍길동 회비");
    expect(article).not.toHaveTextContent("김환불");
    expect(within(article).getByText("홍총무")).toBeInTheDocument(); // the signature box names the officer
  });

  it("서명란에는 지금 임원만 있고 회수된 전임은 없다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([
      officer(1, role(1, "총무"), "홍총무"),
      officer(2, role(1, "총무"), "전임총무", { status: "revoked", revoked_at: "2026-06-01T00:00:00Z", revoked_reason: "사직" }),
    ]);
    renderPage();
    const sheet = (await screen.findByRole("heading", { name: /수지결산서/ })).closest("article")!;
    const box = within(sheet).getByLabelText("결재자 서명란");
    expect(box).toHaveTextContent("홍총무");
    expect(box).not.toHaveTextContent("전임총무");
  });

  it("기간을 바꾸면 기초 잔액이 따라 바뀐다", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /수지결산서/ });
    fireEvent.change(screen.getByLabelText("시작일"), { target: { value: "2026-05-01" } });
    expect(await screen.findByRole("row", { name: /기초 잔액/ })).toHaveTextContent("150,000원");
  });

  it("회계연도 밖 기간은 안내하고 인쇄·엑셀을 막는다", async () => {
    renderPage(makeCtx(), "/ledger/settlement?from=2025-01-01&to=2026-04-01");
    expect(await screen.findByRole("alert")).toHaveTextContent("회계연도 밖");
    expect(screen.getByRole("button", { name: "인쇄" })).toBeDisabled();
    await userEvent.click(screen.getByRole("tab", { name: "엑셀" }));
    expect(screen.getByRole("button", { name: "엑셀 내려받기" })).toBeDisabled();
  });

  it("출력물은 화면 글꼴·글자색이 아니라 인쇄용 글꼴과 검정으로 보인다", async () => {
    renderPage();
    const sheet = await screen.findByRole("article");
    expect(sheet.parentElement).toHaveClass("font-sheet", "text-black");
  });

  it("휴대폰보다 넓은 출력물은 페이지가 아니라 제 자리에서 옆으로 밀리고, 인쇄에서는 잘리지 않는다", async () => {
    renderPage();
    const sheet = await screen.findByRole("article");
    expect(sheet.parentElement).toHaveClass("overflow-x-auto", "not-print:[&_section]:overflow-x-auto", "print:overflow-visible");
  });

  it("인쇄 버튼은 브라우저 인쇄를 연다", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /수지결산서/ });
    expect(screen.getByText("인쇄 창에서 '머리글 및 바닥글'을 끄면 주소가 찍히지 않습니다.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "인쇄" }));
    expect(window.print).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("tab", { name: "엑셀" }));
    expect(screen.queryByText(/머리글 및 바닥글/)).not.toBeInTheDocument(); // only where there is something to print
  });

  it("엑셀: 공개용이 기본이고 연도·기간·종류를 서버에 보낸다, 내부용은 명단 권한자만", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: "엑셀" }));
    await user.click(screen.getByRole("button", { name: "엑셀 내려받기" }));
    expect(exportSettlementExcel).toHaveBeenCalledWith(2, { from: "2026-03-01", to: "2027-02-28" }, "public");
    await user.click(screen.getByLabelText("내부용"));
    await user.click(screen.getByRole("button", { name: "엑셀 내려받기" }));
    expect(exportSettlementExcel).toHaveBeenLastCalledWith(2, expect.anything(), "internal");
  });

  it("엑셀: 명단 권한이 없으면 내부용을 고를 수 없고 은행 대조 탭도 없다", async () => {
    renderPage(makeCtx({ canReadRoster: false }));
    await userEvent.click(screen.getByRole("tab", { name: "엑셀" }));
    expect(screen.getByLabelText("내부용")).toBeDisabled();
    expect(screen.queryByRole("tab", { name: "은행 대조" })).not.toBeInTheDocument();
  });

  it("엑셀: 서버가 거절하면 그 사유를 보이고 버튼이 다시 풀린다", async () => {
    vi.mocked(exportSettlementExcel).mockRejectedValue(new ApiError(403, "내부용 결산은 명단을 볼 수 있는 임원만 받을 수 있습니다."));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: "엑셀" }));
    await user.click(screen.getByRole("button", { name: "엑셀 내려받기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("명단을 볼 수 있는 임원만");
    expect(screen.getByRole("button", { name: "엑셀 내려받기" })).toBeEnabled();
  });

  it("내부용을 고른 뒤 명단 권한이 사라지면 공개용으로 내려받는다", async () => {
    const user = userEvent.setup();
    const ctx = makeCtx();
    const view = renderPage(ctx);
    await user.click(screen.getByRole("tab", { name: "엑셀" }));
    await user.click(screen.getByLabelText("내부용"));
    view.rerender(
      <MemoryRouter initialEntries={["/ledger/settlement"]}>
        <SettlementPage ctx={{ ...ctx, canReadRoster: false }} />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("공개용")).toBeChecked();
    await user.click(screen.getByRole("button", { name: "엑셀 내려받기" }));
    expect(exportSettlementExcel).toHaveBeenLastCalledWith(2, expect.anything(), "public");
  });

  it("연도를 바꾸면 이전 연도의 임원은 서명란에 남지 않고, 새 임원을 읽을 때까지 인쇄할 수 없다", async () => {
    let finish!: (o: Awaited<ReturnType<typeof listYearOfficers>>) => void;
    vi.mocked(listYearOfficers)
      .mockResolvedValueOnce([officer(1, role(1, "총무"), "홍총무")])
      .mockReturnValueOnce(new Promise((r) => (finish = r)));
    const ctx = makeCtx();
    const view = renderPage(ctx);
    const sheet = await screen.findByRole("heading", { name: /수지결산서/ });
    expect(within(sheet.closest("article")!).getByLabelText("결재자 서명란")).toHaveTextContent("홍총무");
    const next = { ...ctx.year!, id: 3, year: 2027, starts_on: "2027-03-01", ends_on: "2028-02-29" };
    view.rerender(
      <MemoryRouter initialEntries={["/ledger/settlement"]}>
        <SettlementPage ctx={{ ...ctx, year: next }} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: /2027년도 수지결산서/ });
    expect(screen.queryByText("홍총무")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "인쇄" })).toBeDisabled();
    finish([officer(2, role(1, "총무"), "김신임")]);
    expect(await screen.findByText("김신임")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "인쇄" })).toBeEnabled());
  });

  it("증빙철: 학생 돈은 빠지고, 사진 서명 URL을 받아 모두 불러온 뒤에야 인쇄할 수 있다", async () => {
    vi.mocked(evidenceUrls).mockResolvedValue(new Map([["u/evidence/a.jpg", "https://s/a"]]));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /수지결산서/ });
    await user.click(screen.getByRole("tab", { name: "증빙철" }));
    const img = await screen.findByAltText("증빙 3");
    expect(evidenceUrls).toHaveBeenCalledWith(["u/evidence/a.jpg"]);
    expect(screen.getByRole("button", { name: "인쇄" })).toBeDisabled(); // the photo has not loaded yet
    fireEvent.load(img);
    await waitFor(() => expect(screen.getByRole("button", { name: "인쇄" })).toBeEnabled());
    expect(screen.getByText(/영수증 PDF/)).toBeInTheDocument(); // listed, not drawn
    expect(screen.getByText("학생 관련 거래 1건은 증빙철에서 제외했습니다.")).toBeInTheDocument();
    await user.click(screen.getByLabelText("증빙 3 빼기"));
    expect(screen.queryByAltText("증빙 3")).not.toBeInTheDocument();
    expect(screen.getByLabelText("증빙 3 다시 넣기")).toBeInTheDocument();
  });

  it("은행 대조: 기간의 통장 거래를 읽고, 보낸분/받는분은 체크해야만 찍힌다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([
      bank(1, { in_amount: 50000, balance: 150000, transaction_id: 2 }),
      bank(2, { occurred_at: "2026-05-01T03:00:00Z", type_label: "출금", counterparty: "이받는", out_amount: 20000, balance: 130000 }),
    ]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /수지결산서/ });
    await user.click(screen.getByRole("tab", { name: "은행 대조" }));
    expect(await screen.findByRole("heading", { name: /은행 대조 요약/ })).toBeInTheDocument();
    expect(listBankRows).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
    expect(screen.getByText("증빙 필요 출금 (1건)")).toBeInTheDocument();
    expect(screen.queryByText("이받는")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("보낸분/받는분 포함"));
    expect(screen.getByText("이받는")).toBeInTheDocument();
  });

  it("은행 대조를 연 채 명단 권한이 없는 조직으로 바뀌면 통장 거래를 더 보이지 않는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(2, { type_label: "출금", counterparty: "이받는", out_amount: 20000, balance: 130000 })]);
    const user = userEvent.setup();
    const ctx = makeCtx();
    const view = renderPage(ctx);
    await screen.findByRole("heading", { name: /수지결산서/ });
    await user.click(screen.getByRole("tab", { name: "은행 대조" }));
    await screen.findByRole("heading", { name: /은행 대조 요약/ });
    view.rerender(
      <MemoryRouter initialEntries={["/ledger/settlement"]}>
        <SettlementPage ctx={{ ...ctx, canReadRoster: false }} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("heading", { name: /은행 대조 요약/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /수지결산서/ })).toBeInTheDocument();
  });

  it("증빙철: 서명 URL을 받기 전에는 사진이 없어도 인쇄할 수 없다", async () => {
    let finish!: (m: Map<string, string>) => void;
    vi.mocked(evidenceUrls).mockReturnValue(new Promise((r) => (finish = r)));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /수지결산서/ });
    await user.click(screen.getByRole("tab", { name: "증빙철" }));
    await screen.findByLabelText("증빙 3 빼기");
    expect(screen.getByRole("button", { name: "인쇄" })).toBeDisabled(); // the sheet counts "no URL" as settled; the page must not
    finish(new Map());
    await waitFor(() => expect(screen.getByRole("button", { name: "인쇄" })).toBeEnabled());
  });

  it("자료를 읽지 못하면 사유를 보이고 인쇄를 막는다", async () => {
    vi.mocked(listLedgerEntries).mockRejectedValue(new Error("장부를 불러오지 못했습니다."));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("장부를 불러오지 못했습니다.");
    expect(screen.getByRole("button", { name: "인쇄" })).toBeDisabled();
  });

  describe("공식 PDF 내려받기", () => {
    const pdfBtn = () => screen.getByRole("button", { name: "공식 PDF 내려받기" });

    it("수지결산서: 연도·기간과 공개용이 기본, 내부용을 고르면 내부용으로 보낸다", async () => {
      const user = userEvent.setup();
      renderPage(makeCtx(), "/ledger/settlement?from=2026-04-01&to=2026-06-30");
      await screen.findByRole("heading", { name: /수지결산서/ });
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith({ doc_type: "report", fiscal_year_id: 2, date_from: "2026-04-01", date_to: "2026-06-30", mode: "public" });
      await user.click(screen.getByLabelText("내부용"));
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith(expect.objectContaining({ doc_type: "report", mode: "internal" }));
    });

    it("수지결산서: 명단 권한이 없으면 내부용을 고를 수 없고 공개용으로만 보낸다", async () => {
      renderPage(makeCtx({ canReadRoster: false }));
      await screen.findByRole("heading", { name: /수지결산서/ });
      expect(screen.getByLabelText("내부용")).toBeDisabled();
      await userEvent.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "public" }));
    });

    it("내부용을 고른 뒤 명단 권한이 사라지면 공개용으로 보낸다", async () => {
      const ctx = makeCtx();
      const view = renderPage(ctx);
      await screen.findByRole("heading", { name: /수지결산서/ });
      await userEvent.click(screen.getByLabelText("내부용"));
      view.rerender(
        <MemoryRouter initialEntries={["/ledger/settlement"]}>
          <SettlementPage ctx={{ ...ctx, canReadRoster: false }} />
        </MemoryRouter>,
      );
      await userEvent.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "public" }));
    });

    it("회계연도 밖 기간이면 막는다", async () => {
      renderPage(makeCtx(), "/ledger/settlement?from=2025-01-01&to=2026-04-01");
      await screen.findByRole("alert");
      expect(pdfBtn()).toBeDisabled();
    });

    it("증빙철: 화면에서 뺀 증빙을 exclude_ids로 보내고, 다시 넣으면 빠진다", async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /수지결산서/ });
      await user.click(screen.getByRole("tab", { name: "증빙철" }));
      await user.click(await screen.findByLabelText("증빙 3 빼기"));
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith({ doc_type: "evidence", fiscal_year_id: 2, date_from: "2026-03-01", date_to: "2027-02-28", exclude_ids: [3] });
      await user.click(screen.getByLabelText("증빙 3 다시 넣기"));
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith(expect.objectContaining({ doc_type: "evidence", exclude_ids: [] }));
    });

    it("증빙철: 413이면 기간을 나누라는 안내를 보이고 버튼이 다시 풀린다", async () => {
      vi.mocked(exportSettlementPdf).mockRejectedValue(new ApiError(413, "증빙 사진이 너무 많습니다(60장까지). 기간을 나누어 다시 시도해 주세요."));
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /수지결산서/ });
      await user.click(screen.getByRole("tab", { name: "증빙철" }));
      await screen.findByLabelText("증빙 3 빼기");
      await user.click(pdfBtn());
      expect(await screen.findByText(/기간을 나누어 다시 시도해 주세요/)).toHaveAttribute("role", "alert");
      expect(pdfBtn()).toBeEnabled();
    });

    it("증빙철: 증빙 자료를 읽기 전에는 막는다", async () => {
      let finish!: (v: Transaction[]) => void;
      vi.mocked(listLedgerEntries).mockReturnValue(new Promise((r) => (finish = r)));
      renderPage();
      await userEvent.click(screen.getByRole("tab", { name: "증빙철" }));
      expect(pdfBtn()).toBeDisabled();
      finish(entries);
      await waitFor(() => expect(pdfBtn()).toBeEnabled());
    });

    it("은행 대조: 보낸분/받는분 체크 상태를 with_counterparty로 보낸다", async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /수지결산서/ });
      await user.click(screen.getByRole("tab", { name: "은행 대조" }));
      await screen.findByRole("heading", { name: /은행 대조 요약/ });
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith({ doc_type: "bank", fiscal_year_id: 2, date_from: "2026-03-01", date_to: "2027-02-28", with_counterparty: false });
      await user.click(screen.getByLabelText("보낸분/받는분 포함"));
      await user.click(pdfBtn());
      expect(exportSettlementPdf).toHaveBeenLastCalledWith(expect.objectContaining({ doc_type: "bank", with_counterparty: true }));
    });

    it("공개용·내부용 고르기는 수지결산서 탭에만 있다", async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /수지결산서/ });
      expect(screen.getByLabelText("내부용")).toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "증빙철" }));
      expect(screen.queryByLabelText("내부용")).toBeNull();
      await user.click(screen.getByRole("tab", { name: "은행 대조" }));
      expect(screen.queryByLabelText("내부용")).toBeNull();
    });

    it("엑셀 탭과 학우 공개 탭에는 없다", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole("tab", { name: "엑셀" }));
      expect(screen.queryByRole("button", { name: "공식 PDF 내려받기" })).toBeNull();
      await user.click(screen.getByRole("tab", { name: "학우 공개" }));
      expect(screen.queryByRole("button", { name: "공식 PDF 내려받기" })).toBeNull();
    });

    it("탭을 옮기면 앞 탭의 오류는 남지 않고, 연도를 바꾸면 이전 연도의 오류도 사라진다", async () => {
      vi.mocked(exportSettlementPdf).mockRejectedValue(new ApiError(403, "이 PDF는 명단을 볼 수 있는 임원만 받을 수 있습니다."));
      const user = userEvent.setup();
      const ctx = makeCtx();
      const view = renderPage(ctx);
      await screen.findByRole("heading", { name: /수지결산서/ });
      await user.click(pdfBtn());
      expect(await screen.findByText(/명단을 볼 수 있는 임원만 받을 수 있습니다/)).toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "증빙철" }));
      expect(screen.queryByText(/명단을 볼 수 있는 임원만 받을 수 있습니다/)).toBeNull();
      await user.click(screen.getByRole("tab", { name: "수지결산서" }));
      await user.click(pdfBtn());
      await screen.findByText(/명단을 볼 수 있는 임원만 받을 수 있습니다/);
      view.rerender(
        <MemoryRouter initialEntries={["/ledger/settlement"]}>
          <SettlementPage ctx={{ ...ctx, year: { ...ctx.year!, id: 9, year: 2027 } }} />
        </MemoryRouter>,
      );
      expect(screen.queryByText(/명단을 볼 수 있는 임원만 받을 수 있습니다/)).toBeNull();
    });
  });

  it("학우 공개 탭: 명단 권한이 없어도 보이고, 인쇄 버튼·결산 불러오기 오류 없이 선택한 기간으로 발행 폼을 연다", async () => {
    renderPage(makeCtx({ canReadRoster: false }), "/ledger/settlement?from=2026-04-01&to=2026-06-30");
    await userEvent.click(screen.getByRole("tab", { name: "학우 공개" }));
    expect(await screen.findByText("발행한 공개 결산이 없습니다.")).toBeInTheDocument();
    expect(screen.getByLabelText("제목")).toHaveValue("2026년도 결산 (2026-04-01 ~ 2026-06-30)");
    expect(screen.queryByRole("button", { name: "인쇄" })).toBeNull();
    expect(listSnapshots).toHaveBeenCalledWith(2);
  });
});
