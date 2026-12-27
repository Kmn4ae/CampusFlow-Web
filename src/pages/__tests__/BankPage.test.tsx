import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "../../components/Toast";
import { BankPdfError, parseKbPdf } from "../../lib/api";
import { importBankRows, linkBankRow, listBankRows, newestBankRow, NOT_CONTINUOUS, unlinkBankRow } from "../../lib/db/bank";
import { cached } from "../../lib/db/cache";
import { cancelTransaction, listCategories, listTransactions, loadFeeData, saveDraft, setPaymentLinks, submitTransaction } from "../../lib/db/ledger";
import { answer, mountConfirm } from "../../test/confirm";
import { allowMotion } from "../../test/motion";
import { makeCtx, year } from "../../test/orgFixtures";
import type { BankRow, ParsedBankRow } from "../../types/bank";
import type { Category, FeeData, Transaction } from "../../types/ledger";
import BankPage from "../BankPage";

vi.mock("../../components/Toast", () => ({ notify: vi.fn(), default: () => null }));
vi.mock("../../lib/db/bank");
vi.mock("../../lib/db/ledger");
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), parseKbPdf: vi.fn() }));

const bank = (id: number, over: Partial<BankRow>): BankRow =>
  ({ id, org_id: 1, occurred_at: "2026-06-16T01:03:00+00:00", seq: 0, type_label: "체크카드", counterparty: "편의점", remit_memo: "",
    out_amount: 5500, in_amount: 0, balance: 1000000, transaction_id: null, imported_by: null, imported_at: "", ...over }) as BankRow;
const tx = (id: number, over: Partial<Transaction>): Transaction =>
  ({ id, kind: "expense", amount: 5500, summary: "간식", occurred_on: "2026-06-16", action: "record", status: "approved", ...over }) as Transaction;
const parsed = (when: string, out: number, inn: number, balance: number): ParsedBankRow => ({
  occurred_at: when, type_label: "전자금융", counterparty: "가나다", remit_memo: "", out_amount: out, in_amount: inn, balance,
});

const renderPage = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <BankPage ctx={ctx} />
    </MemoryRouter>,
  );

/** The list and the deposit count each read the rows, the count 250ms later: act only after both have, or the calls add up differently on a slow machine. */
const reads = (n: number) => waitFor(() => expect(listBankRows).toHaveBeenCalledTimes(n));

beforeEach(() => {
  vi.mocked(notify).mockReset();
  vi.mocked(listBankRows).mockReset().mockResolvedValue([]);
  vi.mocked(listTransactions).mockReset().mockResolvedValue([]);
  vi.mocked(linkBankRow).mockReset().mockResolvedValue();
  vi.mocked(unlinkBankRow).mockReset().mockResolvedValue();
  vi.mocked(importBankRows).mockReset().mockResolvedValue({ added: 2, skipped: 0 });
  vi.mocked(newestBankRow).mockReset().mockResolvedValue(null);
  vi.mocked(parseKbPdf).mockReset();
  vi.restoreAllMocks();
  mountConfirm();
});

