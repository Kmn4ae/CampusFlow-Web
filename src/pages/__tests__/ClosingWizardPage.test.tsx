import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "../../components/Toast";
import { ApiError, exportSettlementPdf } from "../../lib/api";
import {
  acknowledgeHandover,
  approveFiscalYearClose,
  cancelFiscalYearClose,
  getReadiness,
  listClosings,
  listHandoverAcknowledgements,
  openNextFiscalYear,
  prepareNextFiscalYear,
  requestFiscalYearClose,
} from "../../lib/db/closing";
import { listOfficerInvites } from "../../lib/db/officers";
import { listYearOfficers } from "../../lib/db/org";
import { answer, mountConfirm } from "../../test/confirm";
import { OWN_TITLES, makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { ClosingReadiness, FiscalYearClosing, HandoverAck } from "../../types/closing";
import type { OfficerInvite } from "../../types/officers";
import type { OrgContextValue } from "../../types/org";
import ClosingWizardPage from "../ClosingWizardPage";

vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/org");
vi.mock("../../lib/db/officers");
vi.mock("../../components/Toast");
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), exportSettlementPdf: vi.fn() }));

const treasurer = role(1, "총무", { can_confirm: true });
const president = role(2, "학회장", { can_approve: true });
const vice = role(3, "부학회장", { can_proxy_approve: true });
const officers = [officer(1, treasurer, "김총무"), officer(2, president, "이학회장"), officer(3, vice, "박부학회장")];
const names = new Map([["u1", "김총무"], ["u2", "이학회장"]]);

const closing = (over: Partial<FiscalYearClosing> = {}): FiscalYearClosing => ({
  id: 5, org_id: 1, fiscal_year_id: 2, status: "requested", closing_balance_krw: 1234000, closing_note: "증빙 2건은 현금 지출", missing_evidence_count: 2,
  duplicate_suspect_count: 0, unlinked_bank_row_count: 1, bank_ending_balance_krw: 1230000, balance_diff_krw: -4000, reported_bank_balance_krw: 1230000,
  requested_by: "u1", requested_at: "2026-12-21T03:00:00Z", approved_by: null, approved_at: null, cancelled_by: null, cancelled_at: null, ...over,
});
const ready = (over: Partial<ClosingReadiness> = {}): ClosingReadiness => ({
  year_id: 2, closing_balance_krw: 1234000, chk01_open_transactions: 0, chk02_open_requests: 0, chk06_balance_ok: true,
  chk03_missing_evidence: 0, chk04_duplicate_suspects: 0, chk04_unlinked_bank_rows: 0, bank_row_count: 0,
  bank_ending_balance_krw: null, balance_diff_krw: null, blocked: false, note_required: false, ...over,
});

const ctxAs = (userId: string, over: Partial<OrgContextValue> = {}) => makeCtx({ userId, ...over });
function renderPage(ctx: OrgContextValue) {
  return render(
    <MemoryRouter>
      <ClosingWizardPage ctx={ctx} />
    </MemoryRouter>,
  );
}
const setClosings = (...closings: FiscalYearClosing[]) => vi.mocked(listClosings).mockResolvedValue({ closings, names });
const ack = (id: number, userId: string, note = ""): HandoverAck => ({ id, user_id: userId, note, acknowledged_at: "2027-03-02T01:00:00Z" });
const setAcks = (...acks: HandoverAck[]) => vi.mocked(listHandoverAcknowledgements).mockReset().mockResolvedValue({ acks, names });

beforeEach(() => {
  vi.mocked(listYearOfficers).mockResolvedValue(officers);
  vi.mocked(listOfficerInvites).mockReset().mockResolvedValue({ invites: [], names });
  setClosings();
  setAcks();
  vi.mocked(acknowledgeHandover).mockReset().mockResolvedValue(1);
  vi.mocked(getReadiness).mockResolvedValue(ready());
  vi.mocked(requestFiscalYearClose).mockResolvedValue(5);
  vi.mocked(cancelFiscalYearClose).mockResolvedValue();
  vi.mocked(approveFiscalYearClose).mockResolvedValue();
  vi.mocked(prepareNextFiscalYear).mockResolvedValue(3);
  vi.mocked(openNextFiscalYear).mockResolvedValue(88);
  vi.mocked(exportSettlementPdf).mockReset().mockResolvedValue();
  mountConfirm();
});

describe("1단계 사전 점검", () => {
  it("필수·경고 항목을 CHK 번호와 함께 보여준다", async () => {
    renderPage(ctxAs("u1"));
    const checks = await screen.findByLabelText("마감 사전 점검");
    for (const code of ["CHK-01", "CHK-02", "CHK-06", "CHK-03", "CHK-04", "CHK-05"]) expect(within(checks).getAllByText(new RegExp(code)).length).toBeGreaterThan(0);
    expect(getReadiness).toHaveBeenCalledWith(2);
  });

  it("필수 항목이 막으면 요청 버튼이 꺼지고 이유를 말한다", async () => {
    vi.mocked(getReadiness).mockResolvedValue(ready({ chk01_open_transactions: 2, blocked: true }));
    renderPage(ctxAs("u1"));
    expect(await screen.findByText(/필수 항목이 남아 있어/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "장부에서 처리" })).toHaveAttribute("href", "/ledger");
    expect(screen.getByRole("button", { name: "마감 요청" })).toBeDisabled();
  });

  it("은행 행이 없으면 '은행 원장 없음'으로 보이고 차액을 말하지 않는다", async () => {
    renderPage(ctxAs("u1"));
    expect(await screen.findByText(/은행 원장 없음/)).toBeInTheDocument();
  });

  it("점검할 수 없는 연도(열람만)는 점검을 부르지 않고 안내한다", async () => {
    renderPage(ctxAs("u1", { readOnlyReason: "not_member" }));
    expect(await screen.findByText(/그 연도의 임원만 볼 수 있습니다/)).toBeInTheDocument();
    expect(getReadiness).not.toHaveBeenCalled();
  });

  it("다시 점검 버튼은 점검을 한 번 더 부른다", async () => {
    renderPage(ctxAs("u1"));
    await userEvent.click(await screen.findByRole("button", { name: "다시 점검" }));
    await waitFor(() => expect(getReadiness).toHaveBeenCalledTimes(2));
  });

  it("연도 점검이 실패하면 오류 문구를 보인다", async () => {
    vi.mocked(getReadiness).mockRejectedValue(new Error("이 연도 임원만 마감 준비 상태를 볼 수 있습니다"));
    renderPage(ctxAs("u1"));
    expect(await screen.findByRole("alert")).toHaveTextContent("이 연도 임원만");
  });
});

