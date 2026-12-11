import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listLedgerEntries, myInbox, myRequestInbox } from "../../lib/db/ledger";
import type { ChangeRequest, Transaction } from "../../types/ledger";
import { makeCtx } from "../../test/orgFixtures";
import DashboardPage from "../DashboardPage";

vi.mock("../../lib/db/ledger");

const tx = (id: number, kind: Transaction["kind"], amount: number) => ({ id, kind, amount }) as Transaction;
const renderDash = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <DashboardPage ctx={ctx} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(listLedgerEntries).mockReset().mockResolvedValue([]);
  vi.mocked(myInbox).mockReset().mockResolvedValue([]);
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
});

describe("DashboardPage", () => {
  it("잔액 카드와 승인함 대기 건수 링크를 보여준다", async () => {
    vi.mocked(listLedgerEntries).mockResolvedValue([tx(1, "carryover", 1000), tx(2, "income", 500), tx(3, "expense", 200)]);
    vi.mocked(myInbox).mockResolvedValue([tx(4, "expense", 1), tx(5, "expense", 1)]);
    renderDash();
    expect(await screen.findByText("1,300원")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "승인함 대기 2건" })).toHaveAttribute("href", "/inbox");
    expect(listLedgerEntries).toHaveBeenCalledWith(2);
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("승인함 건수는 거래와 변경 요청의 합이다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(4, "expense", 1)]);
    vi.mocked(myRequestInbox).mockResolvedValue([{ id: 1 } as ChangeRequest, { id: 2 } as ChangeRequest]);
    renderDash();
    expect(await screen.findByRole("link", { name: "승인함 대기 3건" })).toBeInTheDocument();
  });

  it("장부 조회가 실패해도 기존 내용은 유지하고 안내만 보여준다", async () => {
    vi.mocked(listLedgerEntries).mockImplementation(() => Promise.reject(new Error("boom")));
    renderDash();
    expect(await screen.findByRole("alert")).toHaveTextContent("장부 정보를 불러오지 못했습니다.");
    expect(screen.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /승인함/ })).toBeNull();
  });

  it("조직·연도·기간·상태·내 역할을 보여준다", () => {
    renderDash();
    expect(screen.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(screen.getByText("2026년도 · 도약")).toBeInTheDocument();
    expect(screen.getByText("2026-03-01 ~ 2027-02-28")).toBeInTheDocument();
    expect(screen.getByText("진행 중")).toBeInTheDocument();
    expect(screen.getByText("확인")).toBeInTheDocument();
  });

  it("역할이 없으면 안내하고 읽기 전용 사유를 배지로 보여준다", () => {
    renderDash(makeCtx({ myRoles: [], readOnlyReason: "closed" }));
    expect(screen.getByText(/이 연도에 맡은 역할이 없습니다/)).toBeInTheDocument();
    expect(screen.getByText("마감됨")).toBeInTheDocument();
  });
});