describe("대조", () => {
  it("증빙 필요 건수와 짝 없는 출금만 먼저 보여 준다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([
      bank(1, {}),
      bank(2, { out_amount: 0, in_amount: 30000, counterparty: "가나다" }),
      bank(3, { transaction_id: 9 }),
    ]);
    renderPage();
    expect(await screen.findByText("증빙 필요 1건")).toBeInTheDocument();
    expect(listBankRows).toHaveBeenCalledWith(1, "2026-03-01", "2027-02-28");
    expect(listTransactions).toHaveBeenCalledWith(2);
    const table = screen.getByRole("table");
    expect(within(table).getByText("2026-06-16 10:03")).toBeInTheDocument(); // Korean time of the stored UTC time
    expect(within(table).queryByText("가나다")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "전체" }));
    expect(within(screen.getByRole("table")).getByText("가나다")).toBeInTheDocument();
  });

  it("후보를 보여 주고 연결한 뒤 다시 읽는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    vi.mocked(listTransactions).mockResolvedValue([tx(5, { summary: "간식" }), tx(6, { amount: 9000, summary: "다른 금액" })]);
    renderPage();
    await reads(2);
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    expect(screen.queryByText(/다른 금액/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" }));
    expect(linkBankRow).toHaveBeenCalledWith(1, 5);
    expect(notify).toHaveBeenCalledWith("거래와 연결했습니다.");
    await reads(4);
  });

  describe("같은 날·같은 금액의 학생회비 후보", () => {
    const pupil = (id: number, name: string) => ({ id, name, student_no: `202400000${id}` }) as FeeData["students"][number];
    const paid = (student_id: number, transaction_id: number) => ({ student_id, transaction_id }) as FeeData["payments"][number];
    const income = (id: number, over: Partial<Transaction> = {}) => tx(id, { kind: "income", amount: 30000, summary: "학생회비 납부 (1명)", counterparty: "", ...over });
    beforeEach(() => {
      vi.mocked(listBankRows).mockResolvedValue([bank(1, { out_amount: 0, in_amount: 30000, counterparty: "모바일입금" })]);
      vi.mocked(listTransactions).mockResolvedValue([income(41), income(42), income(43, { summary: "학생회비 납부 (3명)" }), income(44, { summary: "후원금", counterparty: "테스트상점" })]);
      vi.mocked(loadFeeData).mockReset().mockResolvedValue({
        students: [pupil(1, "홍길동"), pupil(2, "김철수"), pupil(3, "박영희")], fees: [], entries: [], refunds: [], refundEntries: [], openRefunds: [],
        payments: [paid(1, 41), paid(2, 42), paid(3, 43), paid(1, 43), paid(2, 43)],
      });
    });
    const openRow = async () => {
      renderPage();
      await reads(2);
      await userEvent.click(screen.getByRole("button", { name: "미연결 입금" }));
      await userEvent.click(screen.getByRole("button", { name: "거래 찾기" }));
      return screen.getAllByRole("listitem").map((li) => li.textContent);
    };

    it("거래 번호와 연결된 학생으로 구별되고, 누른 그 거래와 연결된다. 학생을 따로 더 읽지 않는다", async () => {
      expect(await openRow()).toEqual([
        "#41 2026-06-16 학생회비 납부 (1명) · 홍길동(2024000001)연결",
        "#42 2026-06-16 학생회비 납부 (1명) · 김철수(2024000002)연결",
        "#43 2026-06-16 학생회비 납부 (3명) · 박영희(2024000003) 외 2명연결",
        "#44 2026-06-16 후원금 · 테스트상점연결",
      ]);
      expect(screen.getByRole("link", { name: "#42" })).toHaveAttribute("href", "/ledger/42");
      expect(loadFeeData).toHaveBeenCalledTimes(1); // the reading behind 입금 정리
      await userEvent.click(screen.getByRole("button", { name: "#42 학생회비 납부 (1명) · 김철수(2024000002) 연결" }));
      expect(linkBankRow).toHaveBeenCalledWith(1, 42);
    });

    it("학생을 읽지 못해도 후보는 거래 번호와 함께 그대로 나온다", async () => {
      vi.mocked(loadFeeData).mockRejectedValue(new Error("down"));
      expect((await openRow())[0]).toBe("#41 2026-06-16 학생회비 납부 (1명)연결");
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
    });
  });

  it("후보가 없으면 안내하고, 연결 실패는 그 자리에 보인다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    expect(screen.getByText(/제출된 거래가 없습니다/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "거래 작성" })).toHaveAttribute("href", "/ledger/new");
  });

  it("연결 오류는 한국어로 보여 준다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    vi.mocked(listTransactions).mockResolvedValue([tx(5, {})]);
    vi.mocked(linkBankRow).mockRejectedValue(new Error("이미 다른 은행 내역과 연결된 거래입니다"));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 다른 은행 내역과 연결된 거래입니다");
    expect(notify).not.toHaveBeenCalled();
  });

  it("연결이 거절되면 목록을 다시 읽어, 남이 먼저 연결한 줄을 뺀다. 읽는 동안에도 거절 이유와 목록은 그대로다", async () => {
    let rows = [bank(1, {}), bank(2, { counterparty: "문구점", out_amount: 700 })];
    let reading = Promise.resolve();
    // behind the real cache, as in the app: it keeps an answer for 3 seconds, and a refused write does not clear it
    vi.mocked(listBankRows).mockImplementation(() => cached("rows", async () => {
      const answer = rows;
      await reading;
      return answer;
    }));
    vi.mocked(listTransactions).mockResolvedValue([tx(5, {}), tx(6, { amount: 700, summary: "펜" })]);
    let finish!: () => void;
    vi.mocked(linkBankRow).mockImplementation(async () => {
      rows = [bank(1, { transaction_id: 9 }), rows[1]];
      reading = new Promise((r) => (finish = r));
      throw new Error("이미 다른 거래와 연결된 은행 내역입니다");
    });
    renderPage();
    await userEvent.click((await screen.findAllByRole("button", { name: "거래 찾기" }))[0]);
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("이미 다른 거래와 연결된 은행 내역입니다");
    expect(scrolled.mock.contexts).toEqual([alert]); // down a long list the row would vanish as if it had been paired
    expect(screen.getByText("편의점")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#5 간식 연결" })).toBeDisabled(); // the old list is there to be read only
    await act(async () => finish());
    expect(await screen.findByText("증빙 필요 1건")).toBeInTheDocument();
    expect(screen.queryByText("편의점")).not.toBeInTheDocument();
    expect(screen.getByText("문구점")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBe(alert);
    expect(notify).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "거래 찾기" }));
    expect(screen.getByRole("button", { name: "#6 펜 연결" })).toBeEnabled();
  });

  it("다시 읽기까지 실패해도 목록은 남는다: 거절 이유가 먼저고, 연결은 됐는데 읽지 못했으면 그것을 알린다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    vi.mocked(listTransactions).mockResolvedValue([tx(5, {})]);
    renderPage();
    await reads(2);
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    vi.mocked(listBankRows).mockRejectedValue(new Error("은행 거래내역을 불러오지 못했습니다."));
    vi.mocked(linkBankRow).mockRejectedValueOnce(new Error("요청을 처리하지 못했습니다."));
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" }));
    await reads(4);
    expect(screen.getByRole("alert")).toHaveTextContent("요청을 처리하지 못했습니다.");
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" })); // back online: the same button
    expect(notify).toHaveBeenCalledWith("거래와 연결했습니다.");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("은행 거래내역을 불러오지 못했습니다."));
    expect(screen.getByText("편의점")).toBeInTheDocument();
  });

  it("처음부터 읽지 못하면 그 이유를 보인다", async () => {
    vi.mocked(listBankRows).mockRejectedValue(new Error("은행 거래내역을 불러오지 못했습니다."));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("은행 거래내역을 불러오지 못했습니다.");
    expect(screen.queryByText("불러오는 중…")).not.toBeInTheDocument();
  });

  it("다른 연도로 바꾸면 새 목록이 올 때까지 앞 연도의 목록을 보이지 않고, 앞 연도에서 거절된 이유도 따라오지 않는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    vi.mocked(listTransactions).mockResolvedValue([tx(5, {})]);
    vi.mocked(linkBankRow).mockRejectedValue(new Error("요청을 처리하지 못했습니다."));
    const ui = (ctx = makeCtx()) => <MemoryRouter><BankPage ctx={ctx} /></MemoryRouter>;
    const { rerender } = render(ui());
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    await userEvent.click(screen.getByRole("button", { name: "#5 간식 연결" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    let arrive!: (rows: BankRow[]) => void;
    vi.mocked(listBankRows).mockReturnValue(new Promise((r) => (arrive = r)));
    rerender(ui(makeCtx({ year: year(1, 2025) })));
    expect(screen.queryByText("편의점")).not.toBeInTheDocument();
    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();
    await act(async () => arrive([bank(2, { counterparty: "문구점" })]));
    expect(await screen.findByText("문구점")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("연결된 행은 거래로 가는 링크와 해제 버튼이 있고, 해제는 확인을 거친다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, { transaction_id: 5 })]);
    vi.mocked(listTransactions).mockResolvedValue([tx(5, { summary: "간식" })]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "연결됨" }));
    expect(screen.getByRole("link", { name: "2026-06-16 간식" })).toHaveAttribute("href", "/ledger/5");
    await userEvent.click(screen.getByRole("button", { name: "연결 해제" }));
    expect(await answer("취소")).toBe("거래와의 연결을 해제할까요?\n2026-06-16 간식\n\n연결만 풀리고 거래는 그대로 남습니다.");
    expect(unlinkBankRow).not.toHaveBeenCalled();
    vi.mocked(listBankRows).mockReturnValue(new Promise(() => {})); // the reading that follows takes its time
    await userEvent.click(screen.getByRole("button", { name: "연결 해제" }));
    await answer("연결 해제");
    expect(unlinkBankRow).toHaveBeenCalledExactlyOnceWith(1);
    await waitFor(() => expect(notify).toHaveBeenCalledWith("연결을 해제했습니다."));
    expect(screen.getByRole("button", { name: "연결 해제" })).toBeDisabled(); // again from the old list, it could undo a newer pairing
  });

  it("읽기 전용 연도에서는 연결 버튼이 없다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, {})]);
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    expect(await screen.findByText("증빙 필요 1건")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "거래 찾기" })).not.toBeInTheDocument();
  });

  it("거래내역이 없으면 가져오기를 안내한다", async () => {
    renderPage();
    expect(await screen.findByText(/가져온 거래내역이 없습니다/)).toBeInTheDocument();
  });

  it("명단을 읽을 수 없으면 아무것도 조회하지 않는다", () => {
    renderPage(makeCtx({ canReadRoster: false }));
    expect(screen.getByText(/현재·차기 임원만/)).toBeInTheDocument();
    expect(listBankRows).not.toHaveBeenCalled();
  });
  it("후보는 선택한 연도 안의 거래만: 전년도 정정 거래는 날짜가 가까워도 나오지 않는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([bank(1, { occurred_at: "2026-03-01T01:00:00+00:00" })]); // 2026-03-01 KST, the year's first day
    vi.mocked(listTransactions).mockResolvedValue([
      tx(5, { summary: "작년 정정", occurred_on: "2026-02-28", prior_year_correction: true }),
      tx(6, { summary: "올해 간식", occurred_on: "2026-03-02" }),
    ]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "거래 찾기" }));
    expect(screen.getByRole("button", { name: "#6 올해 간식 연결" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /작년 정정/ })).not.toBeInTheDocument();
  });
});

