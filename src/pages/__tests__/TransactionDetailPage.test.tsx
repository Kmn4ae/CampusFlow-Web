import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelTransaction, clearDuplicate, listCategories, listEvents, listPaymentLinks, loadFeeData, loadTransactionDetail, myInbox, rejectTransaction, requestVoid,
  signTransaction, studentsByIds, submitTransaction,
} from "../../lib/db/ledger";
import { cached } from "../../lib/db/cache";
import { STATUS_LABELS } from "../../lib/ledgerFormat";
import { listEventLinks, participantsByIds } from "../../lib/db/events";
import { listYearOfficers } from "../../lib/db/org";
import { getRefundLink, listLinkHistory, listTransactionEvidences } from "../../lib/db/refunds";
import { answer, mountConfirm } from "../../test/confirm";
import { OWN_TITLES, makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { FeeData, Signoff, Transaction, TransactionAction, TransactionDetail } from "../../types/ledger";
import { notify } from "../../components/Toast";
import TransactionDetailPage from "../TransactionDetailPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/events");
vi.mock("../../lib/db/org");
vi.mock("../../lib/db/refunds");
vi.mock("../../components/EvidenceView", () => ({ default: ({ path }: { path: string }) => <p>증빙 보기 {path}</p> }));
vi.mock("../../components/Toast");

const tx: Transaction = {
  id: 7, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 2, occurred_on: "2026-04-01", amount: 3000,
  summary: "간식", counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record",
  status: "approving", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null,
  created_at: "2026-04-01T01:00:00+00:00", updated_at: "2026-04-02T03:04:05.123456+00:00", event_id: null,
  evidence_path: "", evidence_hash: "", evidence_fingerprint: "", evidence_total: null, duplicate_suspect: false,
};
const detail = (actions: TransactionAction[], over: Partial<TransactionDetail> = {}): TransactionDetail => ({
  tx, actions, signoffs: [], history: [], revisions: [], names: new Map([["u1", "김철수"]]), isAuthor: false, ...over,
});

