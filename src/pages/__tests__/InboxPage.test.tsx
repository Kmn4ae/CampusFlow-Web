import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countEvidenceNeeded } from "../../lib/db/bank";
import { listCategories, listEvents, myInbox, myRequestInbox } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { ChangeRequest, Transaction } from "../../types/ledger";
import InboxPage from "../InboxPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/bank");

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
  vi.mocked(myRequestInbox).mockReset().mockResolvedValue([]);
  vi.mocked(countEvidenceNeeded).mockReset().mockResolvedValue(0);
  vi.mocked(listCategories).mockReset().mockResolvedValue([]);
  vi.mocked(listEvents).mockReset().mockResolvedValue([]);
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

  it("변경 요청 줄이 /settings#requests 로 연결된다", async () => {
    vi.mocked(myInbox).mockResolvedValue([]);
    vi.mocked(myRequestInbox).mockResolvedValue([
      { id: 3, kind: "event_add", payload: { name: "MT" }, status: "approving" } as unknown as ChangeRequest,
    ]);
    renderInbox();
    expect(await screen.findByRole("link", { name: /행사 추가: MT/ })).toHaveAttribute("href", "/settings#requests");
    expect(myRequestInbox).toHaveBeenCalledWith(2);
    expect(screen.queryByText("처리할 거래가 없습니다.")).not.toBeInTheDocument();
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

  it("증빙 필요 줄이 은행 대조로 연결되고, 그것만 있어도 빈 안내를 보이지 않는다", async () => {
    vi.mocked(myInbox).mockResolvedValue([]);
    vi.mocked(countEvidenceNeeded).mockResolvedValue(2);
    renderInbox();
    expect(await screen.findByRole("link", { name: /짝이 없는 출금 2건/ })).toHaveAttribute("href", "/bank");
    expect(screen.queryByText("처리할 거래가 없습니다.")).not.toBeInTheDocument();
  });

  it("증빙 필요를 못 읽어도 승인 목록은 보인다", async () => {
    vi.mocked(myInbox).mockResolvedValue([tx(7, "MT 간식")]);
    vi.mocked(countEvidenceNeeded).mockRejectedValue(new Error("x"));
    renderInbox();
    expect(await screen.findByRole("link", { name: /MT 간식/ })).toBeInTheDocument();
    expect(screen.queryByText(/짝이 없는 출금/)).not.toBeInTheDocument();
  });
});