describe("2단계 마감 요청", () => {
  it("총무가 아니면 요청 양식이 없고 총무 이름을 알려준다", async () => {
    renderPage(ctxAs("u2"));
    expect(await screen.findByText(/마감 요청은 총무만 할 수 있습니다 \(현재 총무: 김총무\)/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "마감 요청" })).toBeNull();
  });

  it("경고가 있으면 메모(소명)가 필수이고, 채우면 요청한다(앞뒤 공백 정리, 통장 잔액 숫자로)", async () => {
    vi.mocked(getReadiness).mockResolvedValue(ready({ chk03_missing_evidence: 2, note_required: true }));
    const ctx = ctxAs("u1");
    renderPage(ctx);
    const button = await screen.findByRole("button", { name: "마감 요청" });
    expect(button).toBeDisabled();
    expect(screen.getByText(/마감 메모\(소명\) · 필수/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("마감 메모"), "  현금 지출 2건 ");
    await userEvent.type(screen.getByLabelText("통장 잔액"), "1,230,000");
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(await answer("마감 요청")).toBe("2026년도 마감을 요청할까요?\n철회하거나 확정할 때까지 이 연도의 모든 기록·수정이 잠깁니다.");
    expect(requestFiscalYearClose).toHaveBeenCalledWith(2, "현금 지출 2건", 1230000);
    await waitFor(() => expect(ctx.reload).toHaveBeenCalled());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("마감을 요청했습니다"));
  });

  it("경고가 없으면 메모 없이도 요청하고, 통장 잔액은 비면 null", async () => {
    renderPage(ctxAs("u1"));
    await userEvent.click(await screen.findByRole("button", { name: "마감 요청" }));
    await answer("마감 요청");
    expect(requestFiscalYearClose).toHaveBeenCalledWith(2, "", null);
  });

  it("확인 창에서 취소하면 요청하지 않는다", async () => {
    renderPage(ctxAs("u1"));
    await userEvent.click(await screen.findByRole("button", { name: "마감 요청" }));
    await answer("취소");
    expect(requestFiscalYearClose).not.toHaveBeenCalled();
  });

  it("통장 잔액이 음수·소수면, 메모가 500자를 넘으면 버튼이 꺼진다", async () => {
    renderPage(ctxAs("u1"));
    const button = await screen.findByRole("button", { name: "마감 요청" });
    await userEvent.type(screen.getByLabelText("통장 잔액"), "-5");
    expect(button).toBeDisabled();
    expect(screen.getByText(/0원 이상의 정수/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("통장 잔액"));
    expect(button).toBeEnabled();
    const note = screen.getByLabelText("마감 메모");
    await userEvent.click(note);
    await userEvent.paste("가".repeat(501));
    expect(button).toBeDisabled();
    expect(screen.getByText("501/500자")).toBeInTheDocument();
  });

  it("DB가 거절하면(누가 먼저 요청 등) 문구를 보이고 화면을 다시 읽는다", async () => {
    vi.mocked(requestFiscalYearClose).mockRejectedValue(new Error("이미 마감을 요청했거나 마감된 연도입니다"));
    const ctx = ctxAs("u1");
    renderPage(ctx);
    await userEvent.click(await screen.findByRole("button", { name: "마감 요청" }));
    await answer("마감 요청");
    expect(await screen.findByText("이미 마감을 요청했거나 마감된 연도입니다")).toBeInTheDocument();
    expect(ctx.reload).toHaveBeenCalled(); // also drops the short-lived cache, else the re-read could be the old state
    await waitFor(() => expect(listClosings).toHaveBeenCalledTimes(2));
  });
});

