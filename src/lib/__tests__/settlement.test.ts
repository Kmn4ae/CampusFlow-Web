import { describe, expect, it } from "vitest";
import type { BankRow } from "../../types/bank";
import type { Category, LedgerEvent, Transaction } from "../../types/ledger";
import { buildReport, evidenceSheet, isStudentMoney, periodError, reconcile } from "../settlement";

const year = { year: 2026, cabinet_name: "새빛", starts_on: "2026-03-01", ends_on: "2027-02-28" };
const cat = (id: number, kind: "income" | "expense", name: string, over: Partial<Category> = {}): Category =>
  ({ id, kind, name, student_fee: false, student_refund: false, event_fee: false, ...over }) as Category;
const categories = [
  cat(1, "income", "학생회비", { student_fee: true }),
  cat(2, "income", "지원금"),
  cat(3, "expense", "운영비"),
  cat(4, "expense", "환불", { student_refund: true }),
  cat(5, "expense", "물품"),
  cat(6, "income", "행사 참가비", { event_fee: true }),
];
const events = [{ id: 1, name: "MT" }, { id: 2, name: "체육대회" }] as LedgerEvent[];
const tx = (id: number, kind: Transaction["kind"], category_id: number | null, occurred_on: string, amount: number, over: Partial<Transaction> = {}): Transaction =>
  ({ id, kind, category_id, occurred_on, amount, summary: `s${id}`, counterparty: `c${id}`, event_id: null, evidence_path: "", prior_year_correction: false, ...over }) as Transaction;

const entries: Transaction[] = [
  tx(1, "carryover", null, "2026-03-01", 100000),
  tx(2, "income", 2, "2026-03-10", 50000), // before the period
  tx(3, "expense", 3, "2026-03-20", 20000, { counterparty: "문구점" }),
  tx(4, "income", 1, "2026-04-05", 30000, { summary: "홍길동 회비", counterparty: "홍길동" }),
  tx(5, "expense", 4, "2026-04-06", 10000, { summary: "홍길동 환불", counterparty: "홍길동" }),
  tx(6, "expense", 5, "2026-04-10", 7000, { event_id: 1 }),
  tx(7, "expense", 3, "2026-04-10", 7000, { event_id: 2 }),
  tx(8, "income", 2, "2026-05-01", 9000), // after the period
  tx(9, "expense", 3, "2026-02-15", 4000, { prior_year_correction: true }), // 전년도 정정: counts as 2026-03-01
];
const period = { from: "2026-04-01", to: "2026-04-30" };