function renderPage(ctx = makeCtx()) {
  render(
    <MemoryRouter initialEntries={["/ledger/7"]}>
      <Routes>
        <Route path="/ledger/:id" element={<TransactionDetailPage ctx={ctx} />} />
        <Route path="/ledger/:id/edit" element={<p>수정 화면</p>} />
        <Route path="/ledger/new" element={<p>새 거래 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mountConfirm();
  vi.mocked(listYearOfficers).mockReset().mockResolvedValue([]);
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(getRefundLink).mockResolvedValue(null);
  vi.mocked(listTransactionEvidences).mockResolvedValue([]);
  vi.mocked(listLinkHistory).mockResolvedValue([]);
  vi.mocked(listPaymentLinks).mockResolvedValue([]);
  vi.mocked(listEventLinks).mockResolvedValue([]);
  vi.mocked(participantsByIds).mockResolvedValue([]);
  vi.mocked(studentsByIds).mockResolvedValue([]);
  vi.mocked(listCategories).mockResolvedValue([
    { id: 2, org_id: 1, kind: "expense", name: "행사비", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: false },
  ]);
  vi.mocked(listEvents).mockResolvedValue([{ id: 5, org_id: 1, fiscal_year_id: 2, name: "MT", hidden: false, created_at: "" }]);
  vi.mocked(rejectTransaction).mockResolvedValue();
  vi.mocked(requestVoid).mockResolvedValue(9);
  vi.mocked(signTransaction).mockResolvedValue("approved");
  vi.mocked(cancelTransaction).mockResolvedValue();
});

describe("TransactionDetailPage", () => {
  it("맨 위에 장부 목록으로 돌아가는 링크가 있다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([]));
    renderPage();
    expect(await screen.findByRole("link", { name: "← 장부" })).toHaveAttribute("href", "/ledger");
  });

  it("행사 이름을 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, event_id: 5 } }));
    renderPage();
    expect(await screen.findByText("행사")).toBeInTheDocument();
    expect(screen.getByText("MT")).toBeInTheDocument();
    expect(listEvents).toHaveBeenCalledWith(2);
    expect(screen.getByText("지급처")).toBeInTheDocument();
  });

  it("actions에 있는 버튼만 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve", "edit"]));
    renderPage();
    expect(await screen.findByRole("button", { name: "승인" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수정" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "반려" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("사유")).not.toBeInTheDocument();
  });

  it("감사 확인의 설명은 조직이 정한 역할 이름으로 부른다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue(OWN_TITLES.map((r) => officer(r.id, r, r.name)));
    const late = { ...tx, author_id: "u9", stage_entered_at: "2026-04-02T00:00:00Z" };
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["audit"], { tx: late }));
    renderPage(makeCtx({ roles: OWN_TITLES }));
    expect(await screen.findByText(/^승인 기한을 넘겨 .* 회계·부회장 두 사람이 모두 감사 확인하면 장부에 반영됩니다\.$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "감사 확인" }));
    expect(await answer("취소")).toMatch(/첫 확인 시 회장에게 지연 경고가 기록됩니다\. 회계·부회장 두 사람이 모두 확인하면 장부에 반영됩니다\.$/);
  });

  it("반려·취소 요청은 공백 사유면 비활성이고, 호출 때 불러온 tx 원본을 넘긴다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["reject", "void"]));
    renderPage();
    const reject = await screen.findByRole("button", { name: "반려" });
    const voidBtn = screen.getByRole("button", { name: "취소 요청" });
    await user.type(screen.getByLabelText("사유"), "   ");
    expect(reject).toBeDisabled();
    expect(voidBtn).toBeDisabled();
    await user.type(screen.getByLabelText("사유"), "오류");
    await user.click(reject);
    expect(rejectTransaction).toHaveBeenCalledWith(tx, "   오류");
    expect(notify).toHaveBeenCalledWith("반려했습니다.");
    expect(loadTransactionDetail).toHaveBeenCalledTimes(2);
    await user.type(screen.getByLabelText("사유"), "중복");
    await user.click(screen.getByRole("button", { name: "취소 요청" }));
    await answer("취소 요청");
    expect(requestVoid).toHaveBeenCalledWith(7, "중복");
  });

  it("취소 요청은 어떤 거래를 왜 빼려는지 보이고 묻는다. 닫으면 호출하지 않고 적은 사유는 남는다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["revise", "void"], { tx: { ...tx, status: "approved" } }));
    renderPage();
    await userEvent.type(await screen.findByLabelText("사유"), " 두 번 적었습니다 ");
    const button = screen.getByRole("button", { name: "취소 요청" });
    await userEvent.click(button);
    expect(await answer("닫기")).toBe("이 거래의 취소를 요청할까요?\n2026-04-01 · 3,000원\n간식\n사유: 두 번 적었습니다\n\n승인되면 원본 거래가 장부에서 제외됩니다.");
    expect(requestVoid).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
    expect(screen.getByLabelText("사유")).toHaveValue(" 두 번 적었습니다 ");
  });

  it("감사 확인은 학회장에게 경고가 남는다는 것까지 묻고, 거절하면 서명하지 않는다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["audit", "reject"]));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "감사 확인" }));
    expect(await answer("취소")).toBe(
      "이 거래를 감사 확인할까요?\n2026-04-01 · 3,000원\n간식\n\n기한 초과 거래를 감사 확인하며, 첫 확인 시 학회장에게 지연 경고가 기록됩니다. 총무·부학회장 두 사람이 모두 확인하면 장부에 반영됩니다.",
    );
    expect(signTransaction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "감사 확인" }));
    await answer("감사 확인");
    expect(signTransaction).toHaveBeenCalledWith(tx);
  });

  it.each([
    ["approve", {}, "승인하면 장부에 반영됩니다."],
    ["approve", { replaces_id: 3 }, "승인하면 원본 대신 장부에 반영됩니다."],
    ["approve", { replaces_id: 3, action: "void" }, "승인하면 원본 거래가 장부에서 제외됩니다."],
    ["confirm", {}, "확인하면 승인자에게 넘어갑니다. 따로 승인할 사람이 없으면 바로 장부에 반영됩니다."],
  ] as [TransactionAction, Partial<Transaction>, string][])("%s %o: 버튼 곁에 무엇이 되는지 한 줄로 알리고, 확인 창은 띄우지 않는다", async (action, over, line) => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([action], { tx: { ...tx, ...over } }));
    renderPage();
    const card = await screen.findByRole("region", { name: "이 거래 처리" });
    expect(within(card).getByText(line)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button"));
    await waitFor(() => expect(signTransaction).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("서명할 차례가 아니면 그 안내도 없다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["cancel"]));
    renderPage();
    await screen.findByRole("button", { name: "작성 취소" });
    expect(screen.queryByText(/승인하면|확인하면/)).toBeNull();
  });

  describe("취소 요청·수정본·증빙 없음 표시", () => {
    const VOID = "이 요청이 승인되면 원본 거래가 장부에서 제외됩니다.";
    const open = async (over: Partial<Transaction>, rest: Partial<TransactionDetail> = {}) => {
      cleanup();
      vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, ...over }, ...rest }));
      renderPage();
      await screen.findByText("거래 상세");
    };

    it("취소 요청은 배지와 경고로 알리고, 메모 칸은 취소 사유로 읽힌다. 이미 끝난 요청에는 '승인되면'이 없다", async () => {
      await open({ action: "void", replaces_id: 3, memo: "두 번 적음" });
      expect(screen.getByText("취소 요청")).toHaveClass("text-danger");
      expect(screen.getByText(VOID)).toBeInTheDocument();
      expect(screen.getByText("취소 사유").nextSibling).toHaveTextContent("두 번 적음");
      expect(screen.queryByText("수정본")).toBeNull();
      expect(screen.queryByText("증빙 없음")).toBeNull(); // the request itself never carries one
      for (const status of ["approved", "cancelled"] as const) {
        await open({ action: "void", replaces_id: 3, status });
        expect(screen.queryByText(VOID)).toBeNull();
      }
    });

    it("수정본은 수정본으로, 보통 거래는 아무 배지 없이 보인다", async () => {
      await open({ replaces_id: 3 });
      expect(screen.getByText("수정본")).toHaveClass("text-brand-strong");
      expect(screen.queryByText(VOID)).toBeNull();
      await open({ memo: "메모입니다" });
      expect(screen.queryByText("수정본")).toBeNull();
      expect(screen.queryByText("취소 요청")).toBeNull();
      expect(screen.getByText("메모").nextSibling).toHaveTextContent("메모입니다");
    });

    it("원본 화면의 링크는 취소 요청과 수정본을 나눠 부른다", async () => {
      await open({ status: "approved" }, { revisions: [{ ...tx, id: 9, action: "void" }, { ...tx, id: 8, status: "rejected" }] });
      expect(screen.getByRole("link", { name: "취소 요청 #9 (승인 대기)" })).toHaveAttribute("href", "/ledger/9");
      expect(screen.getByRole("link", { name: "수정본 #8 (반려)" })).toHaveAttribute("href", "/ledger/8");
    });

    it("증빙 없는 일반 지출은 '증빙 없음'이라고 적고, 증빙이 있거나 수입이거나 환불이면 적지 않는다", async () => {
      await open({});
      expect(screen.getByText("증빙 없음")).toBeInTheDocument();
      await open({ evidence_path: "u1/evidence/a.jpg" });
      expect(screen.queryByText("증빙 없음")).toBeNull();
      await open({ kind: "income" });
      expect(screen.queryByText("증빙 없음")).toBeNull();
      vi.mocked(listCategories).mockResolvedValue([{ id: 2, org_id: 1, kind: "expense", name: "환불", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: true }]);
      await open({});
      expect(screen.queryByText("증빙 없음")).toBeNull();
    });

    it("추가 증빙으로만 붙어 있어도 없다고 하지 않는다", async () => {
      vi.mocked(listTransactionEvidences).mockResolvedValue([{ id: 1, org_id: 1, transaction_id: 7, label: "이체확인증", path: "u1/evidence/b.pdf", file_hash: "h", created_at: "" }]);
      await open({});
      expect(screen.queryByText("증빙 없음")).toBeNull();
    });

    it("경고에 적힌 번호와 맞춰 볼 수 있게 거래 번호를 보인다", async () => {
      await open({});
      expect(screen.getByText("거래 번호").nextSibling).toHaveTextContent("#7");
    });
  });

  describe("결재란", () => {
    const NAMES = new Map([["u1", "김작성"], ["u2", "이승인"], ["u3", "박대행"], ["u4", "최확인"]]);
    const since = { created_at: "2026-03-01T00:00:00+00:00" };
    const sign = (step: Signoff["step"], user_id: string, day: number, reason = ""): Signoff => ({ id: day, transaction_id: 7, step, user_id, reason, created_at: `2026-04-0${day}T03:00:00+00:00` });
    const open = async (status: Transaction["status"], signoffs: Signoff[], over: Partial<TransactionDetail> = {}, ctx = makeCtx()) => {
      cleanup();
      vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, status, submitted_at: status === "draft" ? null : "2026-04-01T03:00:00+00:00" }, signoffs, names: NAMES, ...over }));
      renderPage(ctx);
      const list = await screen.findByRole("list", { name: "결재란" });
      await act(async () => {}); // the officers are read after the row
      return within(list).getAllByRole("listitem").map((li) => li.textContent);
    };

    it("칸의 제목은 조직이 정한 역할 이름이고, 빈자리를 대신한 서명에는 누구의 대행인지 적는다", async () => {
      vi.mocked(listYearOfficers).mockResolvedValue([officer(4, OWN_TITLES[0], "", since), officer(3, OWN_TITLES[2], "", since)]);
      const own = makeCtx({ roles: OWN_TITLES });
      expect(await open("approved", [sign("confirm", "u4", 2), sign("approve", "u3", 3)], {}, own)).toEqual([
        "작성김작성2026-04-01", "확인 · 회계최확인2026-04-02", "승인 · 회장박대행부회장 대행2026-04-03",
      ]);
      // the approver left while it waited: the 회계's second signature closed it, and does not read as the 회장's
      expect((await open("approved", [sign("confirm", "u4", 2), sign("confirm", "u4", 3)], {}, own))[2]).toBe("승인 · 회장최확인회계2026-04-03확인으로 확정");
      const second = { ...OWN_TITLES[0], id: 9, name: "부회계", sort_order: 9 }; // two roles may confirm: the box has the title of the first
      vi.mocked(listYearOfficers).mockResolvedValue([officer(4, second, "", since)]);
      expect((await open("approving", [sign("confirm", "u4", 2)], {}, makeCtx({ roles: [...OWN_TITLES, second] })))[1]).toBe("확인 · 회계최확인부회계2026-04-02");
    });

    it("임원 명단을 읽지 못하면 누구의 자리인지 확인하지 못했다고 적고, 읽는 동안에는 아무 말도 하지 않는다", async () => {
      vi.mocked(listYearOfficers).mockRejectedValue(new Error("x"));
      expect((await open("approved", [sign("confirm", "u4", 2), sign("approve", "u3", 3)]))[2]).toBe("승인 · 학회장박대행직책 확인 불가2026-04-03");
      vi.mocked(listYearOfficers).mockReturnValue(new Promise(() => {}));
      expect((await open("approved", [sign("confirm", "u4", 2), sign("approve", "u3", 3)]))[2]).toBe("승인 · 학회장박대행2026-04-03");
    });

    it("아직인 칸, 건너뛴 칸, 반려한 칸, 감사 확인으로 대신한 칸을 서로 다르게 적는다", async () => {
      const { roles: [treasurer, president] } = makeCtx();
      vi.mocked(listYearOfficers).mockResolvedValue([officer(4, treasurer, "", since), officer(2, president, "", since)]);
      const [confirm, approve] = ["확인 · 총무", "승인 · 학회장"];
      const none = "—서명 없음";
      expect(await open("draft", [])).toEqual(["작성김작성제출 전", `${confirm}${none}`, `${approve}${none}`]);
      expect((await open("cancelled", [], { tx: { ...tx, status: "cancelled", submitted_at: null } }))[0]).toBe("작성김작성제출 안 함");
      expect(await open("confirming", [])).toEqual(["작성김작성2026-04-01", `${confirm}대기`, `${approve}${none}`]);
      expect((await open("approving", [])).slice(1)).toEqual([`${confirm}건너뜀`, `${approve}대기`]);
      expect((await open("approving", [sign("confirm", "u4", 2), sign("audit", "u3", 6)])).slice(1)).toEqual([`${confirm}최확인2026-04-02`, `${approve}대기감사 확인박대행2026-04-06`]);
      expect((await open("approved", [sign("confirm", "u4", 2), sign("audit", "u3", 6), sign("audit", "u4", 7)]))[2]).toBe(`${approve}감사 확인박대행2026-04-06최확인2026-04-07`);
      expect((await open("approved", [sign("confirm", "u4", 2), sign("audit", "u3", 6), sign("approve", "u2", 7)]))[2]).toBe(`${approve}이승인2026-04-07감사 확인박대행2026-04-06`);
      expect((await open("approved", [sign("confirm", "u4", 2)])).slice(1)).toEqual([`${confirm}최확인2026-04-02`, `${approve}건너뜀확인으로 확정`]);
      expect((await open("approved", [])).slice(1)).toEqual([`${confirm}기록 없음`, `${approve}기록 없음`]);
      expect((await open("approved", [sign("approve", "u9", 2, "자동 이월")])).slice(1)).toEqual([`${confirm}건너뜀`, `${approve}이름 미등록2026-04-02자동 이월`]); // by last year's officers
      const history = [{ id: 1, table_name: "transactions", row_id: 7, op: "UPDATE" as const, actor: "u4", created_at: "2026-04-02T03:00:00+00:00", old_row: { status: "confirming" }, new_row: { status: "rejected" } }];
      expect((await open("rejected", [sign("reject", "u4", 2, "금액 오류")], { history })).slice(1)).toEqual([`${confirm}반려최확인2026-04-02`, `${approve}${none}`]); // the reason is said once, below
    });
  });

  describe("처리한 뒤 이어서 승인하기", () => {
    const waiting = (...ids: number[]) => ids.map((id) => ({ ...tx, id }));
    const signed = detail([], { tx: { ...tx, status: "approved" } });
    const next = () => screen.queryByRole("link", { name: /다음 승인 건 보기|승인 요청 목록으로/ });
    /** Opens a row that waits for me; once something is done it is read as approved. */
    const open = async (...actions: TransactionAction[]) => {
      vi.mocked(loadTransactionDetail).mockReset().mockResolvedValueOnce(detail(actions)).mockResolvedValue(signed);
      renderPage();
      await screen.findByRole("heading", { name: "이 거래 처리" });
      expect(next()).toBeNull();
    };

    it.each([["confirm", "확인"], ["approve", "승인"], ["audit", "감사 확인"], ["reject", "반려"]] as const)("%s 뒤에는 가장 오래 기다린 다음 거래로 가는 링크와 남은 건수를 보인다", async (action, label) => {
      vi.mocked(myInbox).mockResolvedValue(waiting(31, 7, 32)); // oldest first; this row itself does not count
      await open(action);
      expect(myInbox).not.toHaveBeenCalled();
      if (action === "reject") await userEvent.type(screen.getByLabelText("사유"), "영수증이 다릅니다");
      await userEvent.click(screen.getByRole("button", { name: label }));
      if (action === "audit") await answer("감사 확인");
      const link = await screen.findByRole("link", { name: "다음 승인 건 보기 (2건 남음)" });
      expect(link).toHaveAttribute("href", "/ledger/31");
      expect(myInbox).toHaveBeenCalledExactlyOnceWith(2);
    });

    it("남은 거래가 없거나 읽지 못하면 승인 요청 목록으로 가는 링크를 보인다", async () => {
      for (const answer of [async () => waiting(7), async () => Promise.reject(new Error("down"))]) {
        vi.mocked(myInbox).mockImplementation(answer);
        await open("approve");
        await userEvent.click(screen.getByRole("button", { name: "승인" }));
        expect(await screen.findByRole("link", { name: "승인 요청 목록으로" })).toHaveAttribute("href", "/inbox");
        expect(screen.queryByRole("alert")).toBeNull();
        cleanup();
      }
    });

    it("거절된 승인이나 승인이 아닌 일(제출) 뒤에는 없다", async () => {
      vi.mocked(signTransaction).mockRejectedValueOnce(new Error("이미 처리된 거래입니다"));
      await open("approve");
      await userEvent.click(screen.getByRole("button", { name: "승인" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "승인" })).toBeEnabled());
      cleanup();
      mountConfirm(); // cleanup took the dialog's host along
      vi.mocked(submitTransaction).mockResolvedValue("confirming");
      await open("submit");
      await userEvent.click(screen.getByRole("button", { name: "제출" }));
      await answer("증빙 없이 제출");
      await waitFor(() => expect(submitTransaction).toHaveBeenCalled());
      await act(async () => {});
      expect(myInbox).not.toHaveBeenCalled();
      expect(next()).toBeNull();
    });

    it("다음 거래로 넘어가면 그 링크는 사라지고, 늦게 온 답도 다른 거래 위에 뜨지 않는다", async () => {
      vi.mocked(myInbox).mockResolvedValue(waiting(31, 32));
      await open("approve");
      await userEvent.click(screen.getByRole("button", { name: "승인" }));
      vi.mocked(loadTransactionDetail).mockImplementation(async (id) => detail(["approve"], { tx: { ...tx, id } }));
      await userEvent.click(await screen.findByRole("link", { name: /다음 승인 건 보기/ }));
      expect(await screen.findByText("#31")).toBeInTheDocument();
      expect(next()).toBeNull();
      cleanup();

      let late!: (rows: Transaction[]) => void;
      vi.mocked(myInbox).mockReturnValue(new Promise((r) => (late = r)));
      vi.mocked(loadTransactionDetail).mockImplementation(async (id) => detail(["approve"], { tx: { ...tx, id, replaces_id: id === 7 ? 5 : null } }));
      renderPage();
      await userEvent.click(await screen.findByRole("button", { name: "승인" }));
      await userEvent.click(await screen.findByRole("link", { name: "원본 보기" }));
      expect(await screen.findByText("#5")).toBeInTheDocument();
      await act(async () => late(waiting(31)));
      expect(next()).toBeNull();
    });

    it("누른 버튼이 사라져 초점을 잃었으면 링크가 받고, 다른 곳에 초점이 있으면 빼앗지 않는다", async () => {
      for (const elsewhere of [false, true]) {
        let answerInbox!: (rows: Transaction[]) => void;
        vi.mocked(myInbox).mockReturnValue(new Promise((r) => (answerInbox = r)));
        await open("approve");
        await userEvent.click(screen.getByRole("button", { name: "승인" }));
        await waitFor(() => expect(screen.queryByRole("heading", { name: "이 거래 처리" })).toBeNull());
        expect(document.body).toHaveFocus();
        const back = screen.getByRole("link", { name: "← 장부" });
        if (elsewhere) back.focus();
        await act(async () => answerInbox(waiting(31)));
        expect(elsewhere ? back : next()).toHaveFocus();
        cleanup();
      }
    });

    it("남은 거래를 먼저 읽고 그 뒤에 누른 버튼이 사라져도 링크가 초점을 받는다", async () => {
      let reread!: (d: TransactionDetail) => void;
      vi.mocked(myInbox).mockResolvedValue(waiting(31));
      vi.mocked(loadTransactionDetail).mockReset().mockResolvedValueOnce(detail(["approve"])).mockReturnValue(new Promise((r) => (reread = r)));
      renderPage();
      const button = await screen.findByRole("button", { name: "승인" });
      await userEvent.click(button);
      await screen.findByRole("link", { name: /다음 승인 건 보기/ });
      expect(button).toHaveFocus(); // still there, and it keeps the keyboard
      await act(async () => reread(signed));
      expect(button).not.toBeInTheDocument();
      expect(next()).toHaveFocus();
    });
  });

  describe("수정본과 원본의 차이", () => {
    const section = () => screen.queryByRole("region", { name: "원본과 달라진 점" });
    const open = async (correction: Partial<Transaction>, original: () => Promise<TransactionDetail | null>) => {
      vi.mocked(loadTransactionDetail).mockReset().mockImplementation(async (id) => (id === 7 ? detail(["approve"], { tx: { ...tx, replaces_id: 5, ...correction } }) : original()));
      renderPage();
      await screen.findByRole("button", { name: "승인" });
      await act(async () => {});
    };
    const original = async () => detail([], { tx: { ...tx, id: 5, status: "approved", evidence_path: "u1/evidence/old.jpg" } });

    it("바뀐 항목만 원본 → 수정본으로 보인다", async () => {
      await open({ amount: 3300, event_id: 5, counterparty: "테스트상점" }, original);
      expect(within(section()!).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["행사: 없음 → MT", "금액: 3,000원 → 3,300원", "지급처: 없음 → 테스트상점"]);
      expect(loadTransactionDetail).toHaveBeenCalledWith(5);
    });

    it("견준 항목이 모두 같으면 그렇다고 말한다(증빙만 바꾼 수정본)", async () => {
      await open({ evidence_path: "u1/evidence/new.jpg" }, original);
      expect(section()).toHaveTextContent("날짜·금액·항목·행사·적요·지급처·메모는 원본과 같습니다.");
    });

    it("원본을 읽지 못하거나 볼 수 없으면 조용히 빠지고 화면은 그대로다", async () => {
      for (const missing of [async () => null, async () => Promise.reject(new Error("down"))]) {
        await open({ amount: 3300 }, missing);
        expect(section()).toBeNull();
        expect(screen.queryByText(/불러오지 못했습니다/)).toBeNull();
        expect(screen.getByRole("link", { name: "원본 보기" })).toBeInTheDocument();
        cleanup();
      }
    });

    it("취소 요청과 보통 거래는 원본을 읽지 않는다", async () => {
      for (const over of [{ action: "void" as const }, { replaces_id: null }]) {
        await open(over, original);
        expect(section()).toBeNull();
        expect(loadTransactionDetail).not.toHaveBeenCalledWith(5);
        cleanup();
      }
    });
  });

  describe("결재 차례의 경과와 기한", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const officers = [
      officer(1, role(1, "총무", { can_confirm: true }), "김총무"),
      officer(2, role(2, "학회장", { can_approve: true }), "이학회장"),
      officer(3, role(3, "부학회장", { can_proxy_approve: true }), "박부학회장"),
    ];
    const open = async (over: Partial<Transaction>) => {
      vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, evidence_path: "u1/evidence/a.jpg", ...over } }));
      renderPage();
      const label = await screen.findByText("상태");
      return label.nextElementSibling!;
    };
    beforeEach(() => void vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-24T14:30:00Z")));
    afterEach(() => vi.mocked(Date.now).mockRestore());

    it("승인 대기는 지난 날수와 기한 날짜(한국 시각)를, 확인 대기는 기한이 승인 대기부터라는 것을 적는다", async () => {
      expect(await open({ stage_entered_at: "2026-12-22T14:00:00+00:00" })).toHaveTextContent("승인 대기2일 경과 · 기한 3일 (2026-12-25 23:00까지)");
      expect(screen.queryByText("기한 지남")).toBeNull();
      cleanup();
      expect(await open({ status: "confirming", stage_entered_at: "2026-12-10T14:00:00+00:00" })).toHaveTextContent("확인 대기14일 경과 · 기한 3일은 승인 대기부터 셉니다");
      expect(screen.queryByText("기한 지남")).toBeNull();
      expect(listYearOfficers).not.toHaveBeenCalled();
    });

    it("기한을 넘기면 알리고, 감사할 수 있는 거래면 무엇을 해야 하는지까지 말한다", async () => {
      vi.mocked(listYearOfficers).mockResolvedValue(officers);
      const late = { stage_entered_at: new Date(Date.now() - 3 * DAY).toISOString(), author_id: "u1" };
      expect(await open(late)).toHaveTextContent(/3일 경과 · 기한 3일 .*기한 지남$/);
      expect(await screen.findByText("승인 기한을 넘겨 감사 확인 대상입니다. 총무·부학회장 두 사람이 모두 감사 확인하면 장부에 반영됩니다.")).toBeInTheDocument();
      cleanup();
      expect(await open({ ...late, author_id: "u2" })).toHaveTextContent(/기한 지남$/); // the approver wrote it: nobody can audit
      await act(async () => {});
      expect(screen.queryByText(/감사 확인 대상/)).toBeNull();
    });

    it("결정된 거래와 임시저장에는 없다", async () => {
      for (const status of ["draft", "approved", "rejected"] as const) {
        expect((await open({ status, stage_entered_at: "2026-12-10T14:00:00+00:00" })).textContent).toBe(STATUS_LABELS[status]);
        cleanup();
      }
    });
  });

  it("임시저장한 지출에 증빙이 없으면 제출하기 전에 묻고, 있으면 묻지 않는다", async () => {
    vi.mocked(submitTransaction).mockReset().mockResolvedValue("confirming");
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["submit"], { tx: { ...tx, status: "draft" } }));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "제출" }));
    expect(await answer("취소")).toBe("증빙 사진 없이 제출할까요?\n2026-04-01 · 3,000원\n간식\n\n승인자가 반려하거나 마감 점검에서 경고가 뜰 수 있습니다.");
    expect(submitTransaction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "제출" }));
    await answer("증빙 없이 제출");
    await waitFor(() => expect(submitTransaction).toHaveBeenCalledTimes(1));
    cleanup();
    mountConfirm();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["submit"], { tx: { ...tx, status: "draft", evidence_path: "u1/evidence/a.jpg" } }));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "제출" }));
    await waitFor(() => expect(submitTransaction).toHaveBeenCalledTimes(2));
  });

  it("승인은 updated_at 원본이 든 tx로 서명한다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve"]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "승인" }));
    expect(vi.mocked(signTransaction).mock.calls[0][0].updated_at).toBe("2026-04-02T03:04:05.123456+00:00");
    expect(notify).toHaveBeenCalledWith("승인했습니다.");
  });

  it("작성 취소는 어떤 거래인지 묻고, 닫으면 호출하지 않는다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["cancel"]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "작성 취소" }));
    expect(await answer("닫기")).toBe("거래 작성을 취소할까요?\n2026-04-01 · 3,000원\n간식\n\n취소하면 되돌릴 수 없습니다.");
    expect(cancelTransaction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "작성 취소" }));
    await answer("작성 취소");
    expect(cancelTransaction).toHaveBeenCalledWith(7);
  });

  it("수정 버튼은 수정 화면으로 이동한다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["edit"]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "수정" }));
    expect(screen.getByText("수정 화면")).toBeInTheDocument();
  });

  it("변경 이력은 '이전 → 이후'로, 운영자 변경은 '운영자'로 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(
      detail([], {
        history: [
          {
            id: 1, table_name: "transactions", row_id: 7, op: "UPDATE", actor: null, created_at: "2026-04-03T09:30:00+00:00",
            old_row: { amount: 1000 }, new_row: { amount: 3000 },
          },
        ],
      }),
    );
    renderPage();
    expect(await screen.findByText("금액: 1,000원 → 3,000원")).toBeInTheDocument();
    expect(screen.getByText(/운영자/)).toBeInTheDocument();
  });

  it("UTC 시각은 한국 시각으로 바꿔 보인다(한국 새벽 기록이 전날로 보이지 않는다)", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(
      detail([], {
        tx: { ...tx, prior_year_correction: true, created_at: "2026-04-01T16:30:00+00:00", decided_at: "2026-04-02T15:10:00+00:00" }, // 04-02 01:30 and 04-03 00:10 in Korea
        history: [
          { id: 1, table_name: "transactions", row_id: 7, op: "UPDATE", actor: null, created_at: "2026-04-03T09:30:00+00:00", old_row: { amount: 1000 }, new_row: { amount: 3000 } },
        ],
      }),
    );
    renderPage();
    expect(await screen.findByText("2026-04-03 18:30", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("2026-04-02")).toBeInTheDocument(); // 기록일
    expect(screen.getByText("2026-04-03")).toBeInTheDocument(); // 승인일
  });

  it("선택한 연도의 거래가 아니면 내용·버튼 대신 안내와 목록 링크를 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve"]));
    renderPage(makeCtx({ year: year(1, 2025) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("선택한 조직·연도의 거래가 아닙니다");
    expect(screen.getByRole("link", { name: "장부 목록으로 돌아가기" })).toHaveAttribute("href", "/ledger");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("간식")).not.toBeInTheDocument();
  });

  it("다른 조직의 거래도 같은 안내를 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve"], { tx: { ...tx, org_id: 5 } }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("선택한 조직·연도의 거래가 아닙니다");
  });

  it("읽기 전용 연도에서는 내용만 보이고 쓰기 버튼은 숨긴다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve", "reject"]));
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    expect(await screen.findByText("간식")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("사유")).not.toBeInTheDocument();
  });

  it("없는 거래는 안내를 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(null);
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("거래를 찾을 수 없습니다.");
  });

  it("증빙과 영수증 합계 불일치를 보여준다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(
      detail([], { tx: { ...tx, evidence_path: "u1/evidence/a.jpg", evidence_total: 3500 } }),
    );
    renderPage();
    expect(await screen.findByText("증빙 보기 u1/evidence/a.jpg")).toBeInTheDocument();
    expect(screen.getByText("영수증 합계 3,500원과 거래 금액 3,000원이 다릅니다.")).toBeInTheDocument();
  });

  it("중복 의심이면 안내를 보이고, 작성자만 해제할 수 있다", async () => {
    const suspect = { ...tx, duplicate_suspect: true };
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["reject"], { tx: suspect }));
    renderPage();
    expect(await screen.findByText("작성자가 중복 의심을 해제해야 최종 승인할 수 있습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "중복 의심 해제" })).toBeNull();
  });

  it("중복 의심 해제는 무엇이 달라지는지 묻고, 거절하면 그대로 둔다. 답하면 해제하고 알린다", async () => {
    vi.mocked(clearDuplicate).mockResolvedValue();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["cancel"], { tx: { ...tx, duplicate_suspect: true }, isAuthor: true }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "중복 의심 해제" }));
    expect(await answer("취소")).toBe(
      "중복 의심을 해제할까요?\n2026-04-01 · 3,000원\n간식\n\n장부에 이미 있는 증빙과 같은 증빙입니다. 중복이 아닌 것을 확인했을 때만 해제해 주세요. 해제하면 최종 승인할 수 있고, 해제한 사람은 변경 이력에 남습니다.",
    );
    expect(clearDuplicate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "중복 의심 해제" }));
    await answer("중복 의심 해제");
    expect(clearDuplicate).toHaveBeenCalledWith(expect.objectContaining({ id: 7, updated_at: tx.updated_at }));
    expect(notify).toHaveBeenCalledWith("중복 의심을 해제했습니다.");
  });

  it("'같은 항목·행사로 하나 더'는 새 거래 화면으로 간다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([]));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "같은 항목·행사로 하나 더" }));
    expect(await screen.findByText("새 거래 화면")).toBeInTheDocument();
  });

  it("읽기 전용 연도에서는 '하나 더' 버튼과 해제 체크가 없다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, duplicate_suspect: true }, isAuthor: true }));
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByText("거래 상세");
    expect(screen.queryByRole("button", { name: "같은 항목·행사로 하나 더" })).toBeNull();
    expect(screen.queryByRole("button", { name: "중복 의심 해제" })).toBeNull();
  });

  it("학생회비 거래는 연결된 학생을 보여주고, 명단을 못 읽으면 연결을 부르지 않는다(0행을 '없음'으로 보이지 않게)", async () => {
    vi.mocked(listCategories).mockResolvedValue([
      { id: 4, org_id: 1, kind: "income", name: "학생회비", sort_order: 1, hidden: false, created_at: "", student_fee: true, event_fee: false, student_refund: false },
    ]);
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, kind: "income", category_id: 4, amount: 500000 } }));
    vi.mocked(listPaymentLinks).mockResolvedValue([
      { id: 1, org_id: 1, student_id: 3, source: "ledger", transaction_id: 7, amount: 300000, basis: null, request_id: null, created_at: "" },
    ]);
    vi.mocked(studentsByIds).mockResolvedValue([
      { id: 3, org_id: 1, student_no: "2026000003", name: "박마바", status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular" },
    ]);
    renderPage();
    expect(await screen.findByText("2026000003 박마바")).toBeInTheDocument();
    expect(screen.getByText(/합계 300,000원 · 미연결 200,000원/)).toBeInTheDocument();
    cleanup();
    vi.mocked(listPaymentLinks).mockClear();
    renderPage(makeCtx({ canReadRoster: false }));
    await screen.findByText("간식");
    expect(screen.queryByText("연결된 학생")).not.toBeInTheDocument();
    expect(listPaymentLinks).not.toHaveBeenCalled();
  });

  it("행사 참가비 거래는 연결된 참가자(학생은 학번·이름, 교수·외부는 이름)와 금액을 보여주고, 명단을 못 읽으면 부르지 않는다", async () => {
    vi.mocked(listCategories).mockResolvedValue([
      { id: 5, org_id: 1, kind: "income", name: "행사 참가비", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: true, student_refund: false },
    ]);
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, kind: "income", category_id: 5, event_id: 5, amount: 50000 } }));
    vi.mocked(listEventLinks).mockResolvedValue([
      { id: 1, org_id: 1, participant_id: 10, transaction_id: 7, amount: 20000, created_at: "" },
      { id: 2, org_id: 1, participant_id: 11, transaction_id: 7, amount: 15000, created_at: "" },
    ]);
    vi.mocked(participantsByIds).mockResolvedValue([
      { id: 10, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "student", student_id: 3, name: null, created_at: "" },
      { id: 11, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "faculty", student_id: null, name: "김교수", created_at: "" },
    ]);
    vi.mocked(studentsByIds).mockResolvedValue([
      { id: 3, org_id: 1, student_no: "2026000003", name: "박마바", status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular" },
    ]);
    renderPage();
    expect(await screen.findByText("2026000003 박마바")).toBeInTheDocument();
    expect(screen.getByText("김교수")).toBeInTheDocument();
    expect(screen.getByText(/합계 35,000원 · 미연결 15,000원/)).toBeInTheDocument();
    cleanup();
    vi.mocked(listEventLinks).mockClear();
    renderPage(makeCtx({ canReadRoster: false }));
    await screen.findByText("간식");
    expect(screen.queryByText("연결된 참가자")).not.toBeInTheDocument();
    expect(listEventLinks).not.toHaveBeenCalled();
  });

  it("취소 요청(void) 행에는 참가자 구역을 보이지 않는다", async () => {
    vi.mocked(listCategories).mockResolvedValue([
      { id: 5, org_id: 1, kind: "income", name: "행사 참가비", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: true, student_refund: false },
    ]);
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...tx, kind: "income", category_id: 5, action: "void" } }));
    renderPage();
    await screen.findByText("거래 상세");
    expect(screen.queryByText("연결된 참가자")).not.toBeInTheDocument();
  });

  describe("학생 환불 (5-2)", () => {
    const refundTx = { ...tx, category_id: 8, amount: 150000, status: "approved" as const };
    const link = {
      id: 1, org_id: 1, fiscal_year_id: 2, student_id: 3, transaction_id: 7, policy_id: 5, reason: "transferred_out" as const,
      consumed_semesters: 2, deducted_items: [{ name: "과잠", qty: 1, unit_cost: 50000 }], applied_rate: 0.5, calculated_amount: 125000,
      applied_rule_snapshot: { applied_rate: 0.5, reason: "학과 합의" }, created_at: "",
    };
    beforeEach(() => {
      vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: refundTx }));
      vi.mocked(getRefundLink).mockResolvedValue(link);
      vi.mocked(studentsByIds).mockResolvedValue([
        { id: 3, org_id: 1, student_no: "2026000003", name: "박마바", status: "transferred_out", cohort: 2026, created_at: "", updated_at: "", entry_type: "transfer" },
      ]);
      vi.mocked(listTransactionEvidences).mockResolvedValue([
        { id: 1, org_id: 1, transaction_id: 7, label: "학적변동확인서", path: "u1/evidence/a.pdf", file_hash: "h", created_at: "" },
      ]);
      vi.mocked(listLinkHistory).mockResolvedValue([
        { id: 90, org_id: 1, table_name: "student_refunds", row_id: 1, op: "INSERT", actor: "u1", old_row: null, new_row: { reason: "transferred_out", applied_rate: 0.5, calculated_amount: 125000, transaction_id: 7 }, created_at: "2026-04-01T02:00:00Z" },
      ] as never);
    });

    it("환불 학생·사유·학기·환불율·뺀 물품·계산 금액과 실제 지급액, 조정 사유, 추가 증빙, 연결 이력을 보여 준다", async () => {
      renderPage();
      const section = await screen.findByLabelText("학생 환불");
      expect(section).toHaveTextContent("2026000003 박마바 (편입)");
      expect(section).toHaveTextContent("전출·전과");
      expect(section).toHaveTextContent("50%");
      expect(section).toHaveTextContent("과잠 1개(50,000원)");
      expect(section).toHaveTextContent("계산 금액125,000원");
      expect(section).toHaveTextContent("실제 지급150,000원");
      expect(section).toHaveTextContent("조정 사유학과 합의");
      expect(screen.getByText("학적변동확인서")).toBeInTheDocument();
      expect(screen.getByText("증빙 보기 u1/evidence/a.pdf")).toBeInTheDocument();
      expect(screen.getByText(/환불 연결 붙임: 전출·전과 · 환불율 50% · 계산 금액 125,000원/)).toBeInTheDocument();
    });

    it("지급액이 계산 금액과 같으면 조정 사유 줄이 없다", async () => {
      vi.mocked(loadTransactionDetail).mockResolvedValue(detail([], { tx: { ...refundTx, amount: 125000 } }));
      renderPage();
      const section = await screen.findByLabelText("학생 환불");
      expect(section).not.toHaveTextContent("조정 사유");
    });

    it("명단을 읽을 수 없으면 환불·추가 증빙·연결 이력을 조회하지 않는다", async () => {
      renderPage(makeCtx({ canReadRoster: false }));
      await screen.findByText("간식");
      expect(screen.queryByLabelText("학생 환불")).not.toBeInTheDocument();
      expect(getRefundLink).not.toHaveBeenCalled();
      expect(listTransactionEvidences).not.toHaveBeenCalled();
      expect(listLinkHistory).not.toHaveBeenCalled();
    });

    it("환불 정보를 읽지 못하면 그 부분만 오류를 보이고 거래는 그대로 보인다", async () => {
      vi.mocked(getRefundLink).mockRejectedValue(new Error("x"));
      renderPage();
      expect(await screen.findByText("환불 정보를 불러오지 못했습니다.")).toBeInTheDocument();
      expect(screen.getByText("간식")).toBeInTheDocument();
      expect(screen.queryByLabelText("학생 환불")).not.toBeInTheDocument();
    });

    const refunds = (...rows: [number, number, FeeData["openRefunds"][number]["status"]][]): FeeData => ({
      students: [], fees: [], payments: [], entries: [], refundEntries: [],
      refunds: rows.map(([transaction_id, student_id]) => ({ transaction_id, student_id }) as FeeData["refunds"][number]),
      openRefunds: rows.map(([id, , status]) => ({ id, amount: 30000, status, replaces_id: null })),
    });

    describe("검토하는 임원이 보는 다른 환불", () => {
      const warned = () => within(screen.getByLabelText("학생 환불")).queryByRole("status");
      const open = async (over: Partial<Transaction>, ctx = makeCtx({ userId: "u2" })) => {
        vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve", "reject"], { tx: { ...refundTx, ...over } }));
        renderPage(ctx);
        await screen.findByRole("heading", { name: "이 거래 처리" });
        await act(async () => {});
      };
      beforeEach(() => void vi.mocked(loadFeeData).mockReset().mockResolvedValue(refunds([7, 3, "approving"], [41, 3, "confirming"], [42, 3, "rejected"], [43, 9, "approving"])));

      it("승인·확인을 기다리는 환불이면 같은 학생의 대기·반려 환불을 본문에 알린다(자신과 다른 학생의 것은 빼고)", async () => {
        for (const status of ["approving", "confirming"] as const) {
          await open({ status });
          expect(warned()).toHaveTextContent(
            "승인 대기 중인 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 반려된 환불 1건 (총 30,000원)도 있습니다. 거래 번호: #41, #42",
          );
          expect(warned()).toHaveClass("text-warning");
          cleanup();
        }
      });

      it("다른 환불이 없으면 조용하고, 읽지 못하면 확인하지 못했다고 말하며 거래는 그대로 보인다", async () => {
        vi.mocked(loadFeeData).mockResolvedValue(refunds([7, 3, "approving"], [43, 9, "approving"]));
        await open({ status: "approving" });
        expect(warned()).toBeNull();
        cleanup();
        vi.mocked(loadFeeData).mockRejectedValue(new Error("down"));
        await open({ status: "approving" });
        expect(warned()).toHaveTextContent("이 학생의 다른 환불이 있는지 확인하지 못했습니다.");
        expect(screen.getByRole("button", { name: "승인" })).toBeEnabled();
      });

      it("이미 결정된 환불·취소 요청과 명단을 읽을 수 없는 사람에게는 읽지도 않는다", async () => {
        await open({ status: "approved" });
        cleanup();
        await open({ status: "approving", action: "void" });
        cleanup();
        await open({ status: "approving" }, makeCtx({ userId: "u2", canReadRoster: false }));
        expect(loadFeeData).not.toHaveBeenCalled();
      });

      it("다른 거래로 넘어가면 앞 거래의 경고가 남지 않는다", async () => {
        await open({ status: "approving" });
        expect(warned()).not.toBeNull();
        cleanup();
        vi.mocked(loadTransactionDetail).mockImplementation(async (id) => detail([], { tx: { ...refundTx, id, status: "approving", replaces_id: id === 7 ? 41 : null } }));
        vi.mocked(loadFeeData).mockResolvedValueOnce(refunds([41, 3, "approving"])).mockReturnValue(new Promise(() => {}));
        renderPage();
        const original = await screen.findByRole("link", { name: "원본 보기" });
        await waitFor(() => expect(warned()).not.toBeNull());
        await userEvent.click(original);
        await waitFor(() => expect(screen.queryByRole("link", { name: "원본 보기" })).toBeNull());
        await screen.findByLabelText("학생 환불");
        expect(warned()).toBeNull();
      });
    });

    describe("임시저장한 환불의 제출", () => {
      const open = async () => {
        renderPage();
        return screen.findByRole("button", { name: "제출" });
      };
      beforeEach(() => {
        vi.mocked(listCategories).mockResolvedValue([
          { id: 8, org_id: 1, kind: "expense", name: "환불", sort_order: 1, hidden: false, created_at: "", student_fee: false, event_fee: false, student_refund: true },
        ]);
        vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["submit"], { tx: { ...refundTx, status: "draft" }, isAuthor: true }));
        vi.mocked(submitTransaction).mockReset().mockResolvedValue("confirming");
        vi.mocked(loadFeeData).mockReset().mockResolvedValue(refunds([7, 3, "draft"])); // only this row
      });

      it("같은 학생의 다른 환불이 대기 중이면 누른 순간 읽어 묻고, 거절하면 제출하지 않는다", async () => {
        let stored = refunds([7, 3, "draft"]);
        vi.mocked(loadFeeData).mockImplementation(() => cached("fee", async () => stored)); // as in the app: an answer is kept for 3 seconds
        const submit = await open();
        expect(loadFeeData).not.toHaveBeenCalled(); // read when pressed, not when opened
        await loadFeeData(1); // the menu's badges, a moment before
        stored = refunds([7, 3, "draft"], [41, 3, "approving"]);
        await userEvent.click(submit);
        expect(await answer("취소")).toBe(
          "이 환불을 제출할까요?\n2026-04-01 · 150,000원\n간식\n\n승인 대기 중인 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 거래 번호: #41",
        );
        expect(submitTransaction).not.toHaveBeenCalled();
        expect(submit).toBeEnabled();
        expect(submit).toHaveFocus();
        await userEvent.click(submit);
        await answer("그래도 제출");
        await waitFor(() => expect(submitTransaction).toHaveBeenCalledWith(7));
      });

      it("다른 환불이 없으면(자신뿐이거나 다른 학생의 것이면) 묻지 않고 제출한다", async () => {
        vi.mocked(loadFeeData).mockResolvedValue(refunds([7, 3, "draft"], [41, 9, "approving"]));
        await userEvent.click(await open());
        await waitFor(() => expect(submitTransaction).toHaveBeenCalledWith(7));
        expect(screen.queryByRole("alertdialog")).toBeNull();
      });

      it("읽지 못하면(대기 환불이든 이 환불의 학생이든) 확인하지 못했다고 묻는다", async () => {
        vi.mocked(loadFeeData).mockRejectedValue(new Error("down"));
        await userEvent.click(await open());
        expect(await answer("취소")).toContain("다른 환불이 있는지 확인하지 못했습니다.");
        cleanup();
        mountConfirm();
        vi.mocked(getRefundLink).mockRejectedValue(new Error("down"));
        vi.mocked(loadFeeData).mockClear();
        await userEvent.click(await open());
        expect(await answer("취소")).toContain("다른 환불이 있는지 확인하지 못했습니다.");
        expect(loadFeeData).not.toHaveBeenCalled(); // whose refund it is is not known
        expect(submitTransaction).not.toHaveBeenCalled();
      });

      it("읽는 동안 두 번 눌러도 한 번만 제출하고, 그 사이 화면을 떠나면 묻지도 제출하지도 않는다", async () => {
        let read!: (d: FeeData) => void;
        vi.mocked(loadFeeData).mockImplementation(() => new Promise((r) => (read = r)));
        const submit = await open();
        await userEvent.click(submit);
        expect(submit).toBeDisabled();
        await userEvent.click(submit);
        await act(async () => read(refunds([7, 3, "draft"])));
        await waitFor(() => expect(submitTransaction).toHaveBeenCalledTimes(1));
        cleanup();
        mountConfirm();
        vi.mocked(submitTransaction).mockClear();
        await userEvent.click(await open());
        await userEvent.click(screen.getByRole("link", { name: "← 장부" }));
        await act(async () => read(refunds([7, 3, "draft"], [41, 3, "approving"])));
        expect(screen.queryByRole("alertdialog")).toBeNull();
        expect(submitTransaction).not.toHaveBeenCalled();
      });
    });
  });

  it("이 거래를 처리하는 버튼과 이어서 하는 작업을 나누고, 사유가 어디에 필요한지 알린다", async () => {
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve", "reject", "revise"]));
    renderPage();
    const state = await screen.findByRole("region", { name: "이 거래 처리" });
    const next = screen.getByRole("region", { name: "이어서 하는 작업" });
    expect(within(state).getByRole("button", { name: "반려" })).toHaveClass("bg-danger");
    expect(within(state).getByRole("button", { name: "승인" })).toBeEnabled(); // approving needs no reason
    expect(within(next).getByRole("button", { name: "수정 요청" })).toBeInTheDocument();
    expect(within(next).getByRole("button", { name: "같은 항목·행사로 하나 더" })).toBeInTheDocument();
    expect(screen.getByLabelText("사유")).toHaveAccessibleDescription("반려할 때만 필요합니다. 사유를 적어야 반려할 수 있습니다.");
  });

  it("반려된 거래는 '제출'이 아니라 '수정'이 주 버튼이다", async () => {
    const d = detail(["edit", "submit", "cancel"]);
    vi.mocked(loadTransactionDetail).mockResolvedValue({ ...d, tx: { ...d.tx, status: "rejected", rejected_reason: "금액 오류" } });
    renderPage();
    const state = await screen.findByRole("region", { name: "이 거래 처리" });
    expect(within(state).getByRole("button", { name: "수정" })).toHaveClass("bg-brand-strong");
    expect(within(state).getByRole("button", { name: "제출" })).not.toHaveClass("bg-brand-strong");
  });
});
