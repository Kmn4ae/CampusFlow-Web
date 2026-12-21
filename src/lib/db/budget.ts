import type { Budget, BudgetExecution, BudgetLine, BudgetLineInput } from "../../types/budget";
import { supabase } from "../supabase";
import { cached } from "./cache";
import { fetchAll, loadNames, write } from "./ledger";

const LOAD_FAILED = "예산 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

export interface BudgetList {
  budgets: Budget[]; // newest version first, drafts and replaced versions included (readable by anyone who can read the year)
  names: Map<string, string>; // user_id → name (author, last editor, approver)
}

export function listBudgets(yearId: number): Promise<BudgetList> {
  return cached(`budgets:${yearId}`, async () => {
    const r = await supabase.from("budgets").select("*").eq("fiscal_year_id", yearId).order("version_no", { ascending: false });
    if (r.error) throw new Error(LOAD_FAILED);
    const budgets = r.data as Budget[];
    const names = await loadNames(budgets.flatMap((b) => [b.created_by, b.updated_by, b.approved_by]));
    return { budgets, names };
  });
}

/** The lines of one version (up to 500). */
export function listBudgetLines(budgetId: number): Promise<BudgetLine[]> {
  return cached(`budget-lines:${budgetId}`, () =>
    fetchAll<BudgetLine>((from, to) =>
      supabase.from("budget_lines").select("*", { count: "exact" }).eq("budget_id", budgetId).order("id").range(from, to),
    ),
  );
}

/** Plan against spending of the approved budget; null when the year has none. Read live, so a short cache only. */
export function getBudgetExecution(yearId: number): Promise<BudgetExecution | null> {
  return cached(`budget-exec:${yearId}`, async () => {
    const { data, error } = await supabase.rpc("get_budget_execution", { p_year: yearId });
    if (error) throw new Error(LOAD_FAILED);
    return (data ?? null) as BudgetExecution | null;
  });
}

/** Saves the year's one draft (creates it, or replaces its title, note and every line). Returns the budget id. */
export function upsertBudgetDraft(yearId: number, title: string, note: string, lines: BudgetLineInput[]): Promise<number> {
  return write<number>("upsert_budget_draft", { p_year: yearId, p_title: title, p_note: note, p_lines: lines });
}

/** 학회장 seat only (부학회장 when empty). `expectedUpdatedAt` = the draft's updated_at as read, untouched: the DB refuses
 * the approval when the draft was saved again since. */
export async function approveBudget(budgetId: number, expectedUpdatedAt: string): Promise<void> {
  await write<void>("approve_budget", { p_budget_id: budgetId, p_expected_updated_at: expectedUpdatedAt });
}