describe("요청 중: 동결 · 철회 · 확정", () => {
  beforeEach(() => {
    setClosings(closing());
  });

  it("스냅샷과 동결 안내를 보이고 점검은 부르지 않는다", async () => {
    renderPage(ctxAs("u3"));
    const panel = await screen.findByLabelText("마감 요청 현황");
    expect(panel).toHaveTextContent("모든 기록과 수정이 잠겨 있습니다");
    expect(panel).toHaveTextContent("1,234,000원");
    expect(panel).toHaveTextContent("증빙 2건은 현금 지출");
    expect(panel).toHaveTextContent("은행 잔액 1,230,000원, 차액 -4,000원 (은행 − 장부)");
    expect(panel).toHaveTextContent("김총무");
    expect(getReadiness).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "마감 확정" })).toBeNull();
    expect(screen.queryByRole("button", { name: "마감 요청 철회" })).toBeNull();
    expect(within(panel).getByText(/확정을 기다리고 있습니다/)).toBeInTheDocument();
  });

  it("요청자는 철회만 할 수 있고 직접 확정하지 못한다", async () => {
    const ctx = ctxAs("u1");
    renderPage(ctx);
    expect(await screen.findByText(/요청한 사람은 직접 확정할 수 없습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "마감 확정" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "마감 요청 철회" }));
    expect(cancelFiscalYearClose).toHaveBeenCalledWith(5);
    await waitFor(() => expect(ctx.reload).toHaveBeenCalled());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("잠금이 풀렸습니다"));
  });

  it("학회장은 '확인했습니다'를 입력해야 확정하고, 철회도 할 수 있다", async () => {
    const ctx = ctxAs("u2");
    renderPage(ctx);
    const confirmButton = await screen.findByRole("button", { name: "마감 확정" });
    expect(confirmButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "마감 요청 철회" })).toBeEnabled();
    await userEvent.type(screen.getByLabelText("확정 확인 문구"), "확인했습니다.");
    expect(confirmButton).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("확정 확인 문구"));
    await userEvent.type(screen.getByLabelText("확정 확인 문구"), "확인했습니다");
    expect(confirmButton).toBeEnabled();
    await userEvent.click(confirmButton);
    expect(approveFiscalYearClose).toHaveBeenCalledWith(5);
    await waitFor(() => expect(ctx.reload).toHaveBeenCalled());
  });

  it("학회장이 요청자이기도 하면(겸직) 확정 버튼이 없다", async () => {
    setClosings(closing({ requested_by: "u2" }));
    renderPage(ctxAs("u2"));
    expect(await screen.findByText(/요청한 사람은 직접 확정할 수 없습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "마감 확정" })).toBeNull();
  });

  it("학회장이 없으면 부학회장이 확정 버튼을 가진다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([officers[0], officers[2]]);
    renderPage(ctxAs("u3"));
    expect(await screen.findByRole("button", { name: "마감 확정" })).toBeInTheDocument();
  });

  it("확정이 거절되면(요청 뒤 새 거래 등) DB 문구를 보인다", async () => {
    vi.mocked(approveFiscalYearClose).mockRejectedValue(new Error("요청 뒤에 처리할 항목이 생겼습니다"));
    renderPage(ctxAs("u2"));
    await userEvent.type(await screen.findByLabelText("확정 확인 문구"), "확인했습니다");
    await userEvent.click(screen.getByRole("button", { name: "마감 확정" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("요청 뒤에 처리할 항목이 생겼습니다");
  });
});

describe("마감 확인서 PDF", () => {
  const closedYear = year(2, 2026, { status: "closed" });
  const pdfBtn = () => screen.getByRole("button", { name: "마감 확인서 PDF" });

  it("마감 요청 중: 그 연도의 확인서를 받는다(학회장·요청자·다른 임원 모두)", async () => {
    setClosings(closing());
    for (const user of ["u1", "u2", "u3"]) {
      const view = renderPage(ctxAs(user));
      await userEvent.click(await screen.findByRole("button", { name: "마감 확인서 PDF" }));
      expect(exportSettlementPdf).toHaveBeenLastCalledWith({ doc_type: "handover", fiscal_year_id: 2 });
      view.unmount();
    }
    expect(exportSettlementPdf).toHaveBeenCalledTimes(3);
  });

  it("마감 확정 뒤: 확정 정보 칸에 있고 같은 요청을 보낸다", async () => {
    setClosings(closing({ status: "closed", approved_by: "u2", approved_at: "2026-12-22T01:00:00Z" }));
    renderPage(ctxAs("u1", { year: closedYear, readOnlyReason: "closed" }));
    const panel = await screen.findByLabelText("마감 확정");
    await userEvent.click(within(panel).getByRole("button", { name: "마감 확인서 PDF" }));
    expect(exportSettlementPdf).toHaveBeenCalledWith({ doc_type: "handover", fiscal_year_id: 2 });
  });

  it("마감 이력 없이 닫힌 연도, 점검 단계, 철회된 이력만 있는 연도에는 버튼이 없다", async () => {
    setClosings();
    const closedView = renderPage(ctxAs("u1", { year: closedYear, readOnlyReason: "closed" }));
    await screen.findByText(/마감 이력 없음/);
    expect(screen.queryByRole("button", { name: "마감 확인서 PDF" })).toBeNull();
    closedView.unmount();
    setClosings(closing({ status: "cancelled", cancelled_by: "u1", cancelled_at: "2026-12-21T05:00:00Z" }));
    renderPage(ctxAs("u1"));
    await screen.findByLabelText("마감 사전 점검");
    expect(screen.queryByRole("button", { name: "마감 확인서 PDF" })).toBeNull();
  });

  it("서버가 거절하면 사유를 그 자리에 보인다", async () => {
    setClosings(closing());
    vi.mocked(exportSettlementPdf).mockRejectedValue(new ApiError(404, "회계연도 또는 마감 기록을 찾을 수 없습니다."));
    renderPage(ctxAs("u1"));
    await userEvent.click(await screen.findByRole("button", { name: "마감 확인서 PDF" }));
    expect(await screen.findByText("회계연도 또는 마감 기록을 찾을 수 없습니다.")).toBeInTheDocument();
    expect(pdfBtn()).toBeEnabled();
  });

  it("연도를 바꾸면 이전 연도의 오류가 새 연도에 남지 않는다", async () => {
    setClosings(closing());
    vi.mocked(exportSettlementPdf).mockRejectedValue(new Error("2026년도 확인서 오류"));
    const ctx = ctxAs("u1");
    const { rerender } = renderPage(ctx);
    await userEvent.click(await screen.findByRole("button", { name: "마감 확인서 PDF" }));
    await screen.findByText("2026년도 확인서 오류");
    setClosings(closing({ id: 6, fiscal_year_id: 3 }));
    rerender(
      <MemoryRouter>
        <ClosingWizardPage ctx={{ ...ctx, year: year(3, 2027) }} />
      </MemoryRouter>,
    );
    expect(screen.queryByText("2026년도 확인서 오류")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "마감 확인서 PDF" }));
    expect(exportSettlementPdf).toHaveBeenLastCalledWith({ doc_type: "handover", fiscal_year_id: 3 });
  });
});

