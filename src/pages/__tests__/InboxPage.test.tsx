import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { myInbox } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { Transaction } from "../../types/ledger";
import InboxPage from "../InboxPage";

vi.mock("../../lib/db/ledger");

const tx = (id: number, summary: string) =>
  ({ id, kind: "expense", amount: 12000, summary, occurred_on: "2026-04-01", status: "approving" }) as Transaction;
const renderInbox = () =>
  render(
    <MemoryRouter>
      <InboxPage ctx={makeCtx()} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(myInbox).mockReset();
});

describe("InboxPage", () => {
  it("행이 /ledger/:id 로 연결된다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(7, "MT 간식"), tx(8, "포스터 인쇄")]);
    renderInbox();
    expect(await screen.findByRole("link", { name: /MT 간식/ })).toHaveAttribute("href", "/ledger/7");
    expect(screen.getByRole("link", { name: /포스터 인쇄/ })).toHaveAttribute("href", "/ledger/8");
    expect(screen.getAllByText("승인 대기")).toHaveLength(2);
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("비어 있으면 안내한다", async () => {
    vi.mocked(myInbox).mockResolvedValue([]);
    renderInbox();
    expect(await screen.findByText("처리할 거래가 없습니다.")).toBeInTheDocument();
  });

  it("조회 실패 시 오류 문구를 보여준다", async () => {
    vi.mocked(myInbox).mockImplementation(() => Promise.reject(new Error("승인함 조회 실패")));
    renderInbox();
    expect(await screen.findByRole("alert")).toHaveTextContent("승인함 조회 실패");
  });
});
