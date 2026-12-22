import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicSettlement } from "../../lib/db/publicSettlement";
import type { PublicSettlement } from "../../types/publicSettlement";
import PublicSettlementPage from "../PublicSettlementPage";

vi.mock("../../lib/db/publicSettlement");

const data: PublicSettlement = {
  title: "2026년도 상반기 결산",
  period_starts_on: "2026-03-01",
  period_ends_on: "2026-08-31",
  published_at: "2026-12-20T16:30:00+00:00", // KST 2026-12-21 01:30
  expires_at: "2027-01-31T14:59:59+00:00",
  summary: {
    org_name: "컴퓨터학과", year: 2026, cabinet_name: "도약", period_starts_on: "2026-03-01", period_ends_on: "2026-08-31",
    opening_balance: 100000, period_income: 50000, period_expense: 27000, closing_balance: 123000,
    categories: [
      { kind: "income", name: "학생회비", count: 1, total: 50000 },
      { kind: "expense", name: "식비", count: 2, total: 27000 },
    ],
    events: [{ name: "MT", income: 0, expense: 7000, net: -7000, count: 1 }],
  },
  ledger: [
    { no: 1, date: "2026-04-01", kind: "income", prior_year_correction: false, category: "학생회비", event: "", counterparty: "", summary: "학생회비", income: 50000, expense: 0, balance: 150000 },
    { no: 2, date: "2026-05-01", kind: "expense", prior_year_correction: false, category: "식비", event: "", counterparty: "편의점", summary: "회의 간식", income: 0, expense: 20000, balance: 130000 },
    { no: 3, date: "2026-05-02", kind: "expense", prior_year_correction: true, category: "식비", event: "MT", counterparty: "마트", summary: "MT 장보기", income: 0, expense: 7000, balance: 123000 },
  ],
};

const open = (slug = "abc") =>
  render(
    <MemoryRouter initialEntries={[`/public/settlement/${slug}`]}>
      <Routes>
        <Route path="/public/settlement/:slug" element={<PublicSettlementPage />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(getPublicSettlement).mockReset().mockResolvedValue(data);
});

describe("PublicSettlementPage", () => {
  it("slug로 조회하고 제목·기간·발행일(한국 시각)·기한·요약 카드를 보인다", async () => {
    open("slug-1");
    expect(await screen.findByRole("heading", { level: 1, name: "2026년도 상반기 결산" })).toBeInTheDocument();
    expect(getPublicSettlement).toHaveBeenCalledWith("slug-1");
    expect(screen.getByText(/컴퓨터학과 · 2026년도 · 도약/)).toBeInTheDocument();
    expect(screen.getByText(/기간 2026-03-01 ~ 2026-08-31/)).toBeInTheDocument();
    expect(screen.getByText(/2026-12-21 발행 · 2027-01-31까지 공개/)).toBeInTheDocument();
    for (const [label, won] of [["기초 잔액", "100,000원"], ["기간 수입", "50,000원"], ["기간 지출", "27,000원"], ["기말 잔액", "123,000원"]]) {
      expect(screen.getByText(label).closest("div")).toHaveTextContent(won);
    }
    await waitFor(() => expect(document.title).toBe("2026년도 상반기 결산")); // set in an effect after the first paint
  });

  it("항목·행사 표와 거래 내역(전년도 정정 표시)을 보이고, 행사가 없으면 행사 표를 만들지 않는다", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    const income = screen.getByRole("heading", { name: "수입 항목" }).closest("section")!;
    expect(within(income).getByRole("row", { name: /합계/ })).toHaveTextContent("50,000원");
    expect(screen.getByRole("heading", { name: "행사별" })).toBeInTheDocument();
    expect(screen.getByText("전년도 정정")).toBeInTheDocument();
    expect(screen.getByText("MT 장보기")).toBeInTheDocument();
  });

  it("행사가 없으면 행사별 표가 없다", async () => {
    vi.mocked(getPublicSettlement).mockResolvedValue({ ...data, summary: { ...data.summary, events: [] } });
    open();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("heading", { name: "행사별" })).toBeNull();
  });

  it("없음·폐기·만료(null)는 하나의 문구만 보인다", async () => {
    vi.mocked(getPublicSettlement).mockResolvedValue(null);
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("공개 결산을 찾을 수 없거나 기간이 만료·폐기되었습니다.");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("조회 자체가 실패하면 다른 문구와 다시 시도 버튼, 다시 시도하면 불러온다", async () => {
    vi.mocked(getPublicSettlement).mockRejectedValueOnce(new Error("공개 결산을 불러오지 못했습니다.")).mockResolvedValue(data);
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("잠시 후 다시 시도");
    expect(screen.queryByText(/찾을 수 없거나/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("heading", { level: 1, name: "2026년도 상반기 결산" })).toBeInTheDocument();
  });

  it("항목 필터와 거래처·적요·행사 검색, 건수 표시, 결과 없음", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    const body = () => screen.getAllByRole("table").at(-1)!;
    expect(within(body()).getAllByRole("row")).toHaveLength(4); // 머리글 + 3행
    await userEvent.selectOptions(screen.getByLabelText("항목"), "학생회비");
    expect(within(body()).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText("1건 / 전체 3건")).toBeInTheDocument();
    expect(screen.getByText(/걸러서 인쇄: 항목 학생회비 · 1건 \/ 전체 3건/)).toBeInTheDocument(); // the printout says it is filtered
    await userEvent.selectOptions(screen.getByLabelText("항목"), "");
    await userEvent.type(screen.getByLabelText("검색"), "mt");
    expect(within(body()).getAllByRole("row")).toHaveLength(2); // MT 장보기(행사 MT)
    await userEvent.clear(screen.getByLabelText("검색"));
    await userEvent.type(screen.getByLabelText("검색"), "편의점");
    expect(within(body()).getByText("회의 간식")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("검색"));
    await userEvent.type(screen.getByLabelText("검색"), "zzz");
    expect(screen.getByText("조건에 맞는 거래가 없습니다.")).toBeInTheDocument();
  });

  it("거래 표는 가로 스크롤 영역 안에 있다(모바일)", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getAllByRole("table").at(-1)!.parentElement).toHaveClass("overflow-x-auto");
    for (const t of screen.getAllByRole("table")) expect(t.parentElement).toHaveClass("print:overflow-visible"); // nothing is clipped on paper
  });

  it("열려 있는 동안만 noindex·no-referrer meta를 넣고 닫으면 뺀다", async () => {
    const { unmount } = open();
    await screen.findByRole("heading", { level: 1 });
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex,nofollow");
    expect(document.querySelector('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
    unmount();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.querySelector('meta[name="referrer"]')).toBeNull();
  });

  it("slug가 바뀌면 이전 결과 대신 불러오는 중부터 보인다", async () => {
    vi.mocked(getPublicSettlement).mockImplementation((slug) => (slug === "a" ? Promise.resolve(data) : new Promise(() => {})));
    render(
      <MemoryRouter initialEntries={["/public/settlement/a"]}>
        <Link to="/public/settlement/b">다른 링크</Link>
        <Routes>
          <Route path="/public/settlement/:slug" element={<PublicSettlementPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { level: 1, name: "2026년도 상반기 결산" });
    await userEvent.click(screen.getByRole("link", { name: "다른 링크" }));
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByText(/불러오는 중/)).toBeInTheDocument();
  });
});
