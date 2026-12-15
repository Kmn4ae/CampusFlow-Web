import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { myInbox } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { Transaction } from "../../types/ledger";
import InboxPage from "../InboxPage";

vi.mock("../../lib/db/ledger");
// The change requests have their own tests (RequestsPanel); here only that the page hosts them
vi.mock("../../components/RequestsPanel", () => ({ default: () => <p>변경 요청 패널</p> }));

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
  it("제목은 승인 요청이고, 거래 목록 아래에 변경 요청을 같이 보여준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([]);
    renderInbox();
    expect(screen.getByRole("heading", { name: "승인 요청" })).toBeInTheDocument();
    expect(await screen.findByText("처리할 거래가 없습니다.")).toBeInTheDocument();
    expect(screen.getByText("변경 요청 패널")).toBeInTheDocument();
  });

  it("거래 행이 /ledger/:id 로 연결된다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(7, "MT 간식"), tx(8, "포스터 인쇄")]);
    renderInbox();
    expect(await screen.findByRole("link", { name: /MT 간식/ })).toHaveAttribute("href", "/ledger/7");
    expect(screen.getByRole("link", { name: /포스터 인쇄/ })).toHaveAttribute("href", "/ledger/8");
    expect(screen.getAllByText("승인 대기")).toHaveLength(2);
    expect(myInbox).toHaveBeenCalledWith(2);
  });

  it("거래 조회 실패 시 오류 문구를 보여주고 변경 요청은 그대로 둔다", async () => {
    vi.mocked(myInbox).mockImplementation(() => Promise.reject(new Error("승인 요청 조회 실패")));
    renderInbox();
    expect(await screen.findByRole("alert")).toHaveTextContent("승인 요청 조회 실패");
    expect(screen.getByText("변경 요청 패널")).toBeInTheDocument();
  });

  it("증빙 필요 줄과 /settings#requests 링크는 더 이상 없다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(7, "MT 간식")]);
    renderInbox();
    await screen.findByRole("link", { name: /MT 간식/ });
    expect(screen.queryByText(/짝이 없는 출금/)).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/settings#requests"]')).toBeNull();
  });
});