describe("buildReport", () => {
  const r = buildReport({ orgName: "학회", year, period, categories, events, entries });

  it("on one day income comes first, so the running balance never dips below what the day ends with", () => {
    // the expense (id 20) was entered before the income (id 21) of the same day and costs more than the opening balance
    const day = [
      tx(10, "carryover", null, "2026-03-01", 1000),
      tx(20, "expense", 3, "2026-04-02", 5000),
      tx(21, "income", 2, "2026-04-02", 9000),
      tx(22, "expense", 3, "2026-04-02", 100),
    ];
    const d = buildReport({ orgName: "학회", year, period: { from: "2026-04-01", to: "2026-04-30" }, categories, events, entries: day });
    expect(d.rows.map((x) => [x.id, x.balance])).toEqual([[21, 10000], [20, 5000], [22, 4900]]);
    expect(Math.min(...d.rows.map((x) => x.balance))).toBeGreaterThanOrEqual(0);
    expect(d.closing).toBe(4900); // only the order changed
  });

  it("rows of the same day and kind are ordered by id whatever order they arrive in", () => {
    const rev = [tx(1, "carryover", null, "2026-03-01", 1000), tx(9, "expense", 3, "2026-04-02", 10), tx(7, "expense", 3, "2026-04-02", 20)];
    const d = buildReport({ orgName: "학회", year, period: { from: "2026-04-01", to: "2026-04-30" }, categories, events, entries: rev });
    expect(d.rows.map((x) => x.id)).toEqual([7, 9]);
  });

  it("both ends of the period are inclusive: a row on the last day is in the closing, one on the first day is not in the opening", () => {
    const day = buildReport({ orgName: "학회", year, period: { from: "2026-04-10", to: "2026-04-10" }, categories, events, entries });
    expect(day.rows.map((x) => x.id)).toEqual([6, 7]);
    expect(day.opening).toBe(146000); // 126000 + 30000 - 10000, before 04-10
    expect(day.closing).toBe(132000); // includes both rows of 04-10
    expect(day.closing).toBe(day.opening + day.periodIncome - day.periodExpense);
  });

  it("opening, closing and the running balance", () => {
    // opening = 100000 + 50000 - 20000 - 4000 (정정 as of 03-01)
    expect(r.opening).toBe(126000);
    expect(r.periodIncome).toBe(30000);
    expect(r.periodExpense).toBe(24000);
    expect(r.closing).toBe(126000 + 30000 - 24000);
    expect(r.closing).toBe(r.opening + r.periodIncome - r.periodExpense);
    expect(r.rows.map((x) => [x.id, x.balance])).toEqual([[4, 156000], [5, 146000], [6, 139000], [7, 132000]]);
    expect(r.year).toBe(2026);
    expect(r.cabinetName).toBe("새빛");
  });

  it("(occurred_on, id) order breaks ties by id", () => {
    expect(r.rows.map((x) => x.id)).toEqual([4, 5, 6, 7]);
  });

  it("전년도 정정 is counted once, as of the first day of the year", () => {
    const first = buildReport({ orgName: "학회", year, period: { from: "2026-03-01", to: "2026-03-31" }, categories, events, entries });
    expect(first.opening).toBe(100000);
    expect(first.rows.map((x) => x.id)).toEqual([9, 2, 3]); // ordered by occurred_on, as the Engine does
    expect(first.rows.find((x) => x.id === 9)?.prior_year_correction).toBe(true);
    expect(first.closing).toBe(100000 + 50000 - 20000 - 4000);
    // the next period starts after it: it is in the opening, not in any row
    expect(r.rows.some((x) => x.id === 9)).toBe(false);
    expect(first.closing).toBe(r.opening);
  });

  it("hides student money and income counterparties", () => {
    const get = (id: number) => r.rows.find((x) => x.id === id)!;
    expect(get(4)).toMatchObject({ summary: "학생회비", counterparty: "", category: "학생회비", income: 30000, expense: 0 });
    expect(get(5)).toMatchObject({ summary: "환불", counterparty: "", expense: 10000, income: 0 });
    expect(get(6)).toMatchObject({ summary: "s6", counterparty: "c6", event: "MT" });
    const income = buildReport({ orgName: "학회", year, period: { from: "2026-05-01", to: "2026-05-31" }, categories, events, entries });
    expect(income.rows[0]).toMatchObject({ id: 8, counterparty: "", summary: "s8" });
  });

  it("event_fee income is masked too, and an unknown category has an empty name", () => {
    const e = [tx(1, "carryover", null, "2026-03-01", 0), tx(20, "income", 6, "2026-04-02", 5000, { summary: "김철수", counterparty: "김철수" }), tx(21, "expense", 99, "2026-04-03", 100)];
    const rep = buildReport({ orgName: "학회", year, period, categories, events, entries: e });
    expect(rep.rows[0]).toMatchObject({ summary: "행사 참가비", counterparty: "" });
    expect(rep.rows[1]).toMatchObject({ category: "", summary: "s21", counterparty: "c21" });
  });
});

describe("buildReport summaries", () => {
  it("sorts categories by amount then name, income before expense", () => {
    const rep = buildReport({
      orgName: "학회", year, period, categories, events, entries,
    });
    expect(rep.categories.map((c) => c.name)).toEqual(["학생회비", "환불", "물품", "운영비"]);
    // 물품 and 운영비 tie at 7000: code-point order puts 물품 first
    expect(rep.categories.find((c) => c.name === "환불")).toEqual({ name: "환불", income: 0, expense: 10000, count: 1 });
  });

  it("event summary lists rows with an event only, by name", () => {
    const rep = buildReport({ orgName: "학회", year, period, categories, events, entries });
    expect(rep.events).toEqual([
      { name: "MT", income: 0, expense: 7000, count: 1 },
      { name: "체육대회", income: 0, expense: 7000, count: 1 },
    ]);
  });

  it("an empty period still has opening = closing", () => {
    const rep = buildReport({ orgName: "학회", year, period: { from: "2027-01-01", to: "2027-01-31" }, categories, events, entries });
    expect(rep.rows).toEqual([]);
    expect(rep.categories).toEqual([]);
    expect(rep.opening).toBe(rep.closing);
  });
});

