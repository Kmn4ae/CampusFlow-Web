// 6-0 settlement: the period report, the 4-up evidence sheet and the bank reconciliation, all pure.
// buildReport follows Engine settlement_export.build_settlement_report (public mode): same input, same numbers.
import type { BankRow } from "../types/bank";
import type { Category, LedgerEvent, Transaction } from "../types/ledger";
import type { FiscalYear } from "../types/org";
import type {
  BankRecon,
  EvidenceItem,
  EvidenceSheetData,
  ReconRow,
  ReconStatus,
  SettlementPeriod,
  SettlementReport,
  SettlementRow,
  SettlementSum,
} from "../types/settlement";
import { kstText } from "./bank";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string) => {
  const t = Date.parse(`${s}T00:00:00Z`); // NaN for 2026-13-01, which would make toISOString() throw
  return DATE.test(s) && Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

/** Korean reason the period cannot be used, or null. */
export function periodError(period: SettlementPeriod, year: Pick<FiscalYear, "starts_on" | "ends_on">): string | null {
  if (!isDate(period.from) || !isDate(period.to)) return "기간의 날짜 형식이 올바르지 않습니다(YYYY-MM-DD).";
  if (period.from > period.to) return "시작일이 종료일보다 늦습니다.";
  if (period.from < year.starts_on || period.to > year.ends_on) return "기간이 회계연도 밖에 있습니다.";
  return null;
}

/** 학생회비·환불·행사 참가비: public papers show the category, never what was typed. */
export const isStudentMoney = (c: Pick<Category, "student_fee" | "student_refund" | "event_fee"> | undefined): boolean =>
  !!c && (c.student_fee || c.student_refund || c.event_fee);

// A row dated before the year starts (전년도 정정) counts as of the first day of the year.
const eff = (t: Transaction, startsOn: string) => (t.occurred_on.slice(0, 10) < startsOn ? startsOn : t.occurred_on.slice(0, 10));
const byDateId = (a: Transaction, b: Transaction) => (a.occurred_on < b.occurred_on ? -1 : a.occurred_on > b.occurred_on ? 1 : a.id - b.id);
// The period list: same day, income first, then id, so the running balance never dips for an expense entered before the income of the day
// (the Engine export sorts the same way)
const byDateIncomeId = (a: Transaction, b: Transaction) =>
  a.occurred_on < b.occurred_on ? -1 : a.occurred_on > b.occurred_on ? 1 : (a.kind === "income" ? 0 : 1) - (b.kind === "income" ? 0 : 1) || a.id - b.id;
// code-point order like Python's sorted(), so names tie-break the same as the Engine
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function buildReport(args: {
  orgName: string;
  year: Pick<FiscalYear, "year" | "cabinet_name" | "starts_on" | "ends_on">;
  period: SettlementPeriod;
  categories: Category[];
  events: LedgerEvent[];
  entries: Transaction[];
}): SettlementReport {
  const { orgName, year, period, categories, events, entries } = args;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const eventName = new Map(events.map((e) => [e.id, e.name]));
  const sign = (t: Transaction) => (t.kind === "income" ? t.amount : -t.amount);

  const carry = entries.filter((t) => t.kind === "carryover").reduce((s, t) => s + t.amount, 0);
  const rows = entries.filter((t) => t.kind === "income" || t.kind === "expense");
  const opening = carry + rows.filter((t) => eff(t, year.starts_on) < period.from).reduce((s, t) => s + sign(t), 0);
  const closing = carry + rows.filter((t) => eff(t, year.starts_on) <= period.to).reduce((s, t) => s + sign(t), 0);
  const inPeriod = rows
    .filter((t) => period.from <= eff(t, year.starts_on) && eff(t, year.starts_on) <= period.to)
    .sort(byDateIncomeId);

  let running = opening;
  const out: SettlementRow[] = inPeriod.map((t) => {
    running += sign(t);
    const income = t.kind === "income";
    const cat = t.category_id == null ? undefined : catById.get(t.category_id);
    const masked = isStudentMoney(cat);
    return {
      id: t.id,
      occurred_on: t.occurred_on,
      kind: t.kind as "income" | "expense",
      category: cat?.name ?? "",
      event: t.event_id == null ? "" : (eventName.get(t.event_id) ?? ""),
      counterparty: income || masked ? "" : t.counterparty,
      summary: masked ? cat!.name : t.summary,
      income: income ? t.amount : 0,
      expense: income ? 0 : t.amount,
      balance: running,
      prior_year_correction: !!t.prior_year_correction,
    };
  });

  const categorySums: SettlementSum[] = [];
  for (const kind of ["income", "expense"] as const) {
    const sums = new Map<string, SettlementSum>();
    for (const r of out) {
      if (r.kind !== kind) continue;
      const s = sums.get(r.category) ?? { name: r.category, income: 0, expense: 0, count: 0 };
      s.income += r.income;
      s.expense += r.expense;
      s.count += 1;
      sums.set(r.category, s);
    }
    const total = (s: SettlementSum) => s.income + s.expense;
    categorySums.push(...[...sums.values()].sort((a, b) => total(b) - total(a) || byName(a.name, b.name)));
  }

  const eventSums = new Map<string, SettlementSum>();
  for (const r of out) {
    if (!r.event) continue;
    const s = eventSums.get(r.event) ?? { name: r.event, income: 0, expense: 0, count: 0 };
    s.income += r.income;
    s.expense += r.expense;
    s.count += 1;
    eventSums.set(r.event, s);
  }

  return {
    orgName,
    year: year.year,
    cabinetName: year.cabinet_name || "",
    period,
    opening,
    periodIncome: out.reduce((s, r) => s + r.income, 0),
    periodExpense: out.reduce((s, r) => s + r.expense, 0),
    closing,
    rows: out,
    categories: categorySums,
    events: [...eventSums.values()].sort((a, b) => byName(a.name, b.name)),
  };
}

/** Approved expenses of the period with their evidence; student money is counted, never listed. */
export function evidenceSheet(args: {
  entries: Transaction[];
  categories: Category[];
  period: SettlementPeriod;
  year: Pick<FiscalYear, "starts_on">;
}): EvidenceSheetData {
  const { entries, categories, period, year } = args;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const data: EvidenceSheetData = { images: [], pdfs: [], missing: [], studentMoneyOmitted: 0 };
  const rows = entries
    .filter((t) => t.kind === "expense" && period.from <= eff(t, year.starts_on) && eff(t, year.starts_on) <= period.to)
    .sort(byDateId);
  for (const t of rows) {
    if (isStudentMoney(t.category_id == null ? undefined : catById.get(t.category_id))) {
      data.studentMoneyOmitted += 1;
      continue;
    }
    const item: EvidenceItem = { id: t.id, occurred_on: t.occurred_on, summary: t.summary, amount: t.amount, path: t.evidence_path };
    if (!t.evidence_path) data.missing.push(item);
    else if (t.evidence_path.toLowerCase().endsWith(".pdf")) data.pdfs.push(item);
    else data.images.push(item);
  }
  return data;
}

// Rows of one second have no reliable id order (the import numbers equal-second rows by amount, not by their place in the file):
// the balance chain says which came first. A row follows the one whose balance is its "before" balance.
const before = (r: BankRow) => r.balance - r.in_amount + r.out_amount;
function chained(sorted: BankRow[]): BankRow[] {
  const out: BankRow[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && Date.parse(sorted[j].occurred_at) === Date.parse(sorted[i].occurred_at)) j++;
    const rest = sorted.slice(i, j);
    while (rest.length > 1) {
      const prev = out.length ? out[out.length - 1].balance : null;
      const follows = prev == null ? undefined : rest.find((r) => before(r) === prev);
      const head = rest.find((r) => !rest.some((o) => o !== r && o.balance === before(r))); // nobody leads into it
      const pick = follows ?? head ?? rest[0];
      rest.splice(rest.indexOf(pick), 1);
      out.push(pick);
    }
    out.push(...rest);
    i = j;
  }
  return out;
}

/** bankRows are already cut to the period. */
export function reconcile(args: { bankRows: BankRow[]; ledgerClosing: number }): BankRecon {
  const sorted = chained([...args.bankRows].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || a.id - b.id));
  const rows: ReconRow[] = sorted.map((b) => {
    const status: ReconStatus = b.transaction_id != null ? "linked" : b.out_amount > 0 ? "need_evidence" : "unlinked_in";
    return {
      id: b.id,
      occurred_at: kstText(b.occurred_at),
      type_label: b.type_label,
      counterparty: b.counterparty,
      in_amount: b.in_amount,
      out_amount: b.out_amount,
      balance: b.balance,
      status,
      transaction_id: b.transaction_id,
    };
  });
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const count = (s: ReconStatus) => rows.filter((r) => r.status === s).length;
  return {
    rows,
    linked: count("linked"),
    needEvidence: count("need_evidence"),
    unlinkedIn: count("unlinked_in"),
    bankOpening: first ? first.balance - first.in_amount + first.out_amount : null,
    bankClosing: last ? last.balance : null,
    ledgerClosing: args.ledgerClosing,
    difference: last ? last.balance - args.ledgerClosing : null,
  };
}
