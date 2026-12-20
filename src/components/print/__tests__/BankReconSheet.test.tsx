import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { BankRecon, ReconRow } from "../../../types/settlement";
import BankReconSheet from "../BankReconSheet";

const header = { orgName: "컴퓨터공학과", year: 2026, period: { from: "2026-03-01", to: "2026-03-31" } };

function row(p: Partial<ReconRow> & Pick<ReconRow, "id" | "status">): ReconRow {
  return {
    occurred_at: "2026-03-05 10:00",
    type_label: "체크카드",
    counterparty: "",
    in_amount: 0,
    out_amount: 0,
    balance: 100000,
    transaction_id: null,
    ...p,
  };
}

const rows: ReconRow[] = [
  row({ id: 1, status: "linked", counterparty: "연결된사람", out_amount: 5000, transaction_id: 9 }),
  row({ id: 2, status: "need_evidence", counterparty: "김출금", out_amount: 12000, balance: 88000 }),
  row({ id: 3, status: "unlinked_in", counterparty: "박입금", in_amount: 30000, balance: 118000, type_label: "입금" }),
];

function recon(p: Partial<BankRecon> = {}): BankRecon {
  return {
    rows,
    linked: 1,
    needEvidence: 1,
    unlinkedIn: 1,
    bankOpening: 100000,
    bankClosing: 118000,
    ledgerClosing: 118000,
    difference: 0,
    ...p,
  };
}

const renderSheet = (r: BankRecon, withNames = false) =>
  render(<BankReconSheet recon={r} header={header} withNames={withNames} />);

it("shows title, period and balances; zero difference reads 일치", () => {
  const { container } = renderSheet(recon());
  expect(container.firstElementChild).toHaveClass("settlement-sheet");
  expect(screen.getByText("컴퓨터공학과 2026년도 은행 대조 요약")).toBeInTheDocument();
  expect(screen.getByText("2026-03-01 ~ 2026-03-31")).toBeInTheDocument();
  const bal = within(screen.getByRole("table", { name: "잔액" }));
  expect(bal.getByText("100,000원")).toBeInTheDocument();
  expect(bal.getAllByText("118,000원")).toHaveLength(2);
  expect(bal.getByText("일치")).toBeInTheDocument();
  expect(screen.queryByText(/아직 장부와 연결하지 않은/)).not.toBeInTheDocument();
  expect(screen.getByText("출력 시점의 연결 상태입니다.")).toBeInTheDocument();
});

it("signs a non-zero difference and explains it", () => {
  const { unmount } = renderSheet(recon({ difference: 30000, ledgerClosing: 88000 }));
  expect(within(screen.getByRole("table", { name: "잔액" })).getByText("+30,000원")).toBeInTheDocument();
  expect(screen.getByText("차이는 아직 장부와 연결하지 않은 통장 거래 때문일 수 있습니다.")).toBeInTheDocument();
  unmount();
  renderSheet(recon({ difference: -5000 }));
  expect(within(screen.getByRole("table", { name: "잔액" })).getByText("-5,000원")).toBeInTheDocument();
});

it("shows - for null balances", () => {
  renderSheet(recon({ bankOpening: null, bankClosing: null, difference: null }));
  const bal = within(screen.getByRole("table", { name: "잔액" }));
  expect(bal.getAllByText("-")).toHaveLength(3);
  expect(screen.queryByText(/아직 장부와 연결하지 않은/)).not.toBeInTheDocument();
});

it("counts and splits the unmatched lists; linked rows are not listed", () => {
  renderSheet(recon({ linked: 4, needEvidence: 2, unlinkedIn: 3 }));
  const counts = within(screen.getByRole("table", { name: "건수" }));
  expect(counts.getByText("4건")).toBeInTheDocument();
  expect(counts.getByText("2건")).toBeInTheDocument();
  expect(counts.getByText("3건")).toBeInTheDocument();
  const out = within(screen.getByRole("region", { name: "증빙 필요 출금" }));
  expect(out.getByText("12,000원")).toBeInTheDocument();
  expect(out.queryByText("30,000원")).not.toBeInTheDocument();
  const inn = within(screen.getByRole("region", { name: "연결 안 된 입금" }));
  expect(inn.getByText("30,000원")).toBeInTheDocument();
  expect(inn.getByText("118,000원")).toBeInTheDocument();
  expect(screen.queryByText("5,000원")).not.toBeInTheDocument();
});

it("hides counterparty names unless withNames", () => {
  const { container, unmount } = renderSheet(recon(), false);
  expect(container.textContent).not.toMatch(/김출금|박입금|연결된사람/);
  expect(screen.queryByText("보낸분/받는분")).not.toBeInTheDocument();
  unmount();
  renderSheet(recon(), true);
  expect(screen.getAllByText("보낸분/받는분")).toHaveLength(2);
  expect(screen.getByText("김출금")).toBeInTheDocument();
  expect(screen.getByText("박입금")).toBeInTheDocument();
  expect(screen.queryByText("연결된사람")).not.toBeInTheDocument();
});

it("says 없음 for empty lists", () => {
  renderSheet(recon({ rows: [rows[0]!] }));
  expect(screen.getAllByText("없음")).toHaveLength(2);
});

it("shows a notice instead of tables when there are no bank rows", () => {
  renderSheet(recon({ rows: [], linked: 0, needEvidence: 0, unlinkedIn: 0, bankOpening: null, bankClosing: null, difference: null }));
  expect(screen.getByText("이 기간에 통장 거래가 없습니다.")).toBeInTheDocument();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});
