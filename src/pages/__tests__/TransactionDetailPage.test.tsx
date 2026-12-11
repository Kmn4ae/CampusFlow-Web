import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelTransaction, listCategories, listEvents, loadTransactionDetail, rejectTransaction, requestVoid, signTransaction,
} from "../../lib/db/ledger";
import { makeCtx, year } from "../../test/orgFixtures";
import type { Transaction, TransactionAction, TransactionDetail } from "../../types/ledger";
import { notify } from "../../components/Toast";
import TransactionDetailPage from "../TransactionDetailPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../components/Toast");

const tx: Transaction = {
  id: 7, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 2, occurred_on: "2026-04-01", amount: 3000,
  summary: "간식", counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record",
  status: "approving", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null,
  created_at: "2026-04-01T01:00:00+00:00", updated_at: "2026-04-02T03:04:05.123456+00:00", event_id: null,
};
const detail = (actions: TransactionAction[], over: Partial<TransactionDetail> = {}): TransactionDetail => ({
  tx, actions, signoffs: [], history: [], revisions: [], names: new Map([["u1", "김철수"]]), ...over,
});

function renderPage(ctx = makeCtx()) {
  render(
    <MemoryRouter initialEntries={["/ledger/7"]}>
      <Routes>
        <Route path="/ledger/:id" element={<TransactionDetailPage ctx={ctx} />} />
        <Route path="/ledger/:id/edit" element={<p>수정 화면</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(listCategories).mockResolvedValue([
    { id: 2, org_id: 1, kind: "expense", name: "행사비", sort_order: 1, hidden: false, created_at: "" },
  ]);
  vi.mocked(listEvents).mockResolvedValue([{ id: 5, org_id: 1, fiscal_year_id: 2, name: "MT", hidden: false, created_at: "" }]);
  vi.mocked(rejectTransaction).mockResolvedValue();
  vi.mocked(requestVoid).mockResolvedValue(9);
  vi.mocked(signTransaction).mockResolvedValue("approved");
  vi.mocked(cancelTransaction).mockResolvedValue();
});

describe("TransactionDetailPage", () => {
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
    expect(requestVoid).toHaveBeenCalledWith(7, "중복");
  });

  it("승인은 updated_at 원본이 든 tx로 서명한다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["approve"]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "승인" }));
    expect(vi.mocked(signTransaction).mock.calls[0][0].updated_at).toBe("2026-04-02T03:04:05.123456+00:00");
    expect(notify).toHaveBeenCalledWith("승인했습니다.");
  });

  it("작성 취소는 confirm을 묻고 거절하면 호출하지 않는다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadTransactionDetail).mockResolvedValue(detail(["cancel"]));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "작성 취소" }));
    expect(confirm).toHaveBeenCalled();
    expect(cancelTransaction).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "작성 취소" }));
    expect(cancelTransaction).toHaveBeenCalledWith(7);
    confirm.mockRestore();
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
});
