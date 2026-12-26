import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listCategories, myInbox } from "../../lib/db/ledger";
import { makeCtx } from "../../test/orgFixtures";
import type { Category, Transaction } from "../../types/ledger";
import InboxPage from "../InboxPage";

vi.mock("../../lib/db/ledger");
// The change requests have their own tests (RequestsPanel); here only that the page hosts them
vi.mock("../../components/RequestsPanel", () => ({ default: () => <p>변경 요청 패널</p> }));

const tx = (id: number, summary: string, over: Partial<Transaction> = {}) =>
  ({ id, kind: "expense", category_id: 2, amount: 12000, summary, occurred_on: "2026-04-01", status: "approving", action: "record", replaces_id: null, evidence_path: "u1/evidence/a.jpg", ...over }) as Transaction;
const renderInbox = () =>
  render(
    <MemoryRouter>
      <InboxPage ctx={makeCtx()} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(myInbox).mockReset();
  vi.mocked(listCategories).mockReset().mockResolvedValue([{ id: 2, student_refund: false }, { id: 8, student_refund: true }] as Category[]);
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

  it("취소 요청·수정본·증빙 없음을 보통 거래와 구별해 보여 준다", async () => {
    vi.mocked(myInbox).mockResolvedValue([
      tx(1, "보통 지출"),
      tx(2, "없애 달라는 지출", { action: "void", replaces_id: 90, evidence_path: "" }),
      tx(3, "고친 지출", { replaces_id: 91 }),
      tx(4, "영수증 없는 지출", { evidence_path: "" }),
      tx(5, "환불", { category_id: 8, evidence_path: "" }), // its documents are kept elsewhere, and are always there
      tx(6, "후원금", { kind: "income", evidence_path: "" }),
    ]);
    renderInbox();
    await screen.findByText("증빙 없음");
    const badges = (name: RegExp) => [...screen.getByRole("link", { name }).querySelectorAll(".rounded-full")].map((b) => b.textContent);
    expect(badges(/보통 지출/)).toEqual(["승인 대기"]);
    expect(badges(/없애 달라는 지출/)).toEqual(["취소 요청", "승인 대기"]); // not 수정본 too, though it has an original
    expect(badges(/고친 지출/)).toEqual(["수정본", "승인 대기"]);
    expect(badges(/영수증 없는 지출/)).toEqual(["증빙 없음", "승인 대기"]);
    expect(badges(/환불/)).toEqual(["승인 대기"]);
    expect(badges(/후원금/)).toEqual(["승인 대기"]);
    expect(screen.getByText("취소 요청")).toHaveClass("text-danger");
  });

  it("항목을 읽지 못하면 환불인지 알 수 없으므로 증빙 없음을 붙이지 않고, 목록은 그대로 보인다", async () => {
    vi.mocked(listCategories).mockRejectedValue(new Error("down"));
    vi.mocked(myInbox).mockResolvedValue([tx(5, "환불", { category_id: 8, evidence_path: "" }), tx(2, "없애 달라는 지출", { action: "void", replaces_id: 90 })]);
    renderInbox();
    expect(await screen.findByText("취소 요청")).toBeInTheDocument();
    expect(screen.queryByText("증빙 없음")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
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