describe("가져오기", () => {
  const pdf = new File(["x"], "거래내역.pdf", { type: "application/pdf" });
  const openImport = async () => {
    renderPage();
    await reads(2);
    await userEvent.click(screen.getByRole("button", { name: "+ KB PDF 가져오기" }));
  };
  const upload = (f = pdf) => userEvent.upload(screen.getByLabelText("거래내역 PDF"), f);

  it("암호 칸에서 Enter를 눌러도 PDF를 읽고(폼 제출), 파일이 없으면 읽지 않는다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    await openImport();
    const pw = screen.getByLabelText("PDF 암호(있을 때만)");
    expect(pw.closest("form")).not.toBeNull();
    await userEvent.type(pw, "pw1{Enter}");
    expect(parseKbPdf).not.toHaveBeenCalled();
    await upload();
    await userEvent.type(pw, "2{Enter}");
    expect(parseKbPdf).toHaveBeenCalledWith(pdf, "pw12");
  });

  it("PDF를 읽어 미리보고, 가져오면 접히고 목록을 다시 읽는다. 암호 칸은 비운다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000), parsed("2026-06-17 09:00:00", 5500, 0, 1294500)]);
    await openImport();
    await upload();
    await userEvent.type(screen.getByLabelText("PDF 암호(있을 때만)"), "pw1234");
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    expect(parseKbPdf).toHaveBeenCalledWith(pdf, "pw1234");
    const preview = await screen.findByRole("region", { name: "가져오기 미리보기" });
    expect(preview).toHaveTextContent("2026-06-16 ~ 2026-06-17");
    expect(preview).toHaveTextContent("2건 (입금 1건 300,000원 · 출금 1건 5,500원)");
    expect(preview).toHaveTextContent("1,000,000원 → 1,294,500원");
    expect(screen.getByLabelText("PDF 암호(있을 때만)")).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "2건 가져오기" }));
    expect(importBankRows).toHaveBeenCalledWith(1, expect.arrayContaining([expect.objectContaining({ balance: 1300000 })]), false);
    expect(notify).toHaveBeenCalledWith("2건을 가져왔습니다.");
    // Folded again, and the list is read once more with the new rows
    await waitFor(() => expect(screen.queryByRole("region", { name: "KB PDF 가져오기" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "+ KB PDF 가져오기" })).toHaveAttribute("aria-expanded", "false");
    await reads(4);
  });

  describe("되돌릴 수 없는 가져오기", () => {
    const FOR_GOOD = "가져온 은행 내역은 삭제할 수 없습니다. 이 조직의 통장 파일이 맞는지 확인해 주세요.";
    const preview = async () => {
      vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 30000, 0, 970000), parsed("2026-06-17 09:00:00", 0, 5000, 975000)]);
      await openImport();
      await upload();
      await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
      return screen.findByRole("region", { name: "가져오기 미리보기" });
    };

    it("미리보기에 지울 수 없다고 적고, 저장된 마지막 내역과 파일의 첫 내역을 나란히 보인다(거래 전 잔액도)", async () => {
      vi.mocked(newestBankRow).mockResolvedValue({ occurred_at: "2026-06-15T15:30:00+00:00", balance: 1000000 }); // 06-16 00:30 KST
      const region = await preview();
      expect(newestBankRow).toHaveBeenCalledWith(1);
      expect(region).toHaveTextContent(FOR_GOOD);
      expect(within(region).getByText("저장된 마지막 내역").closest("div")).toHaveTextContent("2026-06-16 00:30 · 잔액 1,000,000원");
      expect(within(region).getByText("가져올 파일의 첫 내역").closest("div")).toHaveTextContent("2026-06-16 10:00 · 잔액 970,000원 (거래 전 1,000,000원)");
    });

    it("저장된 내역이 없으면 비교는 없고 경고만 있다", async () => {
      const region = await preview();
      expect(region).toHaveTextContent(FOR_GOOD);
      expect(within(region).queryByText("저장된 마지막 내역")).toBeNull();
    });

    it("마지막 내역을 읽지 못하면 '없음'처럼 보이지 않게 알리고, 미리보기는 그대로 된다", async () => {
      vi.mocked(newestBankRow).mockRejectedValue(new Error("down"));
      const region = await preview();
      expect(within(region).getByText("저장된 마지막 내역").closest("div")).toHaveTextContent("불러오지 못했습니다");
      expect(screen.getByRole("button", { name: "2건 가져오기" })).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("이어지지 않는다고 물을 때도 두 내역과 지울 수 없음을 함께 보인다", async () => {
      vi.mocked(newestBankRow).mockResolvedValue({ occurred_at: "2026-06-01T00:00:00+00:00", balance: 50000 });
      vi.mocked(importBankRows).mockRejectedValueOnce(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`));
      await preview();
      await userEvent.click(screen.getByRole("button", { name: "2건 가져오기" }));
      expect(await answer("취소")).toBe(
        "빠진 기간이 있을 수 있습니다\n컴퓨터학과에 이미 있는 내역과 이어지지 않습니다.\n\n" +
          "저장된 마지막 내역: 2026-06-01 09:00 · 잔액\u00a050,000원\n가져올 파일의 첫 내역: 2026-06-16 10:00 · 잔액\u00a0970,000원 (거래\u00a0전\u00a01,000,000원)\n\n" +
          `${FOR_GOOD} 그래도 가져오면 빠진 기간의 거래는 나중에 따로 가져와야 합니다.`,
      );
      expect(importBankRows).toHaveBeenCalledTimes(1);
    });
  });

  it("파일을 고른 뒤에도 입력 칸은 그대로이고, 취소하면 비워진다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    await openImport();
    const field = screen.getByLabelText<HTMLInputElement>("거래내역 PDF");
    await upload();
    expect(screen.getByLabelText("거래내역 PDF")).toBe(field);
    expect(screen.getByText("거래내역.pdf")).toBeInTheDocument(); // FileDropzone clears the input and shows the name
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "취소" }));
    expect(screen.queryByText("거래내역.pdf")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PDF 읽기" })).toBeDisabled();
    expect(screen.queryByRole("region", { name: "가져오기 미리보기" })).not.toBeInTheDocument();
  });

  it("건너뛴 건수를 알린다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockResolvedValue({ added: 1, skipped: 4 });
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    expect(notify).toHaveBeenCalledWith("1건을 가져왔습니다 (이미 있는 4건은 건너뜀).");
  });

  it("파서가 거부하면 이유를 보이고 미리보기는 없다", async () => {
    vi.mocked(parseKbPdf).mockRejectedValue(new BankPdfError("password_wrong", null));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("암호가 맞지 않습니다");
    expect(screen.queryByRole("region", { name: "가져오기 미리보기" })).not.toBeInTheDocument();
  });

  it("이어지지 않는 파일은 확인을 받고 다시 보낸다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockRejectedValueOnce(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    // says which department it saves into
    expect(await answer("그래도 가져오기")).toBe(
      "빠진 기간이 있을 수 있습니다\n컴퓨터학과에 이미 있는 내역과 이어지지 않습니다.\n\n" +
        "가져온 은행 내역은 삭제할 수 없습니다. 이 조직의 통장 파일이 맞는지 확인해 주세요. 그래도 가져오면 빠진 기간의 거래는 나중에 따로 가져와야 합니다.",
    );
    await waitFor(() => expect(importBankRows).toHaveBeenCalledTimes(2));
    expect(vi.mocked(importBankRows).mock.calls.map((c) => c[2])).toEqual([false, true]);
  });

  it("확인을 거절하면 다시 보내지 않고 미리보기를 그대로 둔다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockRejectedValue(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    await answer("취소");
    expect(importBankRows).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "1건 가져오기" })).toHaveFocus()); // off while saving: the dialog cannot give it back
    expect(screen.getByRole("region", { name: "가져오기 미리보기" })).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  it("다른 가져오기 오류는 그대로 보여 준다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockRejectedValue(new Error("3번째 줄의 거래일시가 올바르지 않습니다"));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("3번째 줄의 거래일시가 올바르지 않습니다");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("PDF가 아닌 파일은 읽지 않는다", async () => {
    await openImport();
    await userEvent.setup({ applyAccept: false }).upload(screen.getByLabelText("거래내역 PDF"), new File(["x"], "a.png", { type: "image/png" }));
    expect(screen.getByRole("alert")).toHaveTextContent("PDF 파일만");
    expect(screen.getByRole("button", { name: "PDF 읽기" })).toBeDisabled();
  });

  it("끌어다 놓은 PDF가 아닌 파일도 읽지 않는다", async () => {
    await openImport();
    fireEvent.drop(screen.getByText("거래내역 PDF").closest("label")!, { dataTransfer: { files: [new File(["x"], "a.xlsx")] } });
    expect(screen.getByRole("alert")).toHaveTextContent("PDF 파일만");
    expect(screen.getByRole("button", { name: "PDF 읽기" })).toBeDisabled();
  });

  it("읽기 전용 연도에서는 가져오기 화면이 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    expect(await screen.findByText("증빙 필요 0건")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ KB PDF 가져오기" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("거래내역 PDF")).not.toBeInTheDocument();
  });

  it("가져오기 오류가 나면 펼친 채로 두고, 닫으면 읽던 미리보기를 버린다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockRejectedValue(new Error("3번째 줄의 거래일시가 올바르지 않습니다"));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("3번째 줄");
    expect(screen.getByRole("region", { name: "KB PDF 가져오기" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "가져오기 닫기" }));
    expect(screen.queryByRole("region", { name: "KB PDF 가져오기" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "+ KB PDF 가져오기" }));
    expect(screen.queryByRole("region", { name: "가져오기 미리보기" })).not.toBeInTheDocument();
  });
  it("가져오는 도중 패널을 닫았다 다시 열어도, 먼저 시작한 저장이 끝나며 새 패널을 닫지 않는다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    let finish!: (r: { added: number; skipped: number }) => void;
    vi.mocked(importBankRows).mockReturnValue(new Promise((r) => (finish = r)));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    await userEvent.click(screen.getByRole("button", { name: "가져오기 닫기" })); // the save keeps running
    await userEvent.click(screen.getByRole("button", { name: "+ KB PDF 가져오기" }));
    await upload(new File(["y"], "다른.pdf", { type: "application/pdf" }));
    await act(async () => finish({ added: 1, skipped: 0 }));
    expect(notify).toHaveBeenCalledWith("1건을 가져왔습니다.");
    await reads(4); // the list is refreshed ...
    expect(screen.getByRole("region", { name: "KB PDF 가져오기" })).toBeInTheDocument(); // ... the new panel stays
    expect(screen.getByText("다른.pdf")).toBeInTheDocument();
  });
  it("첫 저장이 이어지지 않음으로 거절되는 사이 패널이 사라졌으면 확인 창도 두 번째 저장도 없다", async () => {
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    let reject!: (e: Error) => void;
    vi.mocked(importBankRows).mockReturnValue(new Promise((_, r) => (reject = r)));
    const { unmount } = render(<MemoryRouter><BankPage ctx={makeCtx()} /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "+ KB PDF 가져오기" }));
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    unmount(); // another department was chosen / the screen was left
    await act(async () => reject(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`)));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(importBankRows).toHaveBeenCalledTimes(1);
  });

  it("패널이 접히는 중에 첫 저장이 거절돼도 확인 창을 띄우지 않는다", async () => {
    allowMotion();
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    let reject!: (e: Error) => void;
    vi.mocked(importBankRows).mockReturnValue(new Promise((_, r) => (reject = r)));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
    fireEvent.click(screen.getByRole("button", { name: "가져오기 닫기" }));
    expect(document.querySelector("[inert] [aria-label='KB PDF 가져오기']")).not.toBeNull(); // still on screen, folding
    await act(async () => reject(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`)));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(importBankRows).toHaveBeenCalledTimes(1);
  });

  it("묻는 동안 패널이 사라지거나 접히기 시작했으면, 가져오라고 답해도 두 번째 저장은 없다", async () => {
    allowMotion();
    vi.mocked(parseKbPdf).mockResolvedValue([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]);
    vi.mocked(importBankRows).mockRejectedValue(new Error(`가져온 내역이 ${NOT_CONTINUOUS}(빠진 기간이 있을 수 있습니다)`));
    const fold = () => fireEvent.click(screen.getByRole("button", { name: "가져오기 닫기" }));
    for (const leave of [(unmount: () => void) => unmount(), fold]) {
      vi.mocked(importBankRows).mockClear();
      const { unmount } = render(<MemoryRouter><BankPage ctx={makeCtx()} /></MemoryRouter>);
      await userEvent.click(screen.getByRole("button", { name: "+ KB PDF 가져오기" }));
      await upload();
      await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
      await userEvent.click(await screen.findByRole("button", { name: "1건 가져오기" }));
      await screen.findByRole("alertdialog");
      leave(unmount);
      await answer("그래도 가져오기");
      await act(async () => {});
      expect(importBankRows).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    }
  });

  it("PDF를 읽는 동안에는 파일 칸이 잠겨 있어 다른 파일을 고를 수 없다", async () => {
    let finish!: (rows: ParsedBankRow[]) => void;
    vi.mocked(parseKbPdf).mockReturnValue(new Promise((r) => (finish = r)));
    await openImport();
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "PDF 읽기" }));
    expect(screen.getByLabelText("거래내역 PDF")).toBeDisabled();
    await act(async () => finish([parsed("2026-06-16 10:00:00", 0, 300000, 1300000)]));
    expect(screen.getByLabelText("거래내역 PDF")).toBeEnabled();
    expect(await screen.findByRole("region", { name: "가져오기 미리보기" })).toBeInTheDocument();
  });
});

describe("입금 정리", () => {
  const student = { id: 1, org_id: 1, name: "홍길동", student_no: "2024000001", status: "enrolled", cohort: 2024, created_at: "", updated_at: "", entry_type: "regular" } as const;
  const feeData = (payments: FeeData["payments"] = []): FeeData => ({
    students: [student], fees: [{ id: 1, org_id: 1, cohort: 2024, amount: 30000, created_at: "", updated_at: "" }], payments, entries: [], refunds: [], refundEntries: [], openRefunds: [],
  });
  const deposit = (over: Partial<BankRow> = {}) => bank(1, { out_amount: 0, in_amount: 30000, counterparty: "홍길동 001", ...over });

  beforeEach(() => {
    vi.mocked(listCategories).mockReset().mockResolvedValue([{ id: 3, student_fee: true, event_fee: false } as Category]);
    vi.mocked(loadFeeData).mockReset().mockResolvedValue(feeData());
    vi.mocked(saveDraft).mockReset().mockResolvedValue(77);
    vi.mocked(setPaymentLinks).mockReset().mockResolvedValue();
    vi.mocked(submitTransaction).mockReset().mockResolvedValue("confirming");
    vi.mocked(cancelTransaction).mockReset().mockResolvedValue();
  });

  it("확실한 입금을 거래로 만들어 제출하고 은행 행과 연결한 뒤 목록을 다시 읽는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([deposit()]);
    renderPage();
    expect(await screen.findByText("입금 정리 · 확실 1건 · 확인 필요 0건")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "선택한 1건 만들기" }));
    await answer("1건 만들기");
    await waitFor(() => expect(linkBankRow).toHaveBeenCalledWith(1, 77));
    expect(setPaymentLinks).toHaveBeenCalledWith(77, [{ student_id: 1, amount: 30000 }]);
    expect(notify).toHaveBeenCalledWith("1건의 학생회비 거래를 만들어 제출했습니다.");
    await waitFor(() => expect(listBankRows).toHaveBeenCalledTimes(4)); // panel and list, twice
  });

  it("연도 밖 입금은 정리 대상이 아니다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([deposit({ occurred_at: "2026-02-27T01:00:00+00:00" })]);
    renderPage();
    await waitFor(() => expect(loadFeeData).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("region", { name: "입금 정리" })).not.toBeInTheDocument();
  });

  it("은행 연결만 실패하면 거래 번호를 알리고, 다시 읽은 목록에서는 다시 만들 수 없고 거래 찾기 후보로 뜬다", async () => {
    let made = false;
    const submitted = tx(77, { kind: "income", amount: 30000, summary: "학생회비 납부 (1명)", occurred_on: "2026-06-16", status: "confirming" });
    vi.mocked(listBankRows).mockResolvedValue([deposit()]);
    vi.mocked(listTransactions).mockImplementation(async () => (made ? [submitted] : []));
    vi.mocked(loadFeeData).mockImplementation(async () =>
      feeData(made ? [{ id: 1, org_id: 1, student_id: 1, source: "ledger", transaction_id: 77, amount: 30000, basis: null, request_id: null, created_at: "" }] : []),
    );
    vi.mocked(saveDraft).mockImplementation(async () => ((made = true), 77));
    vi.mocked(linkBankRow).mockRejectedValue(new Error("연결할 수 없습니다"));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "선택한 1건 만들기" }));
    await answer("1건 만들기");
    expect(await screen.findByText(/거래\(#77\)는 제출되었으나 은행 연결에 실패했습니다. '거래 찾기'에서 연결해 주세요./)).toBeInTheDocument();
    expect(cancelTransaction).not.toHaveBeenCalled();
    // reloaded: the panel no longer offers to make it again, and 거래 찾기 lists the submitted transaction
    expect(await screen.findByText(/이 학생의 같은 금액 거래가 이미 제출되어 있습니다/)).toBeInTheDocument();
    expect(screen.getByLabelText("홍길동 001 입금 선택")).toBeDisabled();
    expect(screen.getByRole("button", { name: "선택한 0건 만들기" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "미연결 입금" }));
    await userEvent.click(screen.getByRole("button", { name: "거래 찾기" }));
    expect(screen.getByRole("button", { name: "#77 학생회비 납부 (1명) · 홍길동(2024000001) 연결" })).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledTimes(1);
  });

  it("그 사이 다른 거래와 연결된 입금이면, 다시 읽은 목록에서 빠지고 취소할 거래로 가는 링크가 남는다", async () => {
    let row = deposit();
    vi.mocked(listBankRows).mockImplementation(() => cached("rows", async () => [row]));
    vi.mocked(linkBankRow).mockImplementation(async () => {
      await listBankRows(1, "", ""); // the badges read the rows while the pairing waits for the other officer's
      row = deposit({ transaction_id: 9 });
      throw new Error("이미 다른 거래와 연결된 은행 내역입니다");
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "선택한 1건 만들기" }));
    await answer("1건 만들기");
    const link = await screen.findByRole("link", { name: "거래 #77 새 탭에서 열기" });
    await waitFor(() => expect(screen.queryByLabelText("홍길동 001 입금 선택")).not.toBeInTheDocument());
    expect(link).toHaveAttribute("href", "/ledger/77");
    expect(link).toBeInTheDocument();
    expect(cancelTransaction).not.toHaveBeenCalled();
  });

  it("읽기 전용 연도에서는 정리 목록을 읽지도 보이지도 않는다", async () => {
    vi.mocked(listBankRows).mockResolvedValue([deposit()]);
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByText("증빙 필요 0건");
    await new Promise((r) => setTimeout(r, 400));
    expect(loadFeeData).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "입금 정리" })).not.toBeInTheDocument();
  });
});

describe("화면 구성", () => {
  it("탭 없이 대조 목록이 바로 보이고, 가져오기는 접혀 있다", async () => {
    renderPage();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "은행 대조" })).toBeInTheDocument();
    expect(await screen.findByText("증빙 필요 0건")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ KB PDF 가져오기" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("거래내역 PDF")).not.toBeInTheDocument();
  });
});
