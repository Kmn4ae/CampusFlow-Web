import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { SettlementReport } from "../../../types/settlement";
import ReportSheet from "../ReportSheet";

const base: SettlementReport = {
  orgName: "컴퓨터공학과 학생회",
  year: 2026,
  cabinetName: "다온 집행부",
  period: { from: "2026-03-01", to: "2026-06-30" },
  opening: 100000,
  periodIncome: 500000,
  periodExpense: 200000,
  closing: 400000,
  rows: [
    {
      id: 1, occurred_on: "2026-03-02", kind: "income", category: "학생회비", event: "",
      counterparty: "", summary: "학생회비", income: 500000, expense: 0, balance: 600000,
      prior_year_correction: false,
    },
    {
      id: 2, occurred_on: "2026-04-10", kind: "expense", category: "회의비", event: "MT",
      counterparty: "편의점", summary: "간식 구입", income: 0, expense: 200000, balance: 400000,
      prior_year_correction: true,
    },
  ],
  categories: [
    { name: "학생회비", income: 500000, expense: 0, count: 1 },
    { name: "회의비", income: 0, expense: 200000, count: 1 },
  ],
  events: [{ name: "MT", income: 0, expense: 200000, count: 1 }],
};

const signers = [
  { title: "학생회장", name: "김회장" },
  { title: "총무", name: "이총무" },
];

it("shows title, period and summary amounts", () => {
  const { container } = render(<ReportSheet report={base} signers={signers} />);
  expect(container.firstElementChild).toHaveClass("settlement-sheet");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("컴퓨터공학과 학생회 2026년도 수지결산서");
  expect(screen.getByText("다온 집행부")).toBeInTheDocument();
  expect(screen.getByText("결산 기간 2026-03-01 ~ 2026-06-30")).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "기초 잔액 100,000원" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "기간 수입 500,000원" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "기간 지출 200,000원" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "기말 잔액 400,000원" })).toBeInTheDocument();
});

it("lists category and event totals, omitting the event table when there are none", () => {
  const { rerender } = render(<ReportSheet report={base} signers={[]} />);
  const income = screen.getByRole("heading", { name: "수입 항목별 합계" }).parentElement!;
  expect(within(income).getByText("학생회비")).toBeInTheDocument();
  expect(within(income).queryByText("회의비")).toBeNull();
  const expense = screen.getByRole("heading", { name: "지출 항목별 합계" }).parentElement!;
  expect(within(expense).getByText("회의비")).toBeInTheDocument();
  expect(within(expense).getByText("200,000원")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "행사별 합계" })).toBeInTheDocument();
  rerender(<ReportSheet report={{ ...base, events: [] }} signers={[]} />);
  expect(screen.queryByRole("heading", { name: "행사별 합계" })).toBeNull();
});

it("prints transaction rows with counterparty and the correction badge", () => {
  render(<ReportSheet report={base} signers={[]} />);
  const row = screen.getByText("2026-04-10").closest("tr")!;
  expect(within(row).getByText(/간식 구입 \(편의점\)/)).toBeInTheDocument();
  expect(within(row).getByText("정정")).toBeInTheDocument();
  expect(within(row).getByText("MT")).toBeInTheDocument();
  expect(within(row).getAllByText("400,000원").length).toBeGreaterThan(0);
  const first = screen.getByText("2026-03-02").closest("tr")!;
  expect(within(first).queryByText("정정")).toBeNull();
});

it("shows the empty message when there are no rows", () => {
  render(<ReportSheet report={{ ...base, rows: [] }} signers={[]} />);
  expect(screen.getByText("이 기간에 승인된 거래가 없습니다.")).toBeInTheDocument();
});

it("shows signature boxes only when there are signers", () => {
  const { rerender } = render(<ReportSheet report={base} signers={signers} />);
  const box = screen.getByLabelText("결재자 서명란");
  expect(within(box).getByText("학생회장")).toBeInTheDocument();
  expect(within(box).getByText("이총무")).toBeInTheDocument();
  expect(within(box).getAllByLabelText("서명 칸")).toHaveLength(2);
  rerender(<ReportSheet report={base} signers={[]} />);
  expect(screen.queryByLabelText("결재자 서명란")).toBeNull();
});