describe("isStudentMoney", () => {
  it("any of the three flags", () => {
    expect(isStudentMoney(undefined)).toBe(false);
    expect(isStudentMoney(categories[2])).toBe(false);
    expect(isStudentMoney(categories[0])).toBe(true);
    expect(isStudentMoney(categories[3])).toBe(true);
    expect(isStudentMoney(categories[5])).toBe(true);
  });
});

describe("evidenceSheet", () => {
  const ev = [
    tx(1, "carryover", null, "2026-03-01", 100000),
    tx(10, "expense", 3, "2026-04-03", 1000, { evidence_path: "u/evidence/b.jpg" }),
    tx(11, "expense", 3, "2026-04-02", 2000, { evidence_path: "u/evidence/a.PDF" }),
    tx(12, "expense", 5, "2026-04-02", 3000),
    tx(13, "expense", 4, "2026-04-04", 4000, { evidence_path: "u/evidence/r.png" }), // 환불: left out
    tx(14, "income", 2, "2026-04-05", 5000, { evidence_path: "u/evidence/i.png" }), // income: not listed
    tx(15, "expense", 3, "2026-05-05", 6000, { evidence_path: "u/evidence/late.png" }), // after the period
    tx(16, "expense", 3, "2026-04-03", 7000, { evidence_path: "u/evidence/c.webp" }),
  ];
  const sheet = evidenceSheet({ entries: ev, categories, period, year });

  it("sorts photos, pdfs and missing evidence; student money is only counted", () => {
    expect(sheet.images.map((i) => i.id)).toEqual([10, 16]);
    expect(sheet.pdfs.map((i) => i.id)).toEqual([11]);
    expect(sheet.missing.map((i) => i.id)).toEqual([12]);
    expect(sheet.studentMoneyOmitted).toBe(1);
    expect(sheet.images[0]).toEqual({ id: 10, occurred_on: "2026-04-03", summary: "s10", amount: 1000, path: "u/evidence/b.jpg" });
  });

  it("a 전년도 정정 expense is on the sheet of the first period", () => {
    const e = [tx(30, "expense", 3, "2026-02-01", 100, { evidence_path: "x.jpg" })];
    const first = evidenceSheet({ entries: e, categories, period: { from: "2026-03-01", to: "2026-03-31" }, year });
    expect(first.images.map((i) => i.id)).toEqual([30]);
    expect(evidenceSheet({ entries: e, categories, period, year }).images).toEqual([]);
  });
});

