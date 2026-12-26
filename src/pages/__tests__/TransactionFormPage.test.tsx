import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  listPaymentLinks,
  loadFeeData,
  attachEvidence,
  currentUserId,
  fileSha256,
  ledgerErrorMessage,
  listCategories,
  listEvents,
  loadTransactionDetail,
  saveDraft,
  setPaymentLinks,
  submitTransaction,
  uploadEvidence,
} from "../../lib/db/ledger";
import { listEventLinks, loadEventData, setEventPayments } from "../../lib/db/events";
import {
  addTransactionEvidence,
  getRefundLink,
  listFeePolicies,
  listTransactionEvidences,
  removeTransactionEvidence,
  setRefundLink,
} from "../../lib/db/refunds";
import { ApiError, heicToJpeg, ocrReceipt } from "../../lib/api";
import { UnansweredError } from "../../lib/unanswered";
import { getBudgetExecution } from "../../lib/db/budget";
import { cached } from "../../lib/db/cache";
import { listClosings } from "../../lib/db/closing";
import type { BudgetExecution, ExecutionLine } from "../../types/budget";
import type { FiscalYearClosing } from "../../types/closing";
import type { ReceiptOut } from "../../types/receipt";
import { answer, mountConfirm, moveAway } from "../../test/confirm";
import { makeCtx, role, year } from "../../test/orgFixtures";
import type { Category, EventFee, EventParticipant, EventPayment, FeeData, LedgerEvent, Student, StudentPayment, Transaction } from "../../types/ledger";
import { notify } from "../../components/Toast";
import { confirmDialog } from "../../components/ui/ConfirmDialog";
import TransactionFormPage from "../TransactionFormPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/events");
vi.mock("../../lib/db/refunds");
vi.mock("../../lib/db/budget");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), ocrReceipt: vi.fn(), heicToJpeg: vi.fn() }));
vi.mock("../../components/EvidenceView", () => ({ default: ({ path }: { path: string }) => <p>증빙 보기 {path}</p> }));
vi.mock("../../components/Toast");

const cats: Category[] = [
  { id: 2, org_id: 1, kind: "expense", name: "행사비", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false },
];
const approved: Transaction = {
  id: 7, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 2, occurred_on: "2026-04-01", amount: 3000,
  summary: "간식", counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record",
  status: "approved", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null,
  created_at: "", updated_at: "", event_id: null,
  evidence_path: "", evidence_hash: "", evidence_fingerprint: "", evidence_total: null, duplicate_suspect: false,
};
const ev = (id: number, name: string, hidden = false): LedgerEvent => ({ id, org_id: 1, fiscal_year_id: 2, name, hidden, created_at: "" });

const Ledger = () => <p>장부 화면 {useLocation().search}</p>;

function renderPage(first = makeCtx(), path = "/ledger/new") {
  const page = (ctx: typeof first) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/ledger/new" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="/ledger/:id/edit" element={<TransactionFormPage ctx={ctx} />} />
        <Route path="/ledger/:id" element={<p>상세 화면</p>} />
        <Route path="/ledger" element={<Ledger />} />
      </Routes>
    </MemoryRouter>
  );
  const { rerender } = render(page(first));
  return { change: (ctx: typeof first) => rerender(page(ctx)) };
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
  mountConfirm();
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(getBudgetExecution).mockReset().mockResolvedValue(null);
  vi.mocked(loadFeeData).mockResolvedValue({ students: [], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
  vi.mocked(listPaymentLinks).mockResolvedValue([]);
  vi.mocked(loadEventData).mockResolvedValue({ fees: [], participants: [], payments: [], approvedIds: new Set() });
  vi.mocked(listEventLinks).mockResolvedValue([]);
  vi.mocked(listFeePolicies).mockResolvedValue([]);
  vi.mocked(getRefundLink).mockResolvedValue(null);
  vi.mocked(listTransactionEvidences).mockResolvedValue([]);
  vi.mocked(setRefundLink).mockResolvedValue();
  vi.mocked(addTransactionEvidence).mockResolvedValue(1);
  vi.mocked(removeTransactionEvidence).mockResolvedValue();
  vi.mocked(setEventPayments).mockResolvedValue();
  vi.mocked(listCategories).mockResolvedValue(cats);
  vi.mocked(listEvents).mockResolvedValue([ev(5, "MT"), ev(6, "옛 행사", true)]);
  vi.mocked(saveDraft).mockResolvedValue(11);
  vi.mocked(submitTransaction).mockResolvedValue("confirming");
  vi.mocked(loadTransactionDetail).mockResolvedValue({
    tx: approved, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false,
  });
  vi.mocked(uploadEvidence).mockReset().mockResolvedValue("me/evidence/f.jpg");
  vi.mocked(fileSha256).mockResolvedValue("hash1");
  vi.mocked(currentUserId).mockResolvedValue("me");
  vi.mocked(attachEvidence).mockReset().mockResolvedValue(false);
  vi.mocked(ocrReceipt).mockReset().mockResolvedValue(ocr({}));
  vi.mocked(heicToJpeg).mockReset().mockImplementation(async (f) => new File(["jpeg"], f.name.replace(/\.heic$/i, ".jpg"), { type: "image/jpeg" }));
});

const ocr = (over: Partial<ReceiptOut>) =>
  ({ total_amount: 12000, merchant_name: "편의점", transaction_date: "2026-05-03 12:30", receipt_fingerprint: "fp1", ...over }) as ReceiptOut;
const photo = () => new File(["x"], "r.jpg", { type: "image/jpeg" });

async function fill(user: ReturnType<typeof userEvent.setup>, amount: string) {
  await screen.findByLabelText("금액");
  await user.selectOptions(screen.getByLabelText("항목"), "2");
  await user.clear(screen.getByLabelText("금액"));
  await user.type(screen.getByLabelText("금액"), amount);
  await user.type(screen.getByLabelText("적요"), "회의 간식");
}