describe("조직이 정한 역할 이름", () => {
  const own = (userId: string, over: Partial<OrgContextValue> = {}) => renderPage(ctxAs(userId, { roles: OWN_TITLES, ...over }));

  it("요청 전: 단계 설명, 누가 요청하는지, 그 자리가 비었는지", async () => {
    const { unmount } = own("u2");
    expect(await screen.findByText("마감 요청은 회계만 할 수 있습니다 (현재 회계: 김총무).")).toBeInTheDocument();
    expect(screen.getByText("1단계 사전 점검 → 2단계 마감 요청(회계)·확정(회장) → 3단계 다음 연도 열기")).toBeInTheDocument();
    unmount();
    vi.mocked(listYearOfficers).mockResolvedValue([officers[1]]);
    own("u2");
    expect(await screen.findByText("마감 요청은 회계만 할 수 있습니다 (이 연도에는 그 자리가 비어 있습니다).")).toBeInTheDocument();
  });

  it("요청한 직후의 알림", async () => {
    own("u1");
    await userEvent.click(await screen.findByRole("button", { name: "마감 요청" }));
    await answer("마감 요청");
    await waitFor(() => expect(notify).toHaveBeenCalledWith("마감을 요청했습니다. 회장의 확정을 기다립니다."));
  });

  it("요청 중과 마감 뒤", async () => {
    setClosings(closing());
    const requester = own("u1");
    expect(await screen.findByText("요청한 사람은 직접 확정할 수 없습니다. 회장(없으면 부회장)의 확정을 기다립니다.")).toBeInTheDocument();
    requester.unmount();
    const other = own("u3");
    expect(await screen.findByText("회장(없으면 부회장)의 확정을 기다리고 있습니다.")).toBeInTheDocument();
    other.unmount();
    setClosings(closing({ status: "closed", approved_by: "u2", approved_at: "2026-12-22T01:00:00Z" }));
    own("u1", { year: year(2, 2026, { status: "closed" }), readOnlyReason: "closed" });
    expect(await screen.findByText("다음 연도는 회장(없으면 부회장)만 준비하고 열 수 있습니다.")).toBeInTheDocument();
  });
});

