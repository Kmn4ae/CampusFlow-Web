import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listCategories, myInbox } from "../../lib/db/ledger";
import { listYearOfficers } from "../../lib/db/org";
import { OWN_TITLES, makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { Category, Transaction } from "../../types/ledger";
import InboxPage from "../InboxPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/org");
// The change requests have their own tests (RequestsPanel); here only that the page hosts them
vi.mock("../../components/RequestsPanel", () => ({ default: () => <p>변경 요청 패널</p> }));

const tx = (id: number, summary: string, over: Partial<Transaction> = {}) =>
  ({ id, kind: "expense", category_id: 2, amount: 12000, summary, occurred_on: "2026-04-01", status: "approving", action: "record", replaces_id: null, evidence_path: "u1/evidence/a.jpg", ...over }) as Transaction;
const renderInbox = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <InboxPage ctx={ctx} />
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

  describe("기다린 시간과 기한", () => {
    const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000 - 60_000).toISOString();
    const officers = [
      officer(1, role(1, "총무", { can_confirm: true }), "김총무"),
      officer(2, role(2, "학회장", { can_approve: true }), "이학회장"),
      officer(3, role(3, "부학회장", { can_proxy_approve: true }), "박부학회장"),
    ];
    const line = (name: RegExp) => screen.getByRole("link", { name }).textContent;

    it("확인 대기에는 지난 시간만, 승인 대기에는 기한도 적고, 기한을 넘기면 감사 확인 대상이라고 알린다", async () => {
      vi.mocked(listYearOfficers).mockReset().mockResolvedValue(officers);
      vi.mocked(myInbox).mockResolvedValue([
        tx(1, "밀린 지출", { stage_entered_at: ago(4), author_id: "u9" }),
        tx(2, "학회장이 쓴 지출", { stage_entered_at: ago(3), author_id: "u2" }),
        tx(3, "어제 온 지출", { stage_entered_at: ago(1), author_id: "u9" }),
        tx(4, "확인할 지출", { status: "confirming", stage_entered_at: ago(9), author_id: "u9" }),
      ]);
      renderInbox();
      expect(await screen.findByText("기한 지남 · 감사 확인 대상")).toHaveClass("text-danger");
      expect(line(/밀린 지출/)).toContain("승인 대기4일 경과 · 기한 3일기한 지남 · 감사 확인 대상");
      expect(line(/학회장이 쓴 지출/)).toMatch(/3일 경과 · 기한 3일기한 지남$/); // nobody can audit it
      expect(line(/어제 온 지출/)).toMatch(/승인 대기1일 경과 · 기한 3일$/);
      expect(line(/확인할 지출/)).toMatch(/확인 대기9일 경과$/);
      expect(listYearOfficers).toHaveBeenCalledExactlyOnceWith(2, expect.anything());
      expect(screen.getByText(/승인 대기가 기한을 넘기면 총무·부학회장 두 사람이 감사 확인할 수 있고/)).toBeInTheDocument();
    });

    it("자리는 조직이 정한 역할 이름으로 부른다", async () => {
      vi.mocked(myInbox).mockResolvedValue([tx(1, "지출", { stage_entered_at: ago(1), author_id: "u9" })]);
      renderInbox(makeCtx({ roles: OWN_TITLES }));
      expect(await screen.findByText(/회계·부회장 두 사람이 감사 확인할 수 있고, 감사 확인하면 회장에게 지연 경고가 기록됩니다/)).toBeInTheDocument();
    });

    it("늦은 거래가 없으면 임원을 묻지 않고, 임원을 못 읽으면 기한 지남까지만 말한다", async () => {
      vi.mocked(listYearOfficers).mockReset().mockRejectedValue(new Error("down"));
      vi.mocked(myInbox).mockResolvedValue([tx(4, "확인할 지출", { status: "confirming", stage_entered_at: ago(9) })]);
      const { unmount } = renderInbox();
      await screen.findByText("9일 경과");
      expect(listYearOfficers).not.toHaveBeenCalled();
      expect(screen.queryByText(/승인 대기가 기한을 넘기면/)).toBeNull(); // nothing here has a deadline
      unmount();
      vi.mocked(myInbox).mockResolvedValue([tx(1, "밀린 지출", { stage_entered_at: ago(4) })]);
      renderInbox();
      expect(await screen.findByText("기한 지남")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("연도를 바꾸면 그 연도의 임원을 읽을 때까지 앞 연도의 임원으로 말하지 않는다", async () => {
      vi.mocked(listYearOfficers).mockReset().mockResolvedValueOnce(officers).mockReturnValue(new Promise(() => {}));
      vi.mocked(myInbox).mockImplementation(async (yearId) => [tx(yearId, `${yearId}번 연도 지출`, { stage_entered_at: ago(4), author_id: "u9" })]);
      const page = (ctx = makeCtx()) => <MemoryRouter><InboxPage ctx={ctx} /></MemoryRouter>;
      const { rerender } = render(page());
      expect(await screen.findByText("기한 지남 · 감사 확인 대상")).toBeInTheDocument();
      rerender(page(makeCtx({ year: year(3, 2027) })));
      expect((await screen.findByRole("link", { name: /3번 연도 지출/ })).textContent).toMatch(/기한 지남$/);
      expect(listYearOfficers).toHaveBeenLastCalledWith(3, expect.anything());
    });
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