describe("TransactionFormPage", () => {
  it("맨 위에 장부 목록으로 돌아가는 링크가 있다", async () => {
    renderPage();
    expect(await screen.findByRole("link", { name: "← 장부" })).toHaveAttribute("href", "/ledger");
  });

  it.each(["/ledger/new", "/ledger/7/edit", "/ledger/new?refund_student=1"])(
    "마감 요청 중에는 %s 로 바로 들어와도 폼 대신 안내와 마감 화면 링크만 있다",
    async (path) => {
      vi.mocked(listClosings).mockResolvedValue({ closings: [{ id: 5, fiscal_year_id: 2, status: "requested" } as FiscalYearClosing], names: new Map() });
      renderPage(makeCtx(), path);
      expect(await screen.findByText("마감 요청 중이라 거래를 작성하거나 수정할 수 없습니다.")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "연도 마감 화면" })).toHaveAttribute("href", "/ledger/closing");
      expect(screen.getByRole("link", { name: "← 장부" })).toHaveAttribute("href", "/ledger");
      expect(screen.queryByLabelText("금액")).toBeNull();
      expect(screen.queryByRole("button", { name: "임시저장" })).toBeNull();
    },
  );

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
      tx: { ...approved, fiscal_year_id: 1 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false,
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
      tx: { ...approved, event_id: 6 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false,
    });
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByLabelText("행사")).toHaveValue("6");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ replaces_id: 7, event_id: 6 }));
  });

  it("반려된 거래를 고칠 때 반려 사유를 보여 준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, status: "rejected", rejected_reason: "금액 오류" }, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByText("반려 사유: 금액 오류")).toBeInTheDocument();
  });

  it("저장된 숨긴 행사·항목은 다른 값을 골랐다가도 다시 고를 수 있다", async () => {
    const user = userEvent.setup();
    vi.mocked(listCategories).mockResolvedValue([...cats, { ...cats[0], id: 3, name: "옛 항목", hidden: true }]);
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, event_id: 6, category_id: 3 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false,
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

  it("증빙이 없는 지출은 제출하기 전에 한 번 묻고, 거절하면 저장도 하지 않는다. 답하면 저장한 id로 제출한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "2000");
    const submit = screen.getByRole("button", { name: "저장 후 제출" });
    await user.click(submit);
    expect(await answer("취소")).toBe("증빙 사진 없이 제출할까요?\n2026-06-15 · 2,000원\n회의 간식\n\n승인자가 반려하거나 마감 점검에서 경고가 뜰 수 있습니다.");
    expect(saveDraft).not.toHaveBeenCalled();
    expect(submit).toHaveFocus();
    await user.click(submit);
    await answer("증빙 없이 제출");
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(submitTransaction).toHaveBeenCalledWith(11);
    expect(notify).toHaveBeenLastCalledWith("제출했습니다.");
  });

  it("증빙을 붙인 지출과 증빙 없는 수입은 묻지 않고 제출한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "2000");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await waitFor(() => expect(submitTransaction).toHaveBeenCalledWith(11));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    cleanup();
    mountConfirm();
    vi.mocked(submitTransaction).mockClear();
    vi.mocked(listCategories).mockResolvedValue([{ id: 3, org_id: 1, kind: "income", name: "후원금", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false }]);
    renderPage();
    await user.selectOptions(await screen.findByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "3");
    await user.type(screen.getByLabelText("금액"), "2000");
    await user.type(screen.getByLabelText("적요"), "후원");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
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

  it("증빙 OCR은 빈 금액·지급처와 손대지 않은 날짜만 채운다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.type(screen.getByLabelText("지급처"), "직접 쓴 곳");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    expect(await screen.findByDisplayValue("12000")).toBeInTheDocument();
    expect(screen.getByLabelText("지급처")).toHaveValue("직접 쓴 곳");
    expect(screen.getByLabelText("날짜")).toHaveValue("2026-05-03");
  });

  /** Opens the form and attaches a photo that reads as `over`; the line under the file box. */
  const attach = async (over: Partial<ReceiptOut>, user = userEvent.setup()) => {
    if (!screen.queryByLabelText("금액")) {
      renderPage();
      await screen.findByLabelText("금액");
    }
    vi.mocked(ocrReceipt).mockResolvedValue(ocr(over));
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^자동 입력/));
    return screen.getByRole("status").textContent;
  };
  const boxes = () => ["금액", "지급처", "날짜"].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value);

  it.each(["2026.05.03 12:30", "2026/5/3", "2026. 5. 3", "26/05/03(일) 12:30", "2026년 5월 3일 오후 2:10"])(
    "영수증 날짜가 '%s' 모양이어도 날짜 칸을 채우고, 채운 칸을 알린다",
    async (transaction_date) => {
      expect(await attach({ transaction_date })).toBe("자동 입력: 금액 · 지급처 · 날짜");
      expect(boxes()).toEqual(["12000", "편의점", "2026-05-03"]);
      expect(screen.getByRole("status")).not.toHaveClass("text-warning");
    },
  );

  it("날짜를 못 읽으면 오늘 날짜 그대로라고 알리고, 날짜를 고치면 그 말은 사라진다", async () => {
    expect(await attach({ transaction_date: "" })).toBe("자동 입력: 금액 · 지급처 (날짜는 읽지 못해 오늘 날짜 그대로입니다. 확인해 주세요)");
    expect(screen.getByRole("status")).toHaveClass("text-warning");
    expect(boxes()[2]).toBe("2026-06-15");
    fireEvent.change(screen.getByLabelText("날짜"), { target: { value: "2026-06-10" } });
    expect(screen.getByRole("status")).toHaveTextContent(/^자동 입력: 금액 · 지급처$/);
  });

  it("달력에 없는 날짜는 읽지 못한 것으로, 연도 밖 날짜는 그 이유와 함께 알리고 채우지 않는다", async () => {
    expect(await attach({ transaction_date: "2026-02-30" })).toContain("날짜는 읽지 못해");
    expect(await attach({ transaction_date: "2025.01.02 10:00" })).toBe(
      "자동 입력: 금액 · 지급처 (영수증 날짜(2025-01-02)가 이 회계연도 밖이라 오늘 날짜 그대로입니다. 확인해 주세요)",
    );
    expect(boxes()[2]).toBe("2026-06-15");
  });

  it("합계를 못 읽어도 읽은 지급처와 날짜는 채우고, 못 읽은 칸을 말한다", async () => {
    expect(await attach({ total_amount: null })).toBe("자동 입력: 지급처 · 날짜 (금액 칸은 읽지 못했습니다. 직접 입력해 주세요)");
    expect(boxes()).toEqual(["", "편의점", "2026-05-03"]);
    expect(await attach({ total_amount: null, merchant_name: "", transaction_date: "" })).toBe(
      "자동 입력: 없음 (금액 · 지급처 칸은 읽지 못했습니다. 직접 입력해 주세요. 날짜는 읽지 못해 오늘 날짜 그대로입니다. 확인해 주세요)",
    );
  });

  it("사진을 바꾸면 앞 영수증이 채운 값은 지우고, 직접 고쳐 쓴 칸은 둔다", async () => {
    const user = userEvent.setup();
    await attach({}, user);
    await user.clear(screen.getByLabelText("지급처"));
    await user.type(screen.getByLabelText("지급처"), "직접 고친 곳");
    expect(await attach({ total_amount: 7000, merchant_name: "문구점", transaction_date: "2026.05.20" }, user)).toBe(
      "자동 입력: 금액 · 날짜 (지급처 칸은 이미 적힌 값 그대로입니다)",
    );
    expect(boxes()).toEqual(["7000", "직접 고친 곳", "2026-05-20"]);
    // nothing readable on the next one: the former receipt's amount and date must not stay
    await attach({ total_amount: null, merchant_name: "", transaction_date: "" }, user);
    expect(boxes()).toEqual(["", "직접 고친 곳", "2026-06-15"]);
  });

  it("바꾼 사진을 읽는 동안에도 앞 영수증의 값은 남아 있지 않다", async () => {
    const user = userEvent.setup();
    await attach({}, user);
    vi.mocked(ocrReceipt).mockReturnValue(new Promise(() => {}));
    await user.upload(screen.getByLabelText(/증빙/), photo());
    expect(screen.getByRole("status")).toHaveTextContent("영수증을 읽는 중…");
    expect(boxes()).toEqual(["", "", "2026-06-15"]);
  });

  it.each(["읽은 값", "실패"])("앞 사진의 답(%s)이 늦게 와도 지금 사진의 값과 안내를 바꾸지 않는다", async (kind) => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    let late!: () => void;
    vi.mocked(ocrReceipt).mockImplementationOnce(
      () => new Promise((read, fail) => (late = () => (kind === "실패" ? fail(new ApiError(429, "요청이 너무 많습니다.")) : read(ocr({ total_amount: 99000, merchant_name: "앞 가게" }))))),
    );
    await user.upload(screen.getByLabelText(/증빙/), photo());
    const line = await attach({ total_amount: null, merchant_name: "문구점" }, user);
    await act(async () => late());
    expect(boxes()).toEqual(["", "문구점", "2026-05-03"]);
    expect(screen.getByRole("status").textContent).toBe(line);
  });

  it("증빙을 떼면 그 영수증이 채운 값도 지우고, 직접 쓴 금액·날짜는 둔다", async () => {
    const user = userEvent.setup();
    await attach({}, user);
    await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
    expect(boxes()).toEqual(["", "", "2026-06-15"]);
    expect(screen.queryByRole("status")).toBeNull();
    await attach({}, user);
    await user.type(screen.getByLabelText("금액"), "5"); // 120005: typed over
    fireEvent.change(screen.getByLabelText("날짜"), { target: { value: "2026-05-04" } });
    await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
    expect(boxes()).toEqual(["120005", "", "2026-05-04"]);
  });

  it("저장된 거래의 값은 사진을 바꾸거나 떼도 지우지 않고, 채우지 않은 이유를 말한다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, status: "draft", counterparty: "분식집", evidence_path: "me/evidence/old.jpg" },
      actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    await screen.findByLabelText("금액");
    expect(await attach({ total_amount: 3000 }, user)).toBe("자동 입력: 없음 (금액 · 지급처 · 날짜 칸은 이미 적힌 값 그대로입니다)");
    await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
    expect(boxes()).toEqual(["3000", "분식집", "2026-04-01"]);
  });

  it("파일 형식이 틀리면 앞 증빙이 그대로 붙어 있으므로 채운 값도 그대로다", async () => {
    const user = userEvent.setup({ applyAccept: false });
    await attach({}, user);
    await user.upload(screen.getByLabelText(/증빙/), new File(["x"], "memo.txt", { type: "text/plain" }));
    expect(screen.getByRole("status")).toHaveTextContent("지원하지 않는 파일 형식입니다.");
    expect(screen.getByText("새 증빙: r.jpg")).toBeInTheDocument();
    expect(boxes()).toEqual(["12000", "편의점", "2026-05-03"]);
  });

  it("영수증을 읽지 못한 이유(요청 한도·권한·네트워크)를 구분해 알리고, 앞 영수증의 값은 남기지 않는다", async () => {
    const user = userEvent.setup();
    await attach({}, user);
    const rest = " (빈 칸은 직접 입력해 주세요. 날짜는 오늘 날짜 그대로입니다. 확인해 주세요)";
    for (const [error, reason] of [
      [new ApiError(429, "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."), " 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."],
      [new ApiError(403, "현직 임원 권한이 필요합니다. 소속과 역할을 확인해 주세요."), " 현직 임원 권한이 필요합니다. 소속과 역할을 확인해 주세요."],
      [new ApiError(0, "서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요."), " 서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요."],
      [new TypeError("x is not a function"), ""], // never the program's own words
    ] as const) {
      vi.mocked(ocrReceipt).mockRejectedValue(error);
      await user.upload(screen.getByLabelText(/증빙/), photo());
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe(`자동 입력을 하지 못했습니다.${reason}${rest}`));
      expect(boxes()).toEqual(["", "", "2026-06-15"]);
    }
    expect(screen.getByText("새 증빙: r.jpg")).toBeInTheDocument(); // attached all the same
  });

  it("증빙 OCR은 선택한 조직의 org_id로 읽는다", async () => {
    const user = userEvent.setup();
    const ctx = makeCtx();
    renderPage({ ...ctx, organization: { ...ctx.organization!, id: 9 } });
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await waitFor(() => expect(ocrReceipt).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ocrReceipt).mock.calls[0][1]).toBe(9);
  });

  it("아이폰 사진(HEIC)은 JPEG로 바꿔서 읽고 올린다: 원본은 OCR에도 저장소에도 가지 않는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    const heic = new File(["h"], "IMG_0001.HEIC");
    await user.upload(screen.getByLabelText(/증빙/), heic);
    expect(await screen.findByDisplayValue("12000")).toBeInTheDocument();
    expect(heicToJpeg).toHaveBeenCalledWith(heic);
    const read = vi.mocked(ocrReceipt).mock.calls[0][0];
    expect([read.name, read.type]).toEqual(["IMG_0001.jpg", "image/jpeg"]);
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    const stored = vi.mocked(uploadEvidence).mock.calls[0][0];
    expect([stored.name, stored.type]).toEqual(["IMG_0001.jpg", "image/jpeg"]);
    expect(vi.mocked(fileSha256).mock.calls[0][0]).toBe(stored); // the hash is of the file that is kept
  });

  it("변환이 실패하면 증빙을 붙이지 않고 사유를 보이며, 읽는 중 표시는 풀린다", async () => {
    vi.mocked(heicToJpeg).mockRejectedValue(new Error("파일을 처리할 수 없습니다. 파일이 손상되었거나 형식이 올바르지 않습니다."));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), new File(["h"], "bad.heic"));
    expect(await screen.findByText(/파일이 손상되었거나/)).toBeInTheDocument();
    expect(ocrReceipt).not.toHaveBeenCalled();
    expect(screen.queryByText("사진을 변환하는 중…")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("금액"), "5000");
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(uploadEvidence).not.toHaveBeenCalled();
  });

  it("첫 변환이 오래 걸려도 증빙 떼기로 취소할 수 있고, 늦게 끝난 변환은 버린다", async () => {
    let finish!: (f: File) => void;
    vi.mocked(heicToJpeg).mockReturnValue(new Promise<File>((r) => (finish = r)));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), new File(["h"], "slow.heic"));
    expect(await screen.findByText("사진을 변환하는 중…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
    expect(screen.queryByText("사진을 변환하는 중…")).not.toBeInTheDocument();
    finish(new File(["late"], "slow.jpg", { type: "image/jpeg" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(ocrReceipt).not.toHaveBeenCalled();
    expect(screen.queryByText(/새 증빙/)).not.toBeInTheDocument();
  });

  it("변환이 끝나기 전에 다른 사진을 고르면 늦게 끝난 변환은 버린다", async () => {
    let finish!: (f: File) => void;
    vi.mocked(heicToJpeg).mockReturnValue(new Promise<File>((r) => (finish = r)));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), new File(["h"], "slow.heic"));
    expect(await screen.findByText("사진을 변환하는 중…")).toBeInTheDocument();
    await user.upload(screen.getByLabelText(/증빙/), photo());
    expect(await screen.findByDisplayValue("12000")).toBeInTheDocument();
    finish(new File(["late"], "slow.jpg", { type: "image/jpeg" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(vi.mocked(ocrReceipt).mock.calls.map((c) => c[0].name)).toEqual(["r.jpg"]); // the late one was never read
  });

  it("저장 순서: saveDraft → 업로드 → attachEvidence → 제출, 금액이 다르면 경고만", async () => {
    const order: string[] = [];
    vi.mocked(saveDraft).mockImplementation(async () => (order.push("save"), 11));
    vi.mocked(uploadEvidence).mockImplementation(async () => (order.push("upload"), "me/evidence/f.jpg"));
    vi.mocked(attachEvidence).mockImplementation(async () => (order.push("attach"), false));
    vi.mocked(submitTransaction).mockImplementation(async () => (order.push("submit"), "confirming"));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await screen.findByDisplayValue("12000");
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "11000");
    expect(screen.getByText(/영수증 합계 12,000원과 금액이 다릅니다/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(order).toEqual(["save", "upload", "attach", "submit"]);
    expect(attachEvidence).toHaveBeenCalledWith(11, { path: "me/evidence/f.jpg", hash: "hash1", fingerprint: "fp1", total: 12000 });
    expect(uploadEvidence).toHaveBeenCalledWith(expect.any(File), "me"); // the account read when the save started
  });

  it("중복 경고를 취소하면 제출하지 않고, 다시 저장하면 올린 파일을 재사용해 허용으로 붙인다", async () => {
    vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("이미 장부에 같은 증빙이 있습니다"));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await screen.findByDisplayValue("12000");
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    const submit = screen.getByRole("button", { name: "저장 후 제출" });
    await user.click(submit);
    expect(await answer("취소")).toBe("이미 장부에 같은 증빙이 있습니다\n그래도 붙이면 중복 의심으로 표시되고, 해제 전에는 승인할 수 없습니다.");
    expect(await screen.findByText(/증빙은 붙이지 않았습니다/)).toBeInTheDocument();
    expect(submit).toHaveFocus(); // off while saving: the dialog cannot give it back
    expect(submitTransaction).not.toHaveBeenCalled();

    vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("이미 장부에 같은 증빙이 있습니다"));
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await answer("그래도 붙이기");
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(uploadEvidence).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ id: 11 })); // same draft, not a second one
    expect(attachEvidence).toHaveBeenLastCalledWith(11, expect.objectContaining({ path: "me/evidence/f.jpg" }), true);
    expect(submitTransaction).toHaveBeenCalledWith(11);
  });

  describe("중복 증빙이 확인되기 전에 화면을 떠나면", () => {
    const start = async () => {
      vi.mocked(notify).mockClear();
      vi.mocked(submitTransaction).mockClear();
      let refuse!: (e: Error) => void;
      vi.mocked(attachEvidence).mockReturnValueOnce(new Promise((_, r) => (refuse = r)));
      const user = userEvent.setup();
      const { change } = renderPage();
      await screen.findByLabelText("금액");
      await user.upload(screen.getByLabelText(/증빙/), photo());
      await screen.findByDisplayValue("12000");
      await user.selectOptions(screen.getByLabelText("항목"), "2");
      await user.type(screen.getByLabelText("적요"), "회의 간식");
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      await waitFor(() => expect(attachEvidence).toHaveBeenCalledOnce());
      return { change, refuse: () => act(async () => refuse(new Error("이미 장부에 같은 증빙이 있습니다"))), leave: () => user.click(screen.getByRole("link", { name: /장부/ })) };
    };
    const notAttached = async () => {
      await waitFor(() => expect(notify).toHaveBeenCalledExactlyOnceWith("임시저장은 했지만 증빙은 붙이지 않았습니다."));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(attachEvidence).toHaveBeenCalledOnce(); // never the second time, which would let the duplicate in
      expect(submitTransaction).not.toHaveBeenCalled();
    };

    it("다른 화면 위에서 묻지 않고, 증빙을 붙이지 않았다고 알린다", async () => {
      const { refuse, leave } = await start();
      await leave();
      await refuse();
      await notAttached();
    });

    it("같은 화면에서 연도만 바꿔도 새 연도 위에서 묻지 않는다", async () => {
      const { refuse, change } = await start();
      change(makeCtx({ year: year(3, 2027) }));
      await refuse();
      await notAttached();
    });

    it("폼만 사라지고 창이 남았으면, 붙이라고 답해도 붙이지 않는다", async () => {
      const { refuse, leave } = await start();
      await refuse();
      await screen.findByRole("alertdialog");
      await leave();
      await answer("그래도 붙이기");
      await notAttached();
    });

    it("묻던 창은 닫히고, 증빙을 붙이지 않았다고 알린다", async () => {
      const { refuse, leave } = await start();
      await refuse();
      await screen.findByRole("alertdialog");
      await leave();
      moveAway();
      await notAttached();
    });
  });

  describe("저장이 실패하면", () => {
    const LOST = "서버의 응답을 받지 못했습니다. 이미 처리됐을 수 있으니 다시 누르기 전에 장부에서 확인해 주세요.";
    const lost = () => new UnansweredError("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    const editable = () =>
      vi.mocked(loadTransactionDetail).mockResolvedValue({ tx: approved, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true });
    beforeEach(() => void vi.mocked(notify).mockReset());

    it("답을 못 받은 새 거래는 이미 저장됐을 수 있다고 알리고, 내 임시저장을 새 탭으로 여는 링크를 준다", async () => {
      vi.mocked(saveDraft).mockRejectedValueOnce(lost());
      const user = userEvent.setup();
      renderPage();
      await fill(user, "1000");
      await user.click(screen.getByRole("button", { name: "임시저장" }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(LOST);
      const link = within(alert).getByRole("link", { name: "내 임시저장 새 탭에서 열기" });
      expect(link).toHaveAttribute("href", "/ledger?status=draft&mine=1");
      expect(link).toHaveAttribute("target", "_blank"); // what was typed stays here
      expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled();
      expect(notify).not.toHaveBeenCalled();
    });

    it("번호를 아는 거래면 그 거래를 여는 링크를 준다: 제출의 답을 못 받았을 때도, 수정의 답을 못 받았을 때도", async () => {
      vi.mocked(submitTransaction).mockRejectedValueOnce(lost());
      const user = userEvent.setup();
      renderPage();
      await fill(user, "1000");
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      await answer("증빙 없이 제출");
      expect(await screen.findByText(LOST)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "거래 #11 새 탭에서 열기" })).toHaveAttribute("href", "/ledger/11");
      cleanup();
      mountConfirm();
      editable();
      vi.mocked(saveDraft).mockRejectedValueOnce(lost());
      renderPage(makeCtx(), "/ledger/7/edit");
      await user.click(await screen.findByRole("button", { name: "임시저장" }));
      expect(await screen.findByRole("link", { name: "거래 #7 새 탭에서 열기" })).toHaveAttribute("href", "/ledger/7");
    });

    it("DB가 거절한 것이면 그 이유만 말하고, 다시 누르면 앞의 말은 사라진다", async () => {
      vi.mocked(saveDraft).mockRejectedValueOnce(new Error("이월금은 총무만 입력할 수 있습니다")).mockReturnValueOnce(new Promise(() => {}));
      const user = userEvent.setup();
      renderPage();
      await fill(user, "1000");
      await user.click(screen.getByRole("button", { name: "임시저장" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe("이월금은 총무만 입력할 수 있습니다");
      await user.click(screen.getByRole("button", { name: "임시저장" }));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    describe("이미 다른 화면으로 떠났어도 알림으로 말하고 갈 곳을 준다", () => {
      /** Presses the button, leaves for the ledger, and then lets the held call fail. */
      const leaveThenFail = async (held: { mockReturnValueOnce(p: Promise<never>): unknown }, error: Error, press: "임시저장" | "저장 후 제출", path = "/ledger/new") => {
        let fail!: (e: Error) => void;
        held.mockReturnValueOnce(new Promise<never>((_, r) => (fail = r)));
        const user = userEvent.setup();
        renderPage(makeCtx(), path);
        if (path.endsWith("/edit")) await screen.findByLabelText("금액");
        else await fill(user, "1000");
        await user.click(screen.getByRole("button", { name: press }));
        if (press === "저장 후 제출") await answer("증빙 없이 제출");
        await waitFor(() => expect(held).toHaveBeenCalled());
        await user.click(screen.getByRole("link", { name: "← 장부" }));
        await act(async () => fail(error));
        expect(notify).toHaveBeenCalledTimes(1);
        const [text, options] = vi.mocked(notify).mock.calls[0];
        act(() => options!.action!.onClick());
        return [text, options!.action!.label];
      };
      beforeEach(() => {
        vi.mocked(saveDraft).mockClear();
        vi.mocked(submitTransaction).mockClear();
      });

      it("저장이 거절됐으면 아무것도 저장되지 않았으므로 작성 화면을 다시 연다", async () => {
        expect(await leaveThenFail(vi.mocked(saveDraft), new Error("마감된 연도입니다"), "임시저장", "/ledger/new?like=7")).toEqual([
          "거래를 저장하지 못했습니다. 마감된 연도입니다", "거래 작성 열기",
        ]);
        expect(await screen.findByLabelText("항목")).toHaveValue("2"); // with the same start as before
      });

      it("임시저장 뒤의 제출이 거절됐으면 어디까지 됐는지 말하고 그 거래를 연다", async () => {
        expect(await leaveThenFail(vi.mocked(submitTransaction), new Error("제출할 수 없습니다"), "저장 후 제출")).toEqual([
          "임시저장은 했지만 제출하지 못했습니다. 제출할 수 없습니다", "거래 #11 열기",
        ]);
        expect(screen.getByText("상세 화면")).toBeInTheDocument();
      });

      it("고치던 거래의 저장이 거절됐으면 그 거래를 연다", async () => {
        editable();
        expect(await leaveThenFail(vi.mocked(saveDraft), new Error("다른 임원이 먼저 처리했습니다"), "임시저장", "/ledger/7/edit")).toEqual([
          "거래를 저장하지 못했습니다. 다른 임원이 먼저 처리했습니다", "거래 #7 열기",
        ]);
      });

      it("답을 못 받았으면 못 했다고 하지 않고, 어느 연도 장부에서 확인할지 말한다", async () => {
        expect(await leaveThenFail(vi.mocked(saveDraft), lost(), "임시저장")).toEqual([`2026년도 거래 저장: ${LOST}`, "내 임시저장 열기"]);
        expect(screen.getByText("장부 화면 ?status=draft&mine=1")).toBeInTheDocument();
        cleanup();
        mountConfirm();
        vi.mocked(notify).mockClear();
        expect(await leaveThenFail(vi.mocked(submitTransaction), lost(), "저장 후 제출")).toEqual([`2026년도 거래 제출: ${LOST}`, "거래 #11 열기"]);
      });

      it("증빙을 올리지 못한 것도 말한다", async () => {
        let fail!: (e: Error) => void;
        vi.mocked(uploadEvidence).mockReturnValueOnce(new Promise((_, r) => (fail = r)));
        const user = userEvent.setup();
        renderPage();
        await screen.findByLabelText("금액");
        await user.upload(screen.getByLabelText(/증빙/), photo());
        await screen.findByDisplayValue("12000");
        await user.selectOptions(screen.getByLabelText("항목"), "2");
        await user.type(screen.getByLabelText("적요"), "회의 간식");
        await user.click(screen.getByRole("button", { name: "임시저장" }));
        await waitFor(() => expect(uploadEvidence).toHaveBeenCalled());
        await user.click(screen.getByRole("link", { name: "← 장부" }));
        await act(async () => fail(new Error("증빙 파일을 올리지 못했습니다. 잠시 후 다시 시도해 주세요.")));
        expect(notify).toHaveBeenCalledExactlyOnceWith(
          "임시저장은 했지만 연결이나 증빙을 저장하지 못했습니다. 증빙 파일을 올리지 못했습니다. 잠시 후 다시 시도해 주세요.",
          { action: { label: "거래 #11 열기", onClick: expect.any(Function) } },
        );
      });
    });
  });

  describe("저장하지 않은 입력이 있을 때의 새로고침·탭 닫기", () => {
    /** Whether the browser would ask before the page goes. */
    const asks = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const refundCat: Category = { id: 8, org_id: 1, kind: "expense", name: "환불", sort_order: 9, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: true };
    const student: Student = { id: 1, org_id: 1, student_no: "2026000001", name: "김가나", status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular" };

    it.each([
      ["새 거래", "/ledger/new"],
      ["수정", "/ledger/7/edit"],
      ["수정본", "/ledger/new?replaces=7"],
      ["하나 더", "/ledger/new?like=7"],
      ["환불 계산기에서 온 환불", "/ledger/new?refund_student=1&r=transferred_out&n=1"],
    ])("%s 화면을 열기만 했으면 묻지 않고, 적으면 묻고, 되돌리면 다시 묻지 않는다", async (_, path) => {
      const user = userEvent.setup();
      vi.mocked(listCategories).mockResolvedValue([...cats, refundCat]);
      vi.mocked(loadFeeData).mockResolvedValue({
        students: [student], fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 200000, created_at: "", updated_at: "" }],
        payments: [{ id: 9, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 200000, basis: "excel", request_id: 1, created_at: "" }],
        entries: [], refunds: [], refundEntries: [], openRefunds: [],
      });
      vi.mocked(listFeePolicies).mockResolvedValue([{
        id: 5, org_id: 1, fiscal_year_id: 2, version: 1, request_id: 3, created_at: "",
        policy: { regular: { rates: [1, 0.7, 0.5] }, transfer: { rates: [1, 0.7] }, early_days: 14, rounding_unit: 1000, personal_items: [] },
      }]);
      vi.mocked(loadTransactionDetail).mockResolvedValue({
        tx: { ...approved, evidence_path: "me/evidence/a.jpg", memo: "3월분" }, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
      });
      renderPage(makeCtx(), path);
      const memo = await screen.findByLabelText("메모");
      if (path.includes("refund_student")) await waitFor(() => expect(screen.getByLabelText("금액")).toHaveValue("140000")); // worked out, not typed
      expect(asks()).toBe(false);
      await user.type(memo, "가");
      expect(asks()).toBe(true);
      await user.type(memo, "{Backspace}");
      expect(asks()).toBe(false);
    });

    it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>]>([
      ["종류", (u) => u.selectOptions(screen.getByLabelText("종류"), "income")],
      ["항목", (u) => u.selectOptions(screen.getByLabelText("항목"), "2")],
      ["행사", async (u) => (await u.click(screen.getByRole("button", { name: "+ 행사 연결" })), u.selectOptions(screen.getByLabelText("행사"), "5"))],
      ["날짜", async () => fireEvent.change(screen.getByLabelText("날짜"), { target: { value: "2026-05-01" } })],
      ["금액", (u) => u.type(screen.getByLabelText("금액"), "1")],
      ["적요", (u) => u.type(screen.getByLabelText("적요"), "가")],
      ["지급처", (u) => u.type(screen.getByLabelText("지급처"), "가")],
      ["증빙", (u) => u.upload(screen.getByLabelText(/증빙/), photo())],
    ])("%s만 바꿔도 묻는다", async (_, change) => {
      vi.mocked(ocrReceipt).mockReturnValue(new Promise(() => {})); // the photo alone, before it is read
      renderPage();
      await screen.findByLabelText("금액");
      await change(userEvent.setup());
      expect(asks()).toBe(true);
    });

    it.each<[string, number, (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>]>([
      ["학생 연결", 4, (u) => u.type(screen.getByLabelText("2026000001 김가나 금액"), "0")],
      ["참가자 연결", 6, (u) => u.type(screen.getByLabelText("2026000001 김가나 금액"), "0")],
      ["환불 학생", 8, (u) => u.click(screen.getByRole("button", { name: "학생 바꾸기" }))],
      ["환불 계산", 8, (u) => u.type(screen.getByLabelText("등록한 학기 수"), "2")],
      ["조정 사유", 8, (u) => u.type(screen.getByLabelText("조정 사유"), "가")],
      ["추가 증빙", 8, (u) => u.click(screen.getByRole("button", { name: "떼기" }))],
      ["변환 중인 추가 증빙", 8, async (u) => (vi.mocked(heicToJpeg).mockReturnValue(new Promise(() => {})), u.upload(screen.getByLabelText("추가 증빙 파일"), new File(["h"], "서류.heic")))],
    ])("저장된 거래를 열어 %s만 바꿔도 묻는다", async (_, category_id, change) => {
      const income = (id: number, over: Partial<Category>): Category => ({ ...refundCat, id, kind: "income", name: `수입 ${id}`, student_refund: false, ...over });
      vi.mocked(listCategories).mockResolvedValue([...cats, income(4, { student_fee: true }), income(6, { event_fee: true }), refundCat]);
      vi.mocked(loadFeeData).mockResolvedValue({ students: [student], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
      vi.mocked(loadTransactionDetail).mockResolvedValue({
        tx: { ...approved, status: "draft", kind: category_id === 8 ? "expense" : "income", category_id, event_id: category_id === 6 ? 5 : null, amount: 3000 },
        actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
      });
      const link = { id: 1, org_id: 1, transaction_id: 7, amount: 3000, created_at: "" };
      vi.mocked(listPaymentLinks).mockResolvedValue(category_id === 4 ? [{ ...link, student_id: 1, source: "ledger", basis: null, request_id: null }] : []);
      vi.mocked(listEventLinks).mockResolvedValue(category_id === 6 ? [{ ...link, participant_id: 10 }] : []);
      vi.mocked(loadEventData).mockResolvedValue({
        fees: [], payments: [], approvedIds: new Set(),
        participants: [{ id: 10, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "student", student_id: 1, name: null, created_at: "" }],
      });
      if (category_id === 8) {
        vi.mocked(listTransactionEvidences).mockResolvedValue([{ id: 1, org_id: 1, transaction_id: 7, label: "통장사본", path: "me/evidence/1.jpg", file_hash: "h1", created_at: "" }]);
        vi.mocked(getRefundLink).mockResolvedValue({
          id: 1, org_id: 1, fiscal_year_id: 2, student_id: 1, transaction_id: 7, policy_id: 5, reason: "withdrawn", consumed_semesters: 1,
          deducted_items: [], applied_rate: 0.7, calculated_amount: 2000, applied_rule_snapshot: { applied_rate: 0.7, reason: "학과 합의" }, created_at: "",
        });
      }
      renderPage(makeCtx(), "/ledger/7/edit");
      await screen.findByLabelText("금액");
      expect(asks()).toBe(false);
      await change(userEvent.setup());
      expect(asks()).toBe(true);
    });

    it("고른 아이폰 사진을 변환하는 동안에도 묻고, 변환이 실패하거나 그 사진을 떼면 묻지 않는다", async () => {
      let fail!: (e: Error) => void;
      vi.mocked(heicToJpeg).mockReturnValueOnce(new Promise((_, reject) => (fail = reject))).mockReturnValueOnce(new Promise(() => {}));
      const user = userEvent.setup();
      renderPage();
      await screen.findByLabelText("금액");
      await user.upload(screen.getByLabelText(/증빙/), new File(["h"], "a.heic"));
      expect(asks()).toBe(true);
      await act(async () => fail(new Error("사진을 변환하지 못했습니다.")));
      expect(asks()).toBe(false);
      await user.upload(screen.getByLabelText(/증빙/), new File(["h"], "b.heic"));
      expect(asks()).toBe(true);
      await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
      expect(asks()).toBe(false);
    });

    it("저장하는 동안에는 묻고, 저장이 끝나 상세로 넘어가면 묻지 않는다", async () => {
      let stored!: (id: number) => void;
      vi.mocked(saveDraft).mockReturnValueOnce(new Promise((r) => (stored = r)));
      const user = userEvent.setup();
      renderPage();
      await fill(user, "1000");
      await user.click(screen.getByRole("button", { name: "임시저장" }));
      expect(asks()).toBe(true);
      await act(async () => stored(11));
      expect(await screen.findByText("상세 화면")).toBeInTheDocument();
      expect(asks()).toBe(false);
    });

    it("바꾼 것이 없어도 저장하는 동안에는 묻는다", async () => {
      vi.mocked(loadTransactionDetail).mockResolvedValue({ tx: approved, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true });
      vi.mocked(saveDraft).mockReturnValueOnce(new Promise(() => {}));
      renderPage(makeCtx(), "/ledger/7/edit");
      await userEvent.click(await screen.findByRole("button", { name: "임시저장" }));
      expect(asks()).toBe(true);
    });

    it("제출만 거절됐으면 내용은 저장됐으므로 묻지 않고, 그 뒤에 고치면 다시 묻는다", async () => {
      vi.mocked(submitTransaction).mockRejectedValueOnce(new Error("제출할 수 없습니다"));
      const user = userEvent.setup();
      renderPage();
      await fill(user, "1000");
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      await answer("증빙 없이 제출");
      await screen.findByRole("alert");
      expect(asks()).toBe(false);
      await user.type(screen.getByLabelText("메모"), "가");
      expect(asks()).toBe(true);
    });

    it("중복 증빙을 거절해 증빙이 붙지 않았으면 계속 묻는다", async () => {
      vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("이미 장부에 같은 증빙이 있습니다"));
      const user = userEvent.setup();
      renderPage();
      await screen.findByLabelText("금액");
      await user.upload(screen.getByLabelText(/증빙/), photo());
      await screen.findByDisplayValue("12000");
      await user.selectOptions(screen.getByLabelText("항목"), "2");
      await user.type(screen.getByLabelText("적요"), "회의 간식");
      await user.click(screen.getByRole("button", { name: "임시저장" }));
      await answer("취소");
      await screen.findByText(/증빙은 붙이지 않았습니다/);
      expect(asks()).toBe(true);
    });
  });

  it("수정본은 원본 증빙을 이어받고, 떼면 붙이지 않는다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, evidence_path: "u1/evidence/o.jpg", evidence_total: 3000 }, actions: [], signoffs: [], history: [],
      revisions: [], names: new Map(), isAuthor: false,
    });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByText("증빙 보기 u1/evidence/o.jpg")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(attachEvidence).toHaveBeenCalledWith(11, { path: "u1/evidence/o.jpg", hash: "", fingerprint: "", total: null });
  });

  it("수정 화면에서 증빙을 떼면 빈 경로로 붙이고, 그대로 두면 다시 붙이지 않는다", async () => {
    const own = { ...approved, status: "draft" as const, evidence_path: "me/evidence/a.jpg" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: own, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    await screen.findByText("증빙 보기 me/evidence/a.jpg");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(attachEvidence).not.toHaveBeenCalled();
  });

  it("증빙 떼기는 저장된 증빙을 빈 경로로 뗀다", async () => {
    const own = { ...approved, status: "draft" as const, evidence_path: "me/evidence/a.jpg" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: own, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    vi.mocked(saveDraft).mockResolvedValue(7); // editing returns the row's own id
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    await user.click(await screen.findByRole("button", { name: "증빙 떼기" }));
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(attachEvidence).toHaveBeenCalledWith(expect.any(Number), null);
  });

  it("'하나 더'는 종류·항목·행사만 채운다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, event_id: 5, evidence_path: "u1/evidence/o.jpg" }, actions: [], signoffs: [], history: [],
      revisions: [], names: new Map(), isAuthor: false,
    });
    renderPage(makeCtx(), "/ledger/new?like=7");
    expect(await screen.findByLabelText("항목")).toHaveValue("2");
    expect(screen.getByLabelText("행사")).toHaveValue("5");
    expect(screen.getByLabelText("금액")).toHaveValue("");
    expect(screen.getByLabelText("적요")).toHaveValue("");
    expect(screen.getByRole("heading")).toHaveTextContent("거래 작성");
    expect(screen.queryByText(/증빙 보기/)).toBeNull();
  });

  it("'하나 더'는 숨긴 항목·행사를 채우지 않는다", async () => {
    vi.mocked(listCategories).mockResolvedValue([{ ...cats[0], hidden: true }]);
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: { ...approved, event_id: 6 }, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false,
    });
    renderPage(makeCtx(), "/ledger/new?like=7");
    expect(await screen.findByLabelText("항목")).toHaveValue("");
    expect(screen.queryByLabelText("행사")).toBeNull(); // folded behind '+ 행사 연결' with nothing picked
    expect(screen.getByRole("button", { name: "+ 행사 연결" })).toBeInTheDocument();
  });

  it("답을 못 받은 첨부 뒤에 증빙을 떼고 다시 저장하면 떼기를 보낸다", async () => {
    vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.upload(screen.getByLabelText(/증빙/), photo());
    await screen.findByDisplayValue("12000");
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "증빙 떼기" }));
    await user.type(screen.getByLabelText("금액"), "5000"); // the receipt's own amount went with it
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(attachEvidence).toHaveBeenLastCalledWith(11, null);
  });

  it("증빙 카드는 종류 바로 아래에 있고 자동 채우기 안내를 보여준다", async () => {
    renderPage();
    const input = await screen.findByLabelText(/증빙/);
    expect(screen.getByText("영수증·증빙 파일 선택")).toBeInTheDocument();
    expect(screen.getByText(/금액·날짜·지급처가 자동으로 채워집니다/)).toBeInTheDocument();
    const kind = screen.getByLabelText("종류");
    const category = screen.getByLabelText("항목");
    expect(kind.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(input.compareDocumentPosition(category) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("학생 연결 (학생회비 수입)", () => {
  const feeCat: Category = { id: 4, org_id: 1, kind: "income", name: "학생회비", sort_order: 1, hidden: false, created_at: "", student_fee: true, event_fee: false, student_refund: false };
  const otherIncome: Category = { id: 5, org_id: 1, kind: "income", name: "후원·기타", sort_order: 2, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false };
  const stu = (id: number, student_no: string, name: string): Student => ({
    id, org_id: 1, student_no, name, status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular",
  });
  const feeData: FeeData = {
    students: [stu(1, "2026000001", "김가나"), stu(2, "2026000002", "이다라")],
    fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 300000, created_at: "", updated_at: "" }],
    // 이다라 already paid 100,000 before the app
    payments: [{ id: 9, org_id: 1, student_id: 2, source: "legacy", transaction_id: null, amount: 100000, basis: "excel", request_id: 1, created_at: "" }],
    entries: [], refunds: [], refundEntries: [], openRefunds: [],
  };
  beforeEach(() => {
    vi.mocked(listCategories).mockResolvedValue([...cats, feeCat, otherIncome]);
    vi.mocked(loadFeeData).mockResolvedValue(feeData);
    vi.mocked(setPaymentLinks).mockReset().mockResolvedValue();
  });

  async function feeRow(user: ReturnType<typeof userEvent.setup>, amount: string) {
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "4");
    await user.type(screen.getByLabelText("금액"), amount);
  }
  const dialog = () => screen.getByRole("dialog", { name: "학생회비 제출 확인" });

  it("추가한 학생의 금액은 빈 칸에 참고 금액만 보이고, 초과·부족은 행과 확인 창에 학생별로 남는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "500000");
    await user.type(screen.getByLabelText("학번·이름 검색"), "이다");
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect(screen.getByLabelText("2026000002 이다라 금액")).toHaveValue(""); // never the owed amount
    expect(screen.getByText("2026년도 · 남은 금액 200,000원")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
    await user.type(screen.getByLabelText("학번·이름 검색"), "2026000001");
    await user.click(screen.getByRole("button", { name: "추가" }));
    // +50,000 and -50,000: the total matches the deposit, each student still shows
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "350000");
    await user.type(screen.getByLabelText("2026000002 이다라 금액"), "150000");
    expect(screen.getByText("2026년도 기준 300,000원 · 50,000원 초과(돌려줄 금액)")).toBeInTheDocument();
    expect(screen.getByText("2026년도 기준 300,000원 · 50,000원 부족(부분 납부)")).toBeInTheDocument();
    expect(screen.getByText(/연결 2명 · 500,000원 · 미연결 0원/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    const list = within(dialog()).getByRole("list", { name: "연결된 학생" });
    expect(list).toHaveTextContent("이다라 (2026000002)150,000원50,000원 부족");
    expect(list).toHaveTextContent("김가나 (2026000001)350,000원50,000원 초과");
    expect(within(dialog()).getByText("기준과 다른 금액이 2명 있습니다.")).toBeInTheDocument();
    await user.click(within(dialog()).getByRole("button", { name: "제출" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ amount: 500000 }));
    expect(setPaymentLinks).toHaveBeenCalledWith(11, [{ student_id: 2, amount: 150000 }, { student_id: 1, amount: 350000 }]);
    const order = [saveDraft, setPaymentLinks, submitTransaction].map((f) => vi.mocked(f).mock.invocationCallOrder.at(-1)!);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("완납한 학생은 기준 금액을, 기준이 없으면 '회비 기준 없음'을 참고로 보이고, 확인 창은 기준 없음을 표시한다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({
      ...feeData,
      students: [...feeData.students, { ...stu(3, "2025000003", "박마바"), cohort: 2025 }],
      payments: [{ ...feeData.payments[0], student_id: 1, amount: 300000 }],
    });
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "100000");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect(screen.getByText("2026년도 · 기준 300,000원")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "빼기" }));
    await user.type(screen.getByLabelText("학번·이름 검색"), "박마");
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect(screen.getByText("2025년도 · 회비 기준 없음")).toBeInTheDocument();
    await user.type(screen.getByLabelText("2025000003 박마바 금액"), "100000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(within(dialog()).getByRole("list", { name: "연결된 학생" })).toHaveTextContent("기준 없음");
    expect(within(dialog()).getByText("기준과 다른 금액이 1명 있습니다.")).toBeInTheDocument();
  });

  it("학생 연결 금액이 학번 기준 회비와 다르면 부족·초과를 즉시 검증해 보여준다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "500000");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    const amt = screen.getByLabelText("2026000001 김가나 금액");
    await user.clear(amt);
    await user.type(amt, "250000");
    expect(screen.getByText("2026년도 기준 300,000원 · 50,000원 부족(부분 납부)")).toBeInTheDocument();
    await user.clear(amt);
    await user.type(amt, "350000");
    expect(screen.getByText("2026년도 기준 300,000원 · 50,000원 초과(돌려줄 금액)")).toBeInTheDocument();
  });

  it("중복 증빙을 거절해 제출이 멈춰도 학생 연결은 이미 저장되어 있다", async () => {
    vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("이미 장부에 같은 증빙이 있습니다"));
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "300000");
    await user.click(screen.getByRole("button", { name: "+ 거래 내역·증빙 첨부 (선택)" }));
    await user.upload(screen.getByLabelText("거래 내역·증빙"), photo());
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "300000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await user.click(within(dialog()).getByRole("button", { name: "제출" }));
    await screen.findByRole("alertdialog"); // over 제출 확인
    await user.keyboard("{Escape}");
    expect(await screen.findByText(/증빙은 붙이지 않았습니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toHaveFocus();
    expect(setPaymentLinks).toHaveBeenCalledWith(11, [{ student_id: 1, amount: 300000 }]);
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it("연결 합이 거래 금액보다 크면 경고하고 저장할 수 없다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "100000");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "300000");
    expect(screen.getByRole("alert")).toHaveTextContent("거래 금액보다 큽니다");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
  });

  it("학생회비가 아닌 수입에는 연결 칸이 없고 setPaymentLinks도 부르지 않는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "5");
    expect(screen.queryByLabelText("학번·이름 검색")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("금액"), "1000");
    await user.type(screen.getByLabelText("적요"), "후원");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(setPaymentLinks).not.toHaveBeenCalled();
  });

  it("수정본은 원본의 연결을 불러오고, 연결을 못 불러오면 폼을 열지 않는다", async () => {
    const original = { ...approved, kind: "income" as const, category_id: 4, amount: 300000 };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: original, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    const link: StudentPayment = { id: 3, org_id: 1, student_id: 1, source: "ledger", transaction_id: 7, amount: 300000, basis: null, request_id: null, created_at: "" };
    vi.mocked(listPaymentLinks).mockResolvedValue([link]);
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByLabelText("2026000001 김가나 금액")).toHaveValue("300000");
    expect(listPaymentLinks).toHaveBeenCalledWith(7);
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(setPaymentLinks).toHaveBeenCalledWith(11, [{ student_id: 1, amount: 300000 }]);
  });

  it("연결 목록을 못 불러오면 빈 목록으로 덮어쓰지 않도록 폼을 열지 않는다", async () => {
    vi.mocked(listPaymentLinks).mockRejectedValue(new Error("x"));
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByRole("alert")).toHaveTextContent("거래 정보를 불러오지 못했습니다");
  });

  it("학생회비 수입은 영수증 카드·행사·입금자·적요 칸을 숨기고, 이름 없는 적요와 빈 입금자·행사로 저장한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "5"); // typed under another income first: must not leak
    await user.type(screen.getByLabelText("입금자·기관명"), "김가나 부모님");
    await user.click(screen.getByRole("button", { name: "+ 행사 연결" }));
    await user.selectOptions(screen.getByLabelText("행사"), "5");
    await user.selectOptions(screen.getByLabelText("항목"), "4");
    for (const gone of ["적요", "입금자·기관명", "행사"]) expect(screen.queryByLabelText(gone)).not.toBeInTheDocument();
    expect(screen.queryByText("영수증·증빙 파일 선택")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ 행사 연결" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("금액"), "300000");
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeEnabled();
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "300000");
    await user.click(screen.getByRole("button", { name: "임시저장" })); // no dialog for a draft
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ category_id: 4, summary: "학생회비 납부 (1명)", counterparty: "", event_id: null }),
    );
  });

  it("학생을 연결하지 않은 학생회비는 '학생회비 납부'로 저장한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "300000");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ summary: "학생회비 납부" }));
  });

  it("학생회비 증빙 첨부는 OCR 없이 올려 붙인다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "300000");
    await user.click(screen.getByRole("button", { name: "+ 거래 내역·증빙 첨부 (선택)" }));
    await user.upload(screen.getByLabelText("거래 내역·증빙"), photo());
    expect(screen.getByText("새 증빙: r.jpg")).toBeInTheDocument();
    expect(screen.queryByText(/합계를 읽지 못했습니다/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(ocrReceipt).not.toHaveBeenCalled();
    expect(uploadEvidence).toHaveBeenCalled();
    expect(attachEvidence).toHaveBeenCalledWith(11, { path: "me/evidence/f.jpg", hash: "hash1", fingerprint: "", total: null });
  });

  it("저장 후 제출은 확인 창을 띄우고, 취소하면 아무것도 저장하지 않는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await feeRow(user, "500000");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "300000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(dialog().parentElement).toHaveClass("overflow-hidden", "overscroll-contain", "print:hidden"); // the page behind neither scrolls nor prints it
    expect(within(dialog()).getByText("2026-06-15 · 500,000원")).toBeInTheDocument();
    const list = within(dialog()).getByRole("list", { name: "연결된 학생" });
    expect(list).toHaveClass("max-h-60", "overflow-y-auto");
    expect(list).toHaveTextContent("김가나 (2026000001)300,000원");
    expect(within(dialog()).getByText("미연결 200,000원")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장 후 제출", hidden: true }).closest("form")).toHaveAttribute("inert");
    await user.click(within(dialog()).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(saveDraft).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  describe("제출 확인 창의 키보드와 배경", () => {
    /** The dialog, open over a page that also has a menu (only the form is inert). */
    async function open(user: ReturnType<typeof userEvent.setup>, evidence = false) {
      renderPage();
      render(<button type="button">메뉴</button>);
      await feeRow(user, "300000");
      if (evidence) {
        await user.click(screen.getByRole("button", { name: "+ 거래 내역·증빙 첨부 (선택)" }));
        await user.upload(screen.getByLabelText("거래 내역·증빙"), photo());
      }
      await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
      await user.click(screen.getByRole("button", { name: "추가" }));
      await user.type(screen.getByLabelText("2026000001 김가나 금액"), "300000");
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      const button = (name: string) => within(dialog()).getByRole("button", { name });
      return { menu: screen.getByRole("button", { name: "메뉴" }), cancel: button("취소"), submit: button("제출"), backdrop: dialog().parentElement! };
    }
    const opener = () => screen.getByRole("button", { name: "저장 후 제출" });
    const later = () => {
      const now = performance.now();
      return vi.spyOn(performance, "now").mockReturnValue(now + 1000);
    };

    it("Tab은 창 안의 버튼만 돌고, 뒤쪽에 떨어진 초점은 돌아온다", async () => {
      const user = userEvent.setup();
      const { menu, cancel, submit } = await open(user);
      expect(cancel).toHaveFocus();
      await user.tab();
      expect(submit).toHaveFocus();
      await user.tab();
      expect(cancel).toHaveFocus();
      await user.tab({ shift: true });
      expect(submit).toHaveFocus();
      act(() => menu.focus()); // back from the address bar, say
      expect(cancel).toHaveFocus();
      act(() => cancel.blur()); // from nowhere
      await user.tab({ shift: true });
      expect(submit).toHaveFocus();
    });

    it("칸보다 긴 명단에는 Tab으로 들어가 스크롤할 수 있다. 창이 뜬 뒤에 길어져도 그렇다", async () => {
      const user = userEvent.setup();
      const { cancel, submit } = await open(user);
      const list = within(dialog()).getByRole("list", { name: "연결된 학생" });
      await user.tab({ shift: true });
      expect(submit).toHaveFocus(); // all of the list is in view
      const tall = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(500); // a narrower window breaks the names
      onTestFinished(() => tall.mockRestore());
      await user.tab();
      expect(list).toHaveFocus();
      await user.tab({ shift: true });
      expect(submit).toHaveFocus();
      await user.tab();
      await user.tab();
      expect(cancel).toHaveFocus();
    });

    it("배경을 누르면 취소된다. 창 안을 누르거나 창을 연 더블 클릭의 두 번째 클릭은 아니다", async () => {
      const user = userEvent.setup();
      const clock = vi.spyOn(performance, "now").mockReturnValue(0); // a slow machine cannot use up the half second
      onTestFinished(() => clock.mockRestore());
      const { cancel, backdrop } = await open(user);
      await user.click(backdrop); // the second click of a double click
      expect(dialog()).toBeInTheDocument();
      later();
      await user.click(within(dialog()).getByRole("heading"));
      expect(dialog()).toBeInTheDocument();
      expect(cancel).toHaveFocus();
      await user.click(backdrop);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(opener()).toHaveFocus();
      expect(saveDraft).not.toHaveBeenCalled();
    });

    it("저장하는 동안에는 Tab이 메뉴로 나가지 않고 Esc·배경이 닫지 않으며, 중복 증빙 질문의 Esc는 그 질문만 닫는다", async () => {
      let refuse!: (e: Error) => void;
      vi.mocked(attachEvidence).mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
      const user = userEvent.setup();
      const { menu, submit, backdrop } = await open(user, true);
      await user.click(submit);
      await waitFor(() => expect(attachEvidence).toHaveBeenCalled());
      await user.tab();
      // The buttons are off: the focus is still on one, or on nothing once the browser has let go of it
      expect(document.activeElement === document.body || dialog().contains(document.activeElement)).toBe(true);
      const clock = later();
      await user.click(backdrop);
      clock.mockRestore();
      await user.keyboard("{Escape}");
      expect(dialog()).toBeInTheDocument();

      await act(async () => refuse(new Error("이미 장부에 같은 증빙이 있습니다")));
      const question = screen.getByRole("alertdialog");
      act(() => menu.focus());
      expect(question).toContainElement(document.activeElement as HTMLElement);
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(question).not.toBeInTheDocument();
      expect(dialog()).toBeInTheDocument(); // it goes when the save has stopped, not by this key
      await waitFor(() => expect(opener()).toHaveFocus());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(submitTransaction).not.toHaveBeenCalled();
    });

    it("다른 질문이 위에 뜨면 초점을 빼앗지 않고, 그 질문의 Esc에 함께 닫히지 않는다", async () => {
      const user = userEvent.setup();
      const { menu, cancel } = await open(user);
      let answered: Promise<boolean>;
      act(() => {
        answered = confirmDialog({ title: "질문", message: "내용" });
      });
      const question = screen.getByRole("alertdialog");
      expect(question).toContainElement(document.activeElement as HTMLElement); // not taken back the moment it is given
      act(() => menu.focus());
      expect(question).toContainElement(document.activeElement as HTMLElement);
      await user.keyboard("{Escape}");
      expect(await answered!).toBe(false);
      expect(dialog()).toBeInTheDocument();
      expect(cancel).toHaveFocus();
    });
  });

  it("수정본의 학생 연결은 원본의 승인된 연결을 이미 낸 금액으로 세지 않는다", async () => {
    const original = { ...approved, kind: "income" as const, category_id: 4, amount: 300000 };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: original, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    const link: StudentPayment = { id: 3, org_id: 1, student_id: 1, source: "ledger", transaction_id: 7, amount: 300000, basis: null, request_id: null, created_at: "" };
    vi.mocked(listPaymentLinks).mockResolvedValue([link]);
    vi.mocked(loadFeeData).mockResolvedValue({ ...feeData, payments: [...feeData.payments, link], entries: [original] });
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByText("2026년도 기준 300,000원 · 기준 일치(완납)")).toBeInTheDocument();
  });

  it("명단을 읽을 수 없으면 명단·연결을 부르지 않는다", async () => {
    renderPage(makeCtx({ canReadRoster: false }), "/ledger/new?replaces=7");
    await screen.findByLabelText("금액");
    expect(loadFeeData).not.toHaveBeenCalled();
    expect(listPaymentLinks).not.toHaveBeenCalled();
  });
});

describe("참가자 연결 (행사 참가비 수입)", () => {
  const evCat: Category = { id: 6, org_id: 1, kind: "income", name: "행사 참가비", sort_order: 3, hidden: false, created_at: "", student_fee: false, event_fee: true, student_refund: false };
  const stu = (id: number, student_no: string, name: string, cohort = 2026): Student => ({
    id, org_id: 1, student_no, name, status: "enrolled", cohort, created_at: "", updated_at: "", entry_type: "regular",
  });
  // 김가나 paid the 학생회비 in full, 이다라 did not, 박마바's cohort has no fee set
  const feeData: FeeData = {
    students: [stu(1, "2026000001", "김가나"), stu(2, "2026000002", "이다라"), stu(3, "2025000003", "박마바", 2025)],
    fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 300000, created_at: "", updated_at: "" }],
    payments: [{ id: 9, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" }],
    entries: [], refunds: [], refundEntries: [], openRefunds: [],
  };
  const efee = (participant_kind: EventFee["participant_kind"], amount: number): EventFee => ({
    id: amount + 1, org_id: 1, fiscal_year_id: 2, event_id: 5, participant_kind, amount, created_at: "", updated_at: "",
  });
  const part = (id: number, over: Partial<EventParticipant>): EventParticipant => ({
    id, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "student", student_id: null, name: null, created_at: "", ...over,
  });
  const eventData = {
    fees: [efee("student_paid", 10000), efee("student_unpaid", 15000), efee("faculty", 0), efee("external", 20000)],
    participants: [
      part(10, { student_id: 1 }),
      part(11, { student_id: 2 }),
      part(12, { kind: "faculty", name: "김교수" }),
      part(13, { student_id: 3 }),
      part(20, { event_id: 6, student_id: 2 }),
    ],
    payments: [] as EventPayment[],
    approvedIds: new Set<number>(),
  };
  const original = { ...approved, kind: "income" as const, category_id: 6, event_id: 5, amount: 25000 };
  const detailOf = (tx: Transaction) => ({ tx, actions: ["edit" as const], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true });
  const dialog = () => screen.getByRole("dialog", { name: "행사 참가비 제출 확인" });
  const eventLink = (id: number, participant_id: number, transaction_id: number, amount: number): EventPayment => ({
    id, org_id: 1, participant_id, transaction_id, amount, created_at: "",
  });

  beforeEach(() => {
    vi.mocked(listCategories).mockResolvedValue([...cats, evCat]);
    vi.mocked(listEvents).mockResolvedValue([ev(5, "MT"), ev(6, "총회")]);
    vi.mocked(loadFeeData).mockResolvedValue(feeData);
    vi.mocked(loadEventData).mockResolvedValue(eventData);
    vi.mocked(setEventPayments).mockReset().mockResolvedValue();
    vi.mocked(setPaymentLinks).mockReset().mockResolvedValue();
  });

  async function eventRow(user: ReturnType<typeof userEvent.setup>, amount: string, eventId = "5") {
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "6");
    await user.selectOptions(screen.getByLabelText("행사"), eventId);
    await user.type(screen.getByLabelText("금액"), amount);
  }
  async function add(user: ReturnType<typeof userEvent.setup>, query: string) {
    await user.type(screen.getByLabelText("참가자 검색 (학번·이름)"), query);
    await user.click(screen.getByRole("button", { name: "추가" }));
  }

  it("행사를 고르기 전에는 연결 칸이 없고, 추가한 참가자의 금액은 빈 칸에 적용 기준만 참고로 보인다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "6");
    expect(screen.queryByLabelText("참가자 검색 (학번·이름)")).toBeNull();
    await user.selectOptions(screen.getByLabelText("행사"), "5");
    await user.type(screen.getByLabelText("금액"), "25000");
    await add(user, "김가");
    const row = screen.getByLabelText("2026000001 김가나 금액");
    expect(row).toHaveValue("");
    expect(screen.getByText("학생(학생회비 납부) · 남은 금액 10,000원")).toBeInTheDocument();
    await add(user, "이다");
    expect(screen.getByText("학생(학생회비 미납) · 남은 금액 15,000원")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled(); // blank amounts
  });

  it("1인 N명분 합산 송금: 확인 창에 기준과 다른 금액이 배지로 남고(차액은 '돌려줄 금액'이 아님), 저장 순서는 saveDraft → setEventPayments → 증빙 → 제출", async () => {
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "25000");
    await user.click(screen.getByRole("button", { name: "+ 거래 내역·증빙 첨부 (선택)" }));
    await user.upload(screen.getByLabelText("거래 내역·증빙"), photo());
    await add(user, "김가");
    await add(user, "이다");
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "10000");
    await user.type(screen.getByLabelText("2026000002 이다라 금액"), "13000");
    expect(screen.getByText("학생(학생회비 납부) · 기준 10,000원 · 기준 일치")).toBeInTheDocument();
    expect(screen.getByText(/기준 15,000원 · 2,000원 부족\(부분 납부\)/)).toBeInTheDocument();
    expect(screen.getByText(/연결 2명 · 23,000원 · 미연결 2,000원/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    const list = within(dialog()).getByRole("list", { name: "연결된 참가자" });
    expect(list).toHaveTextContent("2026000002 이다라13,000원2,000원 부족");
    expect(list).not.toHaveTextContent("2026000001 김가나10,000원기준");
    expect(within(dialog()).getByText("기준과 다른 금액이 1명 있습니다.")).toBeInTheDocument();
    await user.click(within(dialog()).getByRole("button", { name: "제출" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ category_id: 6, event_id: 5, amount: 25000, summary: "행사 참가비 (2명)", counterparty: "" }));
    expect(setEventPayments).toHaveBeenCalledWith(11, [{ participant_id: 10, amount: 10000 }, { participant_id: 11, amount: 13000 }]);
    expect(setPaymentLinks).not.toHaveBeenCalled();
    const order = [saveDraft, setEventPayments, attachEvidence, submitTransaction].map((f) => vi.mocked(f).mock.invocationCallOrder.at(-1)!);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("기준보다 많이 낸 금액은 '차액'으로만 알리고 회비 기준이 없는 학생은 배지를 보인다", async () => {
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "25000");
    await add(user, "박마");
    expect(screen.getByText("회비 기준 없음")).toBeInTheDocument();
    await user.type(screen.getByLabelText("2025000003 박마바 금액"), "20000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    expect(within(dialog()).getByRole("list", { name: "연결된 참가자" })).toHaveTextContent("2025000003 박마바20,000원차액 5,000원");
    expect(dialog()).not.toHaveTextContent("초과");
    expect(dialog()).not.toHaveTextContent("돌려");
  });

  it("교수·외부 참가자는 이름으로 찾아 연결하고, 면제(0원) 기준에 낸 금액은 차액으로 보인다", async () => {
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "5000");
    await add(user, "김교");
    expect(screen.getByText("교수 · 기준 0원")).toBeInTheDocument(); // waived: nothing left to pay
    await user.type(screen.getByLabelText("김교수 금액"), "5000");
    expect(screen.getByText("교수 · 기준 0원 · 차액 5,000원 발생")).toBeInTheDocument();
  });

  it("연결 합이 거래 금액보다 크면 경고하고 저장할 수 없다", async () => {
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "10000");
    await add(user, "김가");
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "10001");
    expect(screen.getByRole("alert")).toHaveTextContent("거래 금액보다 큽니다");
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeDisabled();
  });

  it("행사를 바꾸면 연결을 비운다(참가자는 한 행사 소속)", async () => {
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "10000");
    await add(user, "김가");
    expect(screen.getByLabelText("2026000001 김가나 금액")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("행사"), "6");
    expect(screen.queryByLabelText("2026000001 김가나 금액")).toBeNull();
    expect(screen.getByText(/연결 0명/)).toBeInTheDocument(); // not a leftover "참가자 #10" row of the other event
    expect(screen.queryByRole("button", { name: "빼기" })).toBeNull();
    await user.type(screen.getByLabelText("참가자 검색 (학번·이름)"), "김가");
    expect(screen.queryByRole("button", { name: "추가" })).toBeNull(); // 김가나 is not in the other event
  });

  it("중복 증빙을 거절해 제출이 멈춰도 참가자 연결은 이미 저장되어 있다", async () => {
    vi.mocked(attachEvidence).mockRejectedValueOnce(new Error("이미 장부에 같은 증빙이 있습니다"));
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "10000");
    await user.click(screen.getByRole("button", { name: "+ 거래 내역·증빙 첨부 (선택)" }));
    await user.upload(screen.getByLabelText("거래 내역·증빙"), photo());
    await add(user, "김가");
    await user.type(screen.getByLabelText("2026000001 김가나 금액"), "10000");
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await user.click(within(dialog()).getByRole("button", { name: "제출" }));
    await answer("취소");
    expect(await screen.findByText(/증빙은 붙이지 않았습니다/)).toBeInTheDocument();
    expect(setEventPayments).toHaveBeenCalledWith(11, [{ participant_id: 10, amount: 10000 }]);
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it("수정 화면은 기존 연결을 채우고, 연결을 못 불러오면 폼을 열지 않아 빈 목록으로 덮어쓰지 않는다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detailOf(original));
    vi.mocked(listEventLinks).mockResolvedValue([eventLink(1, 10, 7, 10000)]);
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByLabelText("2026000001 김가나 금액")).toHaveValue("10000");
    expect(listEventLinks).toHaveBeenCalledWith(7);
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(setEventPayments).toHaveBeenCalledWith(11, [{ participant_id: 10, amount: 10000 }]);
    cleanup();
    vi.mocked(setEventPayments).mockClear();
    vi.mocked(listEventLinks).mockRejectedValue(new Error("x"));
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByRole("alert")).toHaveTextContent("거래 정보를 불러오지 못했습니다");
    expect(screen.queryByRole("button", { name: "임시저장" })).toBeNull();
    expect(setEventPayments).not.toHaveBeenCalled();
  });

  it("수정본은 원본의 연결을 금액까지 그대로 다시 걸고, 대체되는 원본의 납부는 이미 낸 금액으로 세지 않는다", async () => {
    const tx7 = { ...original, status: "approved" as const, amount: 10000 };
    vi.mocked(loadTransactionDetail).mockResolvedValue(detailOf(tx7));
    vi.mocked(listEventLinks).mockResolvedValue([eventLink(1, 10, 7, 10000)]);
    // the original's approved link already counts as paid; the correction replaces it
    vi.mocked(loadEventData).mockResolvedValue({ ...eventData, payments: [eventLink(1, 10, 7, 10000)], approvedIds: new Set([7]) });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    expect(await screen.findByLabelText("2026000001 김가나 금액")).toHaveValue("10000");
    expect(screen.getByText("학생(학생회비 납부) · 기준 10,000원 · 기준 일치")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ replaces_id: 7, event_id: 5 }));
    expect(setEventPayments).toHaveBeenCalledWith(11, [{ participant_id: 10, amount: 10000 }]);
  });

  it("'하나 더'는 연결을 복사하지 않는다(종류·항목·행사만)", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detailOf({ ...original, status: "approved" }));
    renderPage(makeCtx(), "/ledger/new?like=7");
    await screen.findByLabelText("참가자 검색 (학번·이름)");
    expect(listEventLinks).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("2026000001 김가나 금액")).toBeNull();
  });

  it("명단을 읽을 수 없으면 참가자·연결을 조회하지 않고 연결 칸 없이 행사만 골라 저장한다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx({ canReadRoster: false }));
    await eventRow(user, "10000");
    expect(loadEventData).not.toHaveBeenCalled();
    expect(listEventLinks).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("참가자 검색 (학번·이름)")).toBeNull();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ category_id: 6, event_id: 5, summary: "행사 참가비" }));
    expect(setEventPayments).not.toHaveBeenCalled(); // links stay as they are for whoever cannot read them
  });

  it("행사 참가비 수입은 행사를 골라야 저장할 수 있다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "6");
    await user.type(screen.getByLabelText("금액"), "10000");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
  });

  it("다른 항목으로 바꿔도 고른 행사는 계속 보이고, 그 상태에서 행사를 바꾸면 연결도 비운다", async () => {
    vi.mocked(listCategories).mockResolvedValue([...cats, evCat, { ...evCat, id: 7, name: "후원·기타", event_fee: false }]);
    const user = userEvent.setup();
    renderPage();
    await eventRow(user, "10000");
    await add(user, "김가");
    await user.selectOptions(screen.getByLabelText("항목"), "7");
    expect(screen.getByLabelText("행사")).toHaveValue("5"); // the event the row will be saved with stays visible
    await user.selectOptions(screen.getByLabelText("행사"), "6");
    await user.selectOptions(screen.getByLabelText("항목"), "6");
    expect(screen.getByText(/연결 0명/)).toBeInTheDocument(); // not event 5's participants under event 6
  });
});