describe("마감 확정 뒤: 다음 연도", () => {
  const closedYear = year(2, 2026, { status: "closed" });
  const closed = () => closing({ status: "closed", approved_by: "u2", approved_at: "2026-12-22T01:00:00Z" });
  beforeEach(() => {
    setClosings(closed());
  });

  it("확정 내용을 보이고, 점검은 부르지 않는다", async () => {
    renderPage(ctxAs("u1", { year: closedYear, readOnlyReason: "closed" }));
    const panel = await screen.findByLabelText("마감 확정");
    expect(panel).toHaveTextContent("이학회장");
    expect(panel).toHaveTextContent("다시 열 수 없습니다");
    expect(getReadiness).not.toHaveBeenCalled();
  });

  it("학회장 자리가 아니면 다음 연도 버튼이 없다", async () => {
    renderPage(ctxAs("u1", { year: closedYear, readOnlyReason: "closed" }));
    expect(await screen.findByText("다음 연도는 학회장(없으면 부학회장)만 준비하고 열 수 있습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다음 연도 준비" })).toBeNull();
  });

  it("준비 → (확인 문구) → 열기: 준비가 돌려준 번호로 열고 이월 금액·거래 번호를 안내한다", async () => {
    const ctx = ctxAs("u2", { year: closedYear, readOnlyReason: "closed" });
    renderPage(ctx);
    await userEvent.click(await screen.findByRole("button", { name: "다음 연도 준비" }));
    expect(prepareNextFiscalYear).toHaveBeenCalledWith(1);
    const open = await screen.findByRole("button", { name: "다음 연도 열기" });
    expect(screen.getByText(/1,234,000원/, { selector: "strong" })).toBeInTheDocument();
    expect(open).toBeDisabled();
    await userEvent.type(screen.getByLabelText("개시 확인 문구"), "확인했습니다");
    await userEvent.click(open);
    expect(openNextFiscalYear).toHaveBeenCalledWith(3);
    expect(await screen.findByText(/이월 거래\(#88\) 1,234,000원/)).toBeInTheDocument();
    expect(ctx.reload).toHaveBeenCalled();
  });

  it("다음 연도가 이미 준비돼 있고 읽을 수 있으면 준비 단계 없이 바로 연다", async () => {
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed", years: [year(9, 2027, { status: "pending" }), closedYear] }));
    await userEvent.type(await screen.findByLabelText("개시 확인 문구"), "확인했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 열기" }));
    expect(prepareNextFiscalYear).not.toHaveBeenCalled();
    expect(openNextFiscalYear).toHaveBeenCalledWith(9);
  });

  it("다음 연도가 이미 열려 있으면 그렇다고만 알려준다", async () => {
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed", years: [year(9, 2027), closedYear] }));
    expect(await screen.findByText(/2027년도\)는 이미 열려 있습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다음 연도 준비" })).toBeNull();
  });

  it("다음 연도가 이미 마감된 연도 화면에서는 준비·열기 버튼이 없다(최신 연도 기준으로 준비되기 때문)", async () => {
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed", years: [year(9, 2027, { status: "closed" }), closedYear] }));
    expect(await screen.findByText(/2027년도\)는 이미 마감되었습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다음 연도 준비" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다음 연도 열기" })).toBeNull();
  });

  it("마감 이력 없이 닫힌 연도는 앱 절차 없이 닫혔다고 알린다", async () => {
    setClosings();
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed" }));
    expect(await screen.findByText(/마감 이력 없음/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다음 연도 준비" })).toBeNull();
  });

  it("개시가 거절되면(이미 열림 등) DB 문구를 보인다", async () => {
    vi.mocked(openNextFiscalYear).mockRejectedValue(new Error("준비 중인 연도만 열 수 있습니다"));
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed" }));
    await userEvent.click(await screen.findByRole("button", { name: "다음 연도 준비" }));
    await userEvent.type(await screen.findByLabelText("개시 확인 문구"), "확인했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 열기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("준비 중인 연도만 열 수 있습니다");
    expect(screen.queryByText(/이월 거래\(#/)).toBeNull();
  });
});

describe("다음 연도: 초대 안내와 경고", () => {
  const closedYear = year(2, 2026, { status: "closed" });
  const next = year(9, 2027, { status: "pending" });
  const seat = () => ctxAs("u2", { year: closedYear, readOnlyReason: "closed", years: [next, closedYear] });
  const invite = (fiscal_year_id: number, over: Partial<OfficerInvite> = {}): OfficerInvite => ({
    id: 1, org_id: 1, fiscal_year_id, role_id: 2, target_email: "a@x.kr", status: "pending", expires_at: "2000-01-01T00:00:00Z",
    created_by: "u2", created_at: "2000-01-01T00:00:00Z", accepted_by: null, accepted_at: null, cancelled_by: null, cancelled_at: null, ...over,
  });
  const WARNING = /아직 다음 연도 임원을 초대하지 않았습니다/;
  const settle = () => act(async () => {});
  beforeEach(() => {
    setClosings(closing({ status: "closed", approved_by: "u2", approved_at: "2026-12-22T01:00:00Z" }));
  });

  it("다음 연도 초대가 한 건도 없으면 경고하지만 열기는 막지 않는다", async () => {
    vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [invite(2)], names }); // another year's invite does not count
    renderPage(seat());
    expect(await screen.findByText(WARNING)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "설정 › 임원·역할" })).toHaveAttribute("href", "/settings#officers");
    expect(listOfficerInvites).toHaveBeenCalledWith(1);
    await userEvent.type(screen.getByLabelText("개시 확인 문구"), "확인했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 열기" }));
    expect(openNextFiscalYear).toHaveBeenCalledWith(9);
    expect(await screen.findByText(/초대를 수락했거나 운영자가 등록한 차기 임원이/)).toBeInTheDocument();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it.each([["pending"], ["cancelled"], ["accepted"]] as const)("다음 연도 초대가 있으면(%s, 만료 포함) 경고가 없다", async (status) => {
    vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [invite(9, { status })], names });
    renderPage(seat());
    await screen.findByRole("button", { name: "다음 연도 열기" });
    await settle();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("읽기 전이거나 읽지 못하면 경고하지 않는다", async () => {
    vi.mocked(listOfficerInvites).mockReturnValue(new Promise(() => {}));
    const first = renderPage(seat());
    await screen.findByRole("button", { name: "다음 연도 열기" });
    expect(screen.queryByText(WARNING)).toBeNull();
    first.unmount();
    vi.mocked(listOfficerInvites).mockRejectedValue(new Error("x"));
    renderPage(seat());
    await screen.findByRole("button", { name: "다음 연도 열기" });
    await settle();
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("준비 전에는 안내 링크만, 준비하면 그 번호로 초대를 확인한다", async () => {
    vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [invite(3)], names });
    renderPage(ctxAs("u2", { year: closedYear, readOnlyReason: "closed" }));
    await screen.findByRole("button", { name: "다음 연도 준비" });
    expect(screen.getByRole("link", { name: "설정 › 임원·역할" })).toBeInTheDocument();
    expect(listOfficerInvites).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 준비" }));
    await screen.findByRole("button", { name: "다음 연도 열기" });
    await settle();
    expect(listOfficerInvites).toHaveBeenCalledWith(1);
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("학회장 자리가 아니면 안내도 초대 조회도 없다", async () => {
    renderPage(ctxAs("u1", { year: closedYear, readOnlyReason: "closed", years: [next, closedYear] }));
    await screen.findByText("다음 연도는 학회장(없으면 부학회장)만 준비하고 열 수 있습니다.");
    expect(screen.queryByRole("link", { name: "설정 › 임원·역할" })).toBeNull();
    expect(listOfficerInvites).not.toHaveBeenCalled();
  });
});

describe("이력 · 연도 전환", () => {
  it("철회된 시도도 이력에 남아 보인다", async () => {
    setClosings(closing({ id: 4, status: "cancelled", cancelled_by: "u2", cancelled_at: "2026-12-20T01:00:00Z", closing_note: "처음 시도" }));
    renderPage(ctxAs("u1"));
    const table = await screen.findByRole("table");
    expect(within(table).getByText("철회됨")).toBeInTheDocument();
    expect(within(table).getByText(/이학회장/)).toBeInTheDocument();
    expect(within(table).getByText("처음 시도")).toBeInTheDocument();
    // and the year is open without an active request: the request form is still offered
    expect(screen.getByRole("button", { name: "마감 요청" })).toBeInTheDocument();
  });

  it("이력이 없으면 없다고 한다", async () => {
    renderPage(ctxAs("u1"));
    expect(await screen.findByText("마감 요청 이력이 없습니다.")).toBeInTheDocument();
  });

  it("인계 대기 연도에는 요청 양식 대신 안내만", async () => {
    renderPage(ctxAs("u1", { year: year(3, 2027, { status: "pending" }), readOnlyReason: "pending" }));
    expect(await screen.findByText(/아직 열리지 않았습니다/)).toBeInTheDocument();
    expect(getReadiness).not.toHaveBeenCalled();
  });

  it("연도를 바꾸면 이전 연도의 마감 내용이 새 연도 로딩 중에 남지 않는다", async () => {
    setClosings(closing({ closing_note: "2026년의 메모" }));
    const ctx = ctxAs("u3");
    const { rerender } = renderPage(ctx);
    expect((await screen.findAllByText(/2026년의 메모/)).length).toBeGreaterThan(0); // the panel and the history
    let release: (v: { closings: FiscalYearClosing[]; names: Map<string, string> }) => void = () => {};
    vi.mocked(listClosings).mockReturnValue(new Promise((r) => (release = r)));
    rerender(
      <MemoryRouter>
        <ClosingWizardPage ctx={{ ...ctx, year: year(1, 2025, { status: "closed" }), readOnlyReason: "closed" }} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/2026년의 메모/)).toBeNull();
    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();
    release({ closings: [], names });
    expect(await screen.findByText(/마감 이력 없음/)).toBeInTheDocument();
  });

  it("연도를 바꾼 뒤에 이전 연도의 작업이 실패해도 새 연도 화면에 오류를 띄우지 않는다", async () => {
    let fail: (e: Error) => void = () => {};
    vi.mocked(requestFiscalYearClose).mockReturnValue(new Promise((_, rej) => (fail = rej)));
    const ctx = ctxAs("u1");
    const { rerender } = renderPage(ctx);
    await userEvent.click(await screen.findByRole("button", { name: "마감 요청" }));
    await answer("마감 요청");
    rerender(
      <MemoryRouter>
        <ClosingWizardPage ctx={{ ...ctx, year: year(1, 2025, { status: "closed" }), readOnlyReason: "closed" }} />
      </MemoryRouter>,
    );
    await screen.findByText(/마감 이력 없음/);
    fail(new Error("2026년도 요청이 거절되었습니다"));
    await waitFor(() => expect(listClosings).toHaveBeenCalledTimes(3)); // the failure re-read, but only for what is true now
    expect(screen.queryByText("2026년도 요청이 거절되었습니다")).toBeNull();
  });

  it("연도가 없으면 안내", () => {
    renderPage(ctxAs("u1", { year: null }));
    expect(screen.getByText(/선택된 조직이나 연도가 없습니다/)).toBeInTheDocument();
  });
});

describe("인수인계 확인: 넘겨받는 연도", () => {
  const y2026 = year(2, 2026, { status: "closed" });
  const y2027 = (status: "pending" | "open" | "closed") => year(3, 2027, { status });
  const prior = () => closing({ status: "closed", approved_by: "u2", approved_at: "2027-02-28T01:00:00Z", closing_note: "금고 열쇠는 과방" });
  const nextCtx = (status: "pending" | "open" | "closed", userId = "u1", over: Partial<OrgContextValue> = {}) =>
    ctxAs(userId, { years: [y2027(status), y2026], year: y2027(status), readOnlyReason: status === "open" ? null : status, ...over });
  const byYear = (own: FiscalYearClosing[] = []) =>
    vi.mocked(listClosings).mockImplementation(async (id) => ({ closings: id === 2 ? [prior()] : own, names }));
  const form = () => screen.queryByRole("button", { name: "인계 확인" });
  const page = (ctx: OrgContextValue) => (
    <MemoryRouter>
      <ClosingWizardPage ctx={ctx} />
    </MemoryRouter>
  );
  beforeEach(() => {
    byYear();
  });

  it.each(["pending", "open"] as const)("%s 연도: 마감 내용을 보고 메모를 적어 확인하면 폼이 사라진다", async (status) => {
    const ctx = nextCtx(status);
    renderPage(ctx);
    const section = await screen.findByRole("region", { name: "직전 연도 인수 확인" });
    expect(section).toHaveTextContent("직전 연도(2026년도)");
    expect(section).toHaveTextContent("1,234,000원");
    expect(section).toHaveTextContent("금고 열쇠는 과방");
    expect(within(section).getByRole("button", { name: "2026년도 마감 확인서 PDF" })).toBeInTheDocument();
    expect(await within(section).findByText("2027년도 임원 0/3명 확인 완료")).toBeInTheDocument();
    expect(within(section).getAllByText("미확인")).toHaveLength(3);
    expect(section).toHaveTextContent("인계 메모는 지워지지 않고 이후 연도 임원도 읽습니다. 인계 확인은 한 번만 할 수 있으며 되돌릴 수 없습니다.");
    await userEvent.type(screen.getByLabelText("인계 메모"), "  잘 받았습니다 ");
    setAcks(ack(1, "u1", "잘 받았습니다"));
    await userEvent.click(form()!);
    expect(await answer("인계 확인")).toBe("2026년도 인계를 확인할까요?\n이월 잔액: 1,234,000원\n\n한 번만 할 수 있고 되돌릴 수 없습니다.");
    expect(acknowledgeHandover).toHaveBeenCalledWith(5, "잘 받았습니다");
    expect(notify).toHaveBeenCalledWith("2026년도 인계를 확인했습니다.");
    expect(ctx.reload).toHaveBeenCalled();
    expect(await within(section).findByText("2027년도 임원 1/3명 확인 완료")).toBeInTheDocument();
    expect(within(section).getByText("잘 받았습니다")).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it("자기 연도의 마감 요청으로 동결된 동안에도 확인할 수 있다(메모는 비워도 된다)", async () => {
    byYear([closing({ id: 6, fiscal_year_id: 3 })]);
    renderPage(nextCtx("open"));
    expect(await screen.findByLabelText("마감 요청 현황")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "인계 확인" }));
    await answer("인계 확인");
    expect(acknowledgeHandover).toHaveBeenCalledWith(5, "");
  });

  it("이미 확인한 사람, 임원이 아닌 사람, 물러난 임원에게는 폼이 없다", async () => {
    setAcks(ack(1, "u1"));
    const view = renderPage(nextCtx("open"));
    expect(await screen.findByText("2027년도 임원 1/3명 확인 완료")).toBeInTheDocument();
    expect(form()).toBeNull();
    view.unmount();
    vi.mocked(listYearOfficers).mockResolvedValue([officers[0], officer(2, president, "이학회장", { status: "revoked" })]);
    for (const user of ["u2", "u9"]) {
      const v = renderPage(nextCtx("open", user));
      expect(await screen.findByText("2027년도 임원 1/1명 확인 완료")).toBeInTheDocument();
      expect(form()).toBeNull();
      v.unmount();
    }
  });

  it("물러난 확인자의 기록은 남고 인원에는 세지 않는다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([officers[0], officer(2, president, "이학회장", { status: "revoked" })]);
    setAcks(ack(1, "u2", "넘겨받음"));
    renderPage(nextCtx("open"));
    const row = (await screen.findByText("넘겨받음")).closest("li")!;
    expect(row).toHaveTextContent("이학회장 (학회장) · 물러난 임원 · 확인");
    expect(screen.getByText("2027년도 임원 0/1명 확인 완료")).toBeInTheDocument();
  });

  it("겸직은 한 줄에 역할을 함께 보이고 한 명으로 센다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([officers[0], officer(2, president, "김총무", { user_id: "u1" })]);
    setAcks(ack(1, "u1"));
    renderPage(nextCtx("open"));
    expect(await screen.findByText("2027년도 임원 1/1명 확인 완료")).toBeInTheDocument();
    expect(screen.getByText("(총무 · 학회장)")).toBeInTheDocument();
  });

  it("먼저 부른 현황이 나중에 와도 새로 읽은 현황을 덮지 않는다", async () => {
    let late!: (v: { acks: HandoverAck[]; names: Map<string, string> }) => void;
    vi.mocked(listHandoverAcknowledgements).mockReturnValueOnce(new Promise((r) => (late = r)));
    renderPage(nextCtx("open"));
    await waitFor(() => expect(listHandoverAcknowledgements).toHaveBeenCalledOnce());
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue({ acks: [ack(1, "u1")], names });
    await userEvent.click(screen.getByRole("button", { name: "다시 점검" }));
    expect(await screen.findByText("2027년도 임원 1/3명 확인 완료")).toBeInTheDocument();
    await act(async () => late({ acks: [], names }));
    expect(screen.getByText("2027년도 임원 1/3명 확인 완료")).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it("넘겨받은 연도까지 마감되면 기록만 읽는다", async () => {
    byYear([closing({ id: 6, fiscal_year_id: 3, status: "closed", approved_by: "u2", approved_at: "2028-02-28T01:00:00Z" })]);
    vi.mocked(listHandoverAcknowledgements).mockImplementation(async (id) => ({ acks: id === 5 ? [ack(1, "u2")] : [], names }));
    renderPage(nextCtx("closed"));
    const section = await screen.findByRole("region", { name: "직전 연도 인수 확인" });
    expect(await within(section).findByText("2027년도 임원 1/3명 확인 완료")).toBeInTheDocument();
    expect(form()).toBeNull();
  });

  it("올해 마감이 요청 중이면 직전 연도의 금액은 그 아래에 둔다", async () => {
    byYear([closing({ fiscal_year_id: 9 })]);
    renderPage(nextCtx("open"));
    const mine = await screen.findByRole("region", { name: "마감 요청 현황" });
    const last = await screen.findByRole("region", { name: "직전 연도 인수 확인" });
    expect(mine.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("마감 기록 없이 닫힌 연도와 마감되지 않은 직전 연도에는 구역이 없다", async () => {
    setClosings();
    const view = renderPage(nextCtx("open"));
    await screen.findByLabelText("마감 사전 점검");
    await waitFor(() => expect(listClosings).toHaveBeenCalledWith(2));
    expect(screen.queryByRole("region", { name: "직전 연도 인수 확인" })).toBeNull();
    view.unmount();
    byYear();
    renderPage(nextCtx("open", "u1", { years: [y2027("open"), year(2, 2026)] }));
    await screen.findByLabelText("마감 사전 점검");
    expect(screen.queryByRole("region", { name: "직전 연도 인수 확인" })).toBeNull();
  });

  it("확인 창에서 취소하거나 메모가 300자를 넘으면 보내지 않는다(이모지는 1자)", async () => {
    renderPage(nextCtx("open"));
    const note = await screen.findByLabelText("인계 메모");
    await userEvent.click(form()!);
    await answer("취소");
    expect(acknowledgeHandover).not.toHaveBeenCalled();
    fireEvent.change(note, { target: { value: "😀".repeat(300) } });
    expect(screen.getByText("300/300자")).toBeInTheDocument();
    expect(form()).toBeEnabled();
    fireEvent.change(note, { target: { value: "😀".repeat(301) } });
    expect(form()).toBeDisabled();
  });

  it("거절되면 DB 문구를 보이고 다시 읽으며, 적던 메모는 남는다", async () => {
    vi.mocked(acknowledgeHandover).mockRejectedValue(new Error("이미 마감된 연도의 임원은 인계를 확인할 수 없습니다"));
    const ctx = nextCtx("open");
    renderPage(ctx);
    await userEvent.type(await screen.findByLabelText("인계 메모"), "메모");
    await userEvent.click(form()!);
    await answer("인계 확인");
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 마감된 연도의 임원은");
    expect(ctx.reload).toHaveBeenCalled();
    await waitFor(() => expect(listHandoverAcknowledgements).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("인계 메모")).toHaveValue("메모");
  });

  it("확인 중에는 버튼이 잠기고, 확인 뒤 현황을 못 읽어도 폼이 되살아나지 않는다", async () => {
    let finish!: (id: number) => void;
    vi.mocked(acknowledgeHandover).mockReturnValue(new Promise((r) => (finish = r)));
    renderPage(nextCtx("open"));
    await userEvent.click(await screen.findByRole("button", { name: "인계 확인" }));
    await answer("인계 확인");
    expect(form()).toBeDisabled();
    vi.mocked(listHandoverAcknowledgements).mockReturnValue(new Promise(() => {})); // the re-read never answers
    await act(async () => finish(1));
    expect(form()).toBeNull();
  });

  it("현황을 못 읽으면 폼 대신 오류와 다시 시도를 보이고, 마감 화면의 나머지는 그대로다", async () => {
    vi.mocked(listHandoverAcknowledgements).mockRejectedValueOnce(new Error("인계 확인 현황을 불러오지 못했습니다."));
    renderPage(nextCtx("open"));
    const section = await screen.findByRole("region", { name: "직전 연도 인수 확인" });
    expect(await within(section).findByRole("alert")).toHaveTextContent("인계 확인 현황을 불러오지 못했습니다.");
    expect(form()).toBeNull();
    expect(screen.getByRole("button", { name: "마감 요청" })).toBeEnabled();
    await userEvent.click(within(section).getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("button", { name: "인계 확인" })).toBeInTheDocument();
    expect(within(section).queryByRole("alert")).toBeNull();
  });

  it("직전 연도의 마감 기록을 못 읽은 것은 '기록 없음'이 아니라 오류다", async () => {
    vi.mocked(listClosings).mockImplementation(async (id) => {
      if (id === 2) throw new Error("연도 마감 정보를 불러오지 못했습니다.");
      return { closings: [], names };
    });
    renderPage(nextCtx("open"));
    const section = await screen.findByRole("region", { name: "직전 연도 인수 확인" });
    expect(within(section).getByRole("alert")).toHaveTextContent("연도 마감 정보를 불러오지 못했습니다.");
    byYear();
    await userEvent.click(within(section).getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("button", { name: "인계 확인" })).toBeInTheDocument();
  });

  it("연도를 바꾸면 메모·현황이 남지 않고, 늦게 온 이전 연도의 응답과 거절도 새 화면에 닿지 않는다", async () => {
    let late!: (v: { acks: HandoverAck[]; names: Map<string, string> }) => void;
    let refuse!: (e: Error) => void;
    const ctx = nextCtx("open");
    const view = renderPage(ctx);
    await userEvent.type(await screen.findByLabelText("인계 메모"), "2027년의 메모");
    vi.mocked(acknowledgeHandover).mockReturnValue(new Promise((_, rej) => (refuse = rej)));
    await userEvent.click(form()!);
    await answer("인계 확인");
    // 2028 takes over 2027: its confirmations answer late
    const y2028 = year(4, 2028);
    vi.mocked(listClosings).mockImplementation(async (id) => ({
      closings: id === 3 ? [closing({ id: 6, fiscal_year_id: 3, status: "closed" })] : id === 2 ? [prior()] : [],
      names,
    }));
    vi.mocked(listHandoverAcknowledgements).mockImplementation((id) =>
      id === 6 ? new Promise((r) => (late = r)) : Promise.resolve({ acks: [], names }),
    );
    view.rerender(page({ ...ctx, years: [y2028, y2027("closed"), y2026], year: y2028 }));
    expect(screen.queryByRole("region", { name: "직전 연도 인수 확인" })).toBeNull();
    expect(await screen.findByText("인계 확인 현황을 불러오는 중…")).toBeInTheDocument();
    view.rerender(page(ctx)); // back before it answers
    await act(async () => late({ acks: [ack(9, "u1", "2028년의 메모")], names }));
    expect(await screen.findByText("2027년도 임원 0/3명 확인 완료")).toBeInTheDocument();
    expect(screen.queryByText("2028년의 메모")).toBeNull();
    expect(screen.getByLabelText("인계 메모")).toHaveValue("");
    view.rerender(page({ ...ctx, years: [y2028, y2027("closed"), y2026], year: y2028 }));
    await act(async () => refuse(new Error("2027년의 거절")));
    expect(screen.queryByText("2027년의 거절")).toBeNull();
  });
});

describe("인수인계 확인: 마감된 연도", () => {
  const ctx = (userId = "u2") => ctxAs(userId, { year: year(2, 2026, { status: "closed" }), readOnlyReason: "closed" });
  beforeEach(() => {
    setClosings(closing({ status: "closed", approved_by: "u2", approved_at: "2026-12-22T01:00:00Z" }));
  });

  it("확인한 사람의 이름·시각·메모와 총 인원만 보이고, 역할이나 전체 인원은 말하지 않는다", async () => {
    vi.mocked(listHandoverAcknowledgements).mockResolvedValue({
      acks: [ack(1, "u7", "잘 받았습니다"), ack(2, "u8")],
      names: new Map([["u7", "차기총무"], ["u8", "차기학회장"]]),
    });
    renderPage(ctx());
    const section = await screen.findByRole("region", { name: "차기 임원 인수 확인" });
    expect(await within(section).findByText("차기 임원 인수 확인 · 총 2명 확인")).toBeInTheDocument();
    const rows = within(section).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("차기총무 · 2027-03-02 10:00");
    expect(rows[0]).toHaveTextContent("잘 받았습니다");
    expect(section).not.toHaveTextContent(/미확인|\/\d+명|\(총무\)/);
    expect(listHandoverAcknowledgements).toHaveBeenCalledWith(5);
  });

  it("아무도 확인하지 않았거나 현황을 못 읽어도 다음 연도 열기는 막지 않는다", async () => {
    vi.mocked(listHandoverAcknowledgements).mockRejectedValueOnce(new Error("인계 확인 현황을 불러오지 못했습니다."));
    renderPage(ctx());
    const section = await screen.findByRole("region", { name: "차기 임원 인수 확인" });
    expect(await within(section).findByRole("alert")).toHaveTextContent("인계 확인 현황");
    await userEvent.click(within(section).getByRole("button", { name: "다시 시도" }));
    expect(await within(section).findByText(/아직 인계를 확인한 차기 임원이 없습니다/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 준비" }));
    await userEvent.type(await screen.findByLabelText("개시 확인 문구"), "확인했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다음 연도 열기" }));
    expect(openNextFiscalYear).toHaveBeenCalledWith(3);
  });

  it("마감 기록 없이 닫힌 연도에는 현황을 부르지 않는다", async () => {
    setClosings();
    renderPage(ctx());
    expect(await screen.findByText(/마감 이력 없음/)).toBeInTheDocument();
    expect(listHandoverAcknowledgements).not.toHaveBeenCalled();
  });
});
