import { describe, expect, it } from "vitest";
import { axisTicks, byCategory, monthBars, monthly } from "../ledgerCharts";
import type { Transaction } from "../../types/ledger";

const e = (kind: Transaction["kind"], amount: number, occurred_on: string, category_id: number | null = null) =>
  ({ kind, amount, occurred_on, category_id }) as Transaction;
const year = { starts_on: "2026-03-01", ends_on: "2027-02-28" };

describe("ledgerCharts", () => {
  it("항목별 합계를 큰 순서로, 비율과 함께 낸다", () => {
    const rows = byCategory(
      [e("expense", 100, "2026-03-02", 1), e("expense", 300, "2026-03-03", 2), e("expense", 100, "2026-04-01", 1), e("income", 999, "2026-03-01", 3)],
      "expense",
      new Map([[1, "식비"]]),
    );
    expect(rows).toEqual([
      { label: "#2", value: 300, share: 0.6 },
      { label: "식비", value: 200, share: 0.4 },
    ]);
  });

  it("회계연도 달을 해를 넘겨 채우고, 이월금에서 시작하는 월말 잔액을 낸다", () => {
    const rows = monthly([e("carryover", 1000, "2026-03-01"), e("income", 500, "2026-03-10"), e("expense", 200, "2027-01-05")], year);
    expect(rows.map((r) => r.label)).toEqual(["3월", "4월", "5월", "6월", "7월", "8월", "9월", "10월", "11월", "12월", "1월", "2월"]);
    expect(rows[0]).toMatchObject({ key: "2026-03", income: 500, balance: 1500 });
    expect(rows[10]).toMatchObject({ key: "2027-01", expense: 200, balance: 1300 });
    expect(rows[11].balance).toBe(1300);
  });

  it("전년도 정정(연도 시작 전 날짜)은 첫 달에 넣는다", () => {
    const rows = monthly([e("expense", 70, "2025-12-20")], year);
    expect(rows[0]).toMatchObject({ expense: 70, balance: -70 });
  });

  it("눈금은 0을 포함한 둥근 간격(1·2·5×10^k)으로 위에서 아래로 낸다", () => {
    expect(axisTicks(0, 1300)).toEqual([1500, 1000, 500, 0]);
    expect(axisTicks(-70, 0)).toEqual([0, -20, -40, -60, -80]);
    expect(axisTicks(-300, 900)).toEqual([1000, 500, 0, -500]);
    expect(axisTicks(0, 0)).toEqual([1, 0]);
  });

  it("월별 막대는 한 해 합계 대비 비율, 합계가 0이면 0이다", () => {
    const rows = monthly([e("income", 100, "2026-03-01"), e("income", 300, "2026-04-01")], year);
    expect(monthBars(rows, "income").slice(0, 2).map((r) => r.share)).toEqual([0.25, 0.75]);
    expect(monthBars(rows, "expense")[0].share).toBe(0);
  });
});