describe("reconcile", () => {
  const bank = (id: number, at: string, out: number, inn: number, balance: number, transaction_id: number | null): BankRow =>
    ({ id, occurred_at: at, type_label: "t", counterparty: "p", remit_memo: "", out_amount: out, in_amount: inn, balance, transaction_id }) as BankRow;
  const rows = [
    bank(3, "2026-04-03T01:00:00+00:00", 0, 3000, 10000, null),
    bank(1, "2026-04-01T01:00:00+00:00", 2000, 0, 7000, 5),
    bank(2, "2026-04-02T15:30:00+00:00", 1000, 0, 6000, null),
  ];

  it("orders rows, sets status and balances", () => {
    const rec = reconcile({ bankRows: rows, ledgerClosing: 9000 });
    expect(rec.rows.map((r) => [r.id, r.status])).toEqual([[1, "linked"], [2, "need_evidence"], [3, "unlinked_in"]]);
    expect(rec.rows.map((r) => r.occurred_at)).toEqual(["2026-04-01 10:00", "2026-04-03 00:30", "2026-04-03 10:00"]);
    expect([rec.linked, rec.needEvidence, rec.unlinkedIn]).toEqual([1, 1, 1]);
    expect(rec.bankOpening).toBe(9000); // 7000 + 2000
    expect(rec.bankClosing).toBe(10000);
    expect(rec.ledgerClosing).toBe(9000);
    expect(rec.difference).toBe(1000);
  });

  it("opening of a first deposit subtracts the deposit", () => {
    const rec = reconcile({ bankRows: [bank(1, "2026-04-01T01:00:00+00:00", 0, 500, 1500, null)], ledgerClosing: 1500 });
    expect(rec.bankOpening).toBe(1000);
    expect(rec.difference).toBe(0);
  });

  it("rows of one second are ordered by the balance chain, not by id", () => {
    // the withdrawal (id 2) came first: 100 -> 80, then the deposit (id 1): 80 -> 130; id order would say the opposite
    const rec = reconcile({
      bankRows: [bank(1, "2026-04-01T01:00:00+00:00", 0, 50, 130, null), bank(2, "2026-04-01T01:00:00+00:00", 20, 0, 80, null)],
      ledgerClosing: 130,
    });
    expect(rec.rows.map((r) => r.id)).toEqual([2, 1]);
    expect([rec.bankOpening, rec.bankClosing, rec.difference]).toEqual([100, 130, 0]);
  });

  it("a second's rows follow the row before them, and an unchainable tie keeps the id order", () => {
    const rec = reconcile({
      bankRows: [
        bank(5, "2026-04-01T01:00:00+00:00", 0, 10, 110, null), // the day's first row: 100 -> 110
        bank(8, "2026-04-02T01:00:00+00:00", 0, 20, 150, null), // 130 -> 150
        bank(7, "2026-04-02T01:00:00+00:00", 0, 20, 130, null), // 110 -> 130, listed after id 8 by the import
      ],
      ledgerClosing: 150,
    });
    expect(rec.rows.map((r) => r.id)).toEqual([5, 7, 8]);
    const tie = reconcile({ bankRows: [bank(4, "2026-04-01T01:00:00+00:00", 0, 5, 500, null), bank(3, "2026-04-01T01:00:00+00:00", 0, 5, 900, null)], ledgerClosing: 0 });
    expect(tie.rows.map((r) => r.id)).toEqual([3, 4]); // no chain at all: id order, never a crash
  });

  it("when the balance returns to where it was, the row before decides which comes first", () => {
    // 90 -> 100, then in one second +10 (100 -> 110) and -10 (110 -> 100): both could lead, only the +10 follows the 100
    const rec = reconcile({
      bankRows: [
        bank(9, "2026-04-01T00:00:00+00:00", 0, 10, 100, null),
        bank(5, "2026-04-01T01:00:00+00:00", 10, 0, 100, null),
        bank(6, "2026-04-01T01:00:00+00:00", 0, 10, 110, null),
      ],
      ledgerClosing: 100,
    });
    expect(rec.rows.map((r) => r.id)).toEqual([9, 6, 5]);
  });

  it("no rows: all three are null", () => {
    expect(reconcile({ bankRows: [], ledgerClosing: 42 })).toEqual({
      rows: [], linked: 0, needEvidence: 0, unlinkedIn: 0, bankOpening: null, bankClosing: null, ledgerClosing: 42, difference: null,
    });
  });
});

describe("periodError", () => {
  it("each case has its own message", () => {
    const ok = periodError({ from: "2026-04-01", to: "2026-04-30" }, year);
    expect(ok).toBeNull();
    expect(periodError({ from: "2026-03-01", to: "2027-02-28" }, year)).toBeNull();
    const msgs = [
      periodError({ from: "2026/04/01", to: "2026-04-30" }, year),
      periodError({ from: "2026-02-30", to: "2026-04-30" }, year),
      periodError({ from: "2026-04-30", to: "2026-04-01" }, year),
      periodError({ from: "2026-02-28", to: "2026-04-30" }, year),
      periodError({ from: "2026-04-01", to: "2027-03-01" }, year),
    ];
    expect(msgs.every((m) => typeof m === "string" && m.length > 0)).toBe(true);
    expect(msgs[0]).toBe(msgs[1]);
    expect(new Set([msgs[0], msgs[2], msgs[3]]).size).toBe(3);
    expect(msgs[3]).toBe(msgs[4]);
    // a month or day that does not exist is a message, not an exception
    for (const bad of ["2026-13-01", "2026-00-10", "2026-04-00", "2026-04-31"]) {
      expect(periodError({ from: bad, to: "2026-04-30" }, year)).toBe(msgs[0]);
      expect(periodError({ from: "2026-04-01", to: bad }, year)).toBe(msgs[0]);
    }
  });
});