describe("학생 환불 (5-2)", () => {
  const refundCat: Category = { id: 8, org_id: 1, kind: "expense", name: "환불", sort_order: 9, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: true };
  const stu: Student = { id: 1, org_id: 1, student_no: "2026000001", name: "김가나", status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular" };
  const feeData: FeeData = {
    students: [stu],
    fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 200000, created_at: "", updated_at: "" }],
    payments: [{ id: 9, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 200000, basis: "excel", request_id: 1, created_at: "" }],
    entries: [], refunds: [], refundEntries: [], openRefunds: [],
  };
  const policy = {
    id: 5, org_id: 1, fiscal_year_id: 2, version: 1, request_id: 3, created_at: "",
    policy: {
      regular: { rates: [1, 0.7, 0.5, 0.35, 0.2, 0.1, 0] }, transfer: { rates: [1, 0.7, 0.4, 0.15, 0] },
      early_days: 14, rounding_unit: 1000, personal_items: [{ name: "과잠", unit_cost: 50000 }],
    },
  };
  beforeEach(() => {
    vi.mocked(listCategories).mockResolvedValue([...cats, refundCat]);
    vi.mocked(loadFeeData).mockResolvedValue(feeData);
    vi.mocked(listFeePolicies).mockResolvedValue([policy]);
  });

  async function openRefund(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "expense");
    await user.selectOptions(screen.getByLabelText("항목"), "8");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김가");
    await user.click(screen.getByRole("button", { name: "선택" }));
  }
  const semesters = async (user: ReturnType<typeof userEvent.setup>, n: string) => {
    await user.clear(screen.getByLabelText("등록한 학기 수"));
    await user.type(screen.getByLabelText("등록한 학기 수"), n);
  };

  it("계산 금액이 금액 칸에 들어가고, 저장은 saveDraft → setRefundLink → 추가 증빙 순서이며 요약·상대방은 개인정보 없이 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    await semesters(user, "1"); // 200,000 × 70% = 140,000 (an integer sum, not 139,000 from floats)
    expect(screen.getByLabelText("금액")).toHaveValue("140000");
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeDisabled(); // no document yet: the DB refuses it too
    await user.upload(screen.getByLabelText("추가 증빙 파일"), photo());
    expect(screen.getByLabelText("증빙 이름")).toHaveValue("학적변동확인서");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ kind: "expense", amount: 140000, summary: "학생회비 환불", counterparty: "", event_id: null }));
    const link = vi.mocked(setRefundLink).mock.calls[0][1]!;
    expect(link).toMatchObject({ student_id: 1, policy_id: 5, reason: "withdrawn", consumed_semesters: 1, applied_rate: 0.7, calculated_amount: 140000 });
    expect("reason" in link.applied_rule_snapshot).toBe(false); // nothing was adjusted
    expect(addTransactionEvidence).toHaveBeenCalledWith(11, "me/evidence/f.jpg", "hash1", "학적변동확인서");
    expect(ocrReceipt).not.toHaveBeenCalled();
    const order = [saveDraft, setRefundLink, addTransactionEvidence].map((f) => vi.mocked(f).mock.invocationCallOrder.at(-1)!);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("추가 증빙의 아이폰 사진을 바꾸는 동안에는 저장할 수 없고, 끝나면 목록에 들어간 채 저장된다", async () => {
    let finish!: (f: File) => void;
    vi.mocked(heicToJpeg).mockReturnValue(new Promise<File>((r) => (finish = r)));
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    await semesters(user, "1");
    await user.upload(screen.getByLabelText("추가 증빙 파일"), new File(["h"], "서류.heic"));
    expect(await screen.findByText("사진을 변환하는 중…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled(); // saving now would leave the file out
    finish(new File(["j"], "서류.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(vi.mocked(uploadEvidence).mock.calls[0][0].name).toBe("서류.jpg");
  });

  it("환불로 저장해 추가 증빙을 붙인 뒤(제출 실패) 항목을 바꿔 다시 저장하면 붙인 증빙을 떼어 낸다", async () => {
    const user = userEvent.setup();
    vi.mocked(submitTransaction).mockRejectedValueOnce(new Error("제출할 수 없습니다"));
    renderPage();
    await openRefund(user);
    await semesters(user, "1");
    await user.upload(screen.getByLabelText("추가 증빙 파일"), photo());
    await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
    await user.click(within(await screen.findByRole("dialog", { name: "학생 환불 제출 확인" })).getByRole("button", { name: "제출" }));
    await waitFor(() => expect(submitTransaction).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled()); // the failed submit ended the save
    expect(addTransactionEvidence).toHaveBeenCalledTimes(1);
    // the server now holds the document; the officer turns the row into an ordinary expense and saves again
    vi.mocked(listTransactionEvidences).mockResolvedValue([
      { id: 5, org_id: 1, transaction_id: 11, label: "학적변동확인서", path: "me/evidence/f.jpg", file_hash: "hash1", created_at: "" },
    ]);
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    await user.type(screen.getByLabelText("적요"), "회의 간식");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    expect(await screen.findByText("상세 화면")).toBeInTheDocument();
    expect(removeTransactionEvidence).toHaveBeenCalledWith(5);
  });

  it("계산과 다른 금액은 조정 사유가 있어야 저장되고, 사유는 스냅샷 reason 하나로만 간다", async () => {
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    await semesters(user, "1");
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "150000");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
    await user.type(screen.getByLabelText("조정 사유"), "  학과 합의  ");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(vi.mocked(setRefundLink).mock.calls[0][1]).toMatchObject({ calculated_amount: 140000, applied_rule_snapshot: expect.objectContaining({ reason: "학과 합의" }) });
    // "계산 금액 넣기" takes the calculation back
  });

  it("세칙이 없으면 환불율 계산을 하지 않고, 오입금은 세칙 없이 계산하며 policy_id를 보내지 않는다", async () => {
    vi.mocked(listFeePolicies).mockResolvedValue([]);
    vi.mocked(loadFeeData).mockResolvedValue({ ...feeData, payments: [{ ...feeData.payments[0], amount: 250000 }] });
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    expect(screen.getByText(/적용 중인 환불 세칙이 없어/)).toBeInTheDocument();
    expect(screen.getByLabelText("금액")).toHaveValue(""); // never from the preset
    await user.selectOptions(screen.getByLabelText("환불 사유"), "overpayment");
    expect(screen.getByLabelText("금액")).toHaveValue("50000"); // 250,000 paid − 200,000 due
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    const link = vi.mocked(setRefundLink).mock.calls[0][1]!;
    expect("policy_id" in link).toBe(false);
    expect(link).toMatchObject({ reason: "overpayment", applied_rate: 1, calculated_amount: 50000, deducted_items: [] });
  });

  describe("이중 송금 방지: 같은 학생의 다른 환불", () => {
    const link = (transaction_id: number, student_id = 1) => ({ transaction_id, student_id }) as FeeData["refunds"][number];
    const waiting: FeeData = { ...feeData, refunds: [link(41)], openRefunds: [{ id: 41, amount: 30000, status: "approving", replaces_id: null }] };
    const text = "승인 대기 중인 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 거래 번호: #41";
    /** Fills in a refund with its document and opens the dialog. */
    const toDialog = async (user: ReturnType<typeof userEvent.setup>) => {
      await openRefund(user);
      await semesters(user, "1");
      await user.upload(screen.getByLabelText("추가 증빙 파일"), photo());
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      return within(await screen.findByRole("dialog", { name: "학생 환불 제출 확인" }));
    };

    it("학생을 고르면 알리고, 제출 확인 창에서도 다시 알린 뒤 '그래도 제출'로만 제출한다", async () => {
      vi.mocked(loadFeeData).mockResolvedValue(waiting);
      const user = userEvent.setup();
      renderPage();
      const dialog = await toDialog(user);
      expect(screen.getAllByText(text)).toHaveLength(2); // under the student, and in the dialog
      expect(await dialog.findByText(text)).toBeInTheDocument();
      expect(submitTransaction).not.toHaveBeenCalled();
      await user.click(dialog.getByRole("button", { name: "그래도 제출" }));
      await waitFor(() => expect(submitTransaction).toHaveBeenCalledWith(11));
    });

    it("대기 환불이 없으면 폼에도 창에도 아무 말이 없고 버튼은 그대로 '제출'이다", async () => {
      vi.mocked(loadFeeData).mockResolvedValue({ ...waiting, refunds: [link(41, 9)] }); // another student's
      const user = userEvent.setup();
      renderPage();
      const dialog = await toDialog(user);
      expect(await dialog.findByRole("button", { name: "제출" })).toBeEnabled();
      expect(screen.queryByText(/이미 송금했는지/)).toBeNull();
      expect(dialog.queryByRole("status")).toBeNull();
    });

    it("폼을 연 뒤에 다른 임원이 올린 환불도 창을 열 때 새로 읽어 알리고, 읽는 동안에는 제출할 수 없다", async () => {
      const user = userEvent.setup();
      let stored = Promise.resolve(feeData);
      vi.mocked(loadFeeData).mockImplementation(() => cached("fee", () => stored)); // as in the app: an answer is kept for 3 seconds
      renderPage();
      await screen.findByLabelText("금액");
      let read!: (d: FeeData) => void;
      stored = new Promise((r) => (read = r));
      const dialog = await toDialog(user);
      expect(screen.queryByText(text)).toBeNull();
      expect(dialog.getByRole("status")).toHaveTextContent("이 학생의 다른 환불을 확인하는 중…");
      expect(dialog.getByRole("button", { name: "제출" })).toBeDisabled();
      await act(async () => read(waiting));
      expect(dialog.getByRole("status")).toHaveTextContent(text);
      expect(dialog.getByRole("button", { name: "그래도 제출" })).toBeEnabled();
    });

    it("새로 읽지 못하면 확인하지 못했다고 말하고, 제출은 막지 않는다", async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByLabelText("금액");
      vi.mocked(loadFeeData).mockRejectedValue(new Error("down"));
      const dialog = await toDialog(user);
      expect(await dialog.findByText(/다른 환불이 있는지 확인하지 못했습니다/)).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "그래도 제출" })).toBeEnabled();
    });

    it("고치고 있는 환불 자신이나, 방금 임시저장된 자신은 다른 환불로 세지 않는다", async () => {
      vi.mocked(submitTransaction).mockRejectedValueOnce(new Error("제출할 수 없습니다"));
      const user = userEvent.setup();
      renderPage();
      const dialog = await toDialog(user);
      vi.mocked(loadFeeData).mockResolvedValue({ ...waiting, refunds: [link(11)], openRefunds: [{ ...waiting.openRefunds[0], id: 11 }] }); // the draft this visit saved
      await user.click(dialog.getByRole("button", { name: "제출" }));
      await waitFor(() => expect(submitTransaction).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      const again = within(await screen.findByRole("dialog", { name: "학생 환불 제출 확인" }));
      expect(await again.findByRole("button", { name: "제출" })).toBeEnabled();
      expect(again.queryByText(/승인 대기 중인 환불/)).toBeNull();
    });

    it("학생회비 납부의 제출 확인 창은 환불을 묻지 않는다", async () => {
      vi.mocked(listCategories).mockResolvedValue([{ ...refundCat, id: 4, kind: "income", name: "학생회비", student_fee: true, student_refund: false }]);
      vi.mocked(loadFeeData).mockResolvedValue(waiting);
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(await screen.findByLabelText("종류"), "income");
      await user.selectOptions(screen.getByLabelText("항목"), "4");
      await user.type(screen.getByLabelText("금액"), "1000");
      await user.click(screen.getByRole("button", { name: "저장 후 제출" }));
      const dialog = within(await screen.findByRole("dialog", { name: "학생회비 제출 확인" }));
      expect(dialog.getByRole("button", { name: "제출" })).toBeEnabled();
      expect(dialog.queryByRole("status")).toBeNull();
    });
  });

  it("증빙이 없는 환불은 제출 버튼에만 이유를 단다", async () => {
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    await semesters(user, "1");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled(); // a draft needs no evidence
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toHaveAccessibleDescription("증빙을 붙여야 제출할 수 있습니다. 임시저장은 할 수 있습니다.");
    expect(screen.getByRole("button", { name: "임시저장" })).not.toHaveAttribute("aria-describedby");
  });

  it("환불에는 위쪽 일반 증빙 칸이 없다(학적 서류가 지난 임원에게 열리지 않도록 추가 증빙으로만 받는다)", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByLabelText("종류"), "expense");
    expect(screen.getByText("영수증·증빙 파일 선택")).toBeInTheDocument(); // an ordinary expense still has it
    await user.selectOptions(screen.getByLabelText("항목"), "8");
    await screen.findByLabelText("학번·이름 검색");
    expect(screen.queryByText("영수증·증빙 파일 선택")).toBeNull();
    expect(screen.queryByText(/거래 내역·증빙 첨부/)).toBeNull();
    expect(screen.getByText(/증빙을 1건 이상 붙여 주세요/)).toBeInTheDocument();
  });

  it("환불 계산기에서 넘어오면(?refund_student=…) 환불 항목·학생·계산이 채워진 채로 열린다", async () => {
    renderPage(makeCtx(), "/ledger/new?refund_student=1&r=withdrawn&n=1&e=0&i=%EA%B3%BC%EC%9E%A0%3A1");
    expect(await screen.findByLabelText("과잠 수량")).toHaveValue("1");
    expect(screen.getByLabelText("항목")).toHaveValue("8");
    expect(screen.getByLabelText("등록한 학기 수")).toHaveValue("1");
    expect(await screen.findByDisplayValue("105000")).toBe(screen.getByLabelText("금액")); // 200,000 − (200,000 − 50,000) × 30% − 50,000; an effect fills it
  });

  it("순납부액보다 큰 금액은 막는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await openRefund(user);
    await semesters(user, "1");
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "200001");
    await user.type(screen.getByLabelText("조정 사유"), "x");
    expect(screen.getByText("환불 금액이 이 학생의 순납부액보다 큽니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
  });

  it("명단을 읽을 수 없으면 환불 정보를 조회하지도 저장하지도 않고 안내하며 막는다", async () => {
    const user = userEvent.setup();
    renderPage(makeCtx({ canReadRoster: false }));
    await screen.findByLabelText("금액");
    await user.selectOptions(screen.getByLabelText("종류"), "expense");
    await user.selectOptions(screen.getByLabelText("항목"), "8");
    expect(screen.getAllByText(/학생 명단을 볼 수 있는 임원만/).length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText("금액"), "1000");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeDisabled();
    expect(listFeePolicies).not.toHaveBeenCalled();
    expect(getRefundLink).not.toHaveBeenCalled();
    expect(listTransactionEvidences).not.toHaveBeenCalled();
    expect(setRefundLink).not.toHaveBeenCalled();
  });

  it("수정할 때 저장된 추가 증빙을 읽어 보여 주고, 빼면 그 증빙만 떼며 남긴 것은 다시 붙이지 않는다", async () => {
    const draft = { ...approved, id: 7, status: "draft" as const, category_id: 8, amount: 140000, author_id: "me", summary: "학생회비 환불" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: draft, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    const ev = (id: number, label: string) => ({ id, org_id: 1, transaction_id: 7, label, path: `me/evidence/${id}.jpg`, file_hash: `h${id}`, created_at: "" });
    vi.mocked(listTransactionEvidences).mockResolvedValue([ev(1, "통장사본"), ev(2, "이체확인증")]);
    vi.mocked(getRefundLink).mockResolvedValue({
      id: 1, org_id: 1, fiscal_year_id: 2, student_id: 1, transaction_id: 7, policy_id: 5, reason: "withdrawn", consumed_semesters: 1,
      deducted_items: [], applied_rate: 0.7, calculated_amount: 140000, applied_rule_snapshot: { applied_rate: 0.7 }, created_at: "",
    });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByText("통장사본", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByLabelText("금액")).toHaveValue("140000");
    await user.click(within(screen.getByText("이체확인증", { selector: "span" }).closest("li")!).getByRole("button", { name: "떼기" }));
    // the server holds both: the save works from a fresh read (retry-safe)
    vi.mocked(listTransactionEvidences).mockResolvedValue([ev(1, "통장사본"), ev(2, "이체확인증")]);
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(removeTransactionEvidence).toHaveBeenCalledTimes(1);
    expect(removeTransactionEvidence).toHaveBeenCalledWith(2);
    expect(addTransactionEvidence).not.toHaveBeenCalled();
  });

  it("예전에 위쪽 증빙이 붙은 환불 초안은 저장하면 떼어진다고 알리고, 떼기를 보낸다", async () => {
    const draft = { ...approved, id: 7, status: "draft" as const, category_id: 8, amount: 140000, author_id: "me", summary: "학생회비 환불", evidence_path: "me/evidence/old.jpg" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: draft, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    vi.mocked(listTransactionEvidences).mockResolvedValue([]);
    vi.mocked(getRefundLink).mockResolvedValue({
      id: 1, org_id: 1, fiscal_year_id: 2, student_id: 1, transaction_id: 7, policy_id: 5, reason: "withdrawn", consumed_semesters: 1,
      deducted_items: [], applied_rate: 0.7, calculated_amount: 140000, applied_rule_snapshot: { applied_rate: 0.7 }, created_at: "",
    });
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByText(/예전에 붙인 기본 증빙/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(attachEvidence).toHaveBeenCalledWith(expect.any(Number), null);
  });

  it("추가 증빙 목록을 읽지 못하면 폼을 열지 않는다(덮어쓰기 방지)", async () => {
    const draft = { ...approved, id: 7, status: "draft" as const, category_id: 8, author_id: "me" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: draft, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    vi.mocked(listTransactionEvidences).mockRejectedValue(new Error("x"));
    renderPage(makeCtx(), "/ledger/7/edit");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "임시저장" })).not.toBeInTheDocument();
  });

  it("승인된 환불의 수정본은 원본의 추가 증빙을 원본의 해시로 이어받고, 원본의 환불은 이미 낸 금액에서 뺀다", async () => {
    const original = { ...approved, id: 7, category_id: 8, amount: 140000, author_id: "me" };
    vi.mocked(loadTransactionDetail).mockResolvedValue({
      tx: original, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true,
    });
    vi.mocked(loadFeeData).mockResolvedValue({
      ...feeData,
      refunds: [{ id: 1, org_id: 1, fiscal_year_id: 2, student_id: 1, transaction_id: 7, policy_id: 5, reason: "withdrawn", consumed_semesters: 1, deducted_items: [], applied_rate: 0.7, calculated_amount: 140000, applied_rule_snapshot: {}, created_at: "" }],
      refundEntries: [original],
    });
    vi.mocked(getRefundLink).mockResolvedValue({
      id: 1, org_id: 1, fiscal_year_id: 2, student_id: 1, transaction_id: 7, policy_id: 5, reason: "withdrawn", consumed_semesters: 1,
      deducted_items: [], applied_rate: 0.7, calculated_amount: 140000, applied_rule_snapshot: {}, created_at: "",
    });
    // the original holds the document; the new row holds none yet
    vi.mocked(listTransactionEvidences)
      .mockResolvedValueOnce([{ id: 4, org_id: 1, transaction_id: 7, label: "통장사본", path: "other/evidence/b.jpg", file_hash: "orig-hash", created_at: "" }])
      .mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    await screen.findByDisplayValue("통장사본");
    expect(screen.getByText(/원본 거래의 증빙/)).toBeInTheDocument();
    // 140,000 was refunded by the original; it stops counting once this row replaces it: 200,000 is the net paid again
    expect(screen.getAllByText(/200,000원/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await screen.findByText("상세 화면");
    expect(addTransactionEvidence).toHaveBeenCalledWith(11, "other/evidence/b.jpg", "orig-hash", "통장사본");
    expect(setRefundLink).toHaveBeenCalledWith(11, expect.objectContaining({ student_id: 1, calculated_amount: 140000 }));
  });
});

describe("예산 Soft Warning", () => {
  const xl = (id: number, category_id: number, event_id: number | null, planned: number, confirmed: number): ExecutionLine => ({
    id, category_id, category_name: "행사비", event_id, event_name: event_id ? "MT" : null, planned_krw: planned, rationale: "",
    confirmed_krw: confirmed, pending_krw: 0, remaining_krw: planned - confirmed, execution_rate_pct: 0,
  });
  const budgetOf = (...lines: ExecutionLine[]): BudgetExecution => ({
    budget: { id: 1, version_no: 2, title: "추경", note: "", approved_at: "" },
    lines,
    summary: { planned_krw: 0, confirmed_krw: 0, pending_krw: 0, remaining_krw: 0, execution_rate_pct: null, unbudgeted_confirmed_krw: 0, unbudgeted_pending_krw: 0 },
  });

  it("잔여 예산을 넘으면 경고하지만 저장·제출은 막지 않는다", async () => {
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 2, null, 10000, 4000))); // remaining 6,000
    const user = userEvent.setup();
    renderPage();
    await fill(user, "6000");
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalledWith(2));
    expect(screen.queryByText(/예산 초과 주의/)).toBeNull();
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "6500");
    expect(await screen.findByText(/예산 초과 주의/)).toHaveTextContent("6,000원");
    expect(screen.getByText(/예산 초과 주의/)).toHaveTextContent("500원을 넘습니다");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "저장 후 제출" })).toBeEnabled();
  });

  it("맞는 줄이 없으면 예산 외 집행 안내를 보이고, 승인된 예산이 없으면 아무것도 보이지 않는다", async () => {
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 99, null, 10000, 0)));
    const user = userEvent.setup();
    renderPage();
    await fill(user, "100");
    expect(await screen.findByText(/예산 외 집행/)).toHaveTextContent("승인된 예산(v2)");
    cleanup();
    vi.mocked(getBudgetExecution).mockResolvedValue(null);
    renderPage();
    await fill(user, "100");
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/예산/, { selector: "p[role=status]" })).toBeNull();
  });

  it("예산을 읽지 못해도 폼은 그대로 쓸 수 있다", async () => {
    vi.mocked(getBudgetExecution).mockRejectedValue(new Error("x"));
    const user = userEvent.setup();
    renderPage();
    await fill(user, "100");
    expect(screen.getByRole("button", { name: "임시저장" })).toBeEnabled();
    expect(screen.queryByText(/예산 초과|예산 외/)).toBeNull();
  });

  it("수입에는 같은 번호의 예산 줄이 있어도 경고하지 않는다", async () => {
    vi.mocked(listCategories).mockResolvedValue([...cats, { ...cats[0], id: 3, kind: "income", name: "후원" }]);
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 2, null, 10, 0), xl(2, 3, null, 10, 0)));
    const user = userEvent.setup();
    renderPage();
    await fill(user, "100");
    expect(await screen.findByText(/예산 초과 주의/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("종류"), "income");
    await user.selectOptions(screen.getByLabelText("항목"), "3");
    expect(screen.queryByText(/예산 초과 주의|예산 외 집행/)).toBeNull();
  });

  it("수정본 작성은 원본을 이미 불러왔으므로 원본을 한 번 더 읽지 않는다", async () => {
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 2, null, 5000, 3000)));
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    await screen.findByLabelText("금액");
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalled());
    expect(loadTransactionDetail).toHaveBeenCalledTimes(1);
  });

  it("작성 중인 수정본을 고칠 때는 원본을 읽어 올 때까지 경고하지 않고, 읽은 뒤 차액으로 비교한다", async () => {
    const draftRevision = { ...approved, id: 12, status: "draft" as const, replaces_id: 7, amount: 5500, author_id: "me" };
    let release!: () => void;
    vi.mocked(loadTransactionDetail).mockImplementation((id) =>
      id === 12
        ? Promise.resolve({ tx: draftRevision, actions: ["edit"], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: true } as never)
        : new Promise((res) => (release = () => res({ tx: approved, actions: [], signoffs: [], history: [], revisions: [], names: new Map(), isAuthor: false } as never))),
    );
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 2, null, 5000, 3000))); // remaining 2,000, original 3,000
    renderPage(makeCtx(), "/ledger/12/edit");
    expect(await screen.findByLabelText("금액")).toHaveValue("5500");
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalled());
    expect(screen.queryByText(/예산 초과 주의/)).toBeNull(); // waiting: 5,500 alone would warn wrongly
    release();
    expect(await screen.findByText(/예산 초과 주의/)).toHaveTextContent("500원을 넘습니다"); // 5,500 - 3,000 = 2,500 vs 2,000
  });

  it("같은 줄의 수정본은 원본 금액을 빼고 비교한다(원본 3,000원, 잔여 2,000원)", async () => {
    vi.mocked(getBudgetExecution).mockResolvedValue(budgetOf(xl(1, 2, null, 5000, 3000)));
    const user = userEvent.setup();
    renderPage(makeCtx(), "/ledger/new?replaces=7");
    await screen.findByLabelText("금액");
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "5000"); // +2,000 over the original: fits
    await waitFor(() => expect(getBudgetExecution).toHaveBeenCalled());
    expect(screen.queryByText(/예산 초과 주의/)).toBeNull();
    await user.clear(screen.getByLabelText("금액"));
    await user.type(screen.getByLabelText("금액"), "5500");
    expect(await screen.findByText(/예산 초과 주의/)).toHaveTextContent("이 수정으로 늘어나는 금액");
    expect(screen.getByText(/예산 초과 주의/)).toHaveTextContent("500원을 넘습니다");
  });

  it("버튼이 꺼진 이유를 버튼에 이어 보여주고, 켜지면 없앤다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("금액");
    const draft = screen.getByRole("button", { name: "임시저장" });
    const submit = screen.getByRole("button", { name: "저장 후 제출" });
    expect(draft).toHaveAccessibleDescription("항목을 골라야 저장할 수 있습니다.");
    await user.selectOptions(screen.getByLabelText("항목"), "2");
    expect(draft).toHaveAccessibleDescription("금액을 바르게 적어야 저장할 수 있습니다.");
    await user.type(screen.getByLabelText("금액"), "1000");
    expect(submit).toHaveAccessibleDescription("적요를 적어야 저장할 수 있습니다.");
    await user.type(screen.getByLabelText("적요"), "간식");
    expect(draft).toBeEnabled();
    expect(submit).toBeEnabled();
    expect(draft).not.toHaveAttribute("aria-describedby");
    expect(submit).not.toHaveAttribute("aria-describedby");
  });
});
