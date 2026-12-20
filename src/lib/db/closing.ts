import type { ClosingReadiness, FiscalYearClosing } from "../../types/closing";
import { supabase } from "../supabase";
import { cached } from "./cache";
import { ledgerErrorMessage, loadNames, write } from "./ledger";

const LOAD_FAILED = "연도 마감 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";

export interface ClosingList {
  closings: FiscalYearClosing[]; // newest first, cancelled attempts included
  names: Map<string, string>; // user_id → name (requester, approver, who withdrew)
}

/** Every close attempt of a year, readable by anyone who can read the year (RLS). */
export function listClosings(yearId: number): Promise<ClosingList> {
  return cached(`closings:${yearId}`, async () => {
    const r = await supabase.from("fiscal_year_closings").select("*").eq("fiscal_year_id", yearId).order("id", { ascending: false });
    if (r.error) throw new Error(LOAD_FAILED);
    const closings = r.data as FiscalYearClosing[];
    const names = await loadNames(closings.flatMap((c) => [c.requested_by, c.approved_by, c.cancelled_by]));
    return { closings, names };
  });
}

/** The checks of a year (counts only). Only an officer of that year may ask; never cached, it is the live state. */
export async function getReadiness(yearId: number): Promise<ClosingReadiness> {
  const { data, error } = await supabase.rpc("check_fiscal_year_close_readiness", { p_year: yearId });
  if (error) throw new Error(ledgerErrorMessage(error));
  return data as ClosingReadiness;
}

/** 총무 only. The year is frozen for writes from the moment this returns until the request is withdrawn or approved. */
export function requestFiscalYearClose(yearId: number, note: string, reportedBankBalance: number | null): Promise<number> {
  return write<number>("request_fiscal_year_close", {
    p_year: yearId,
    p_closing_note: note,
    p_reported_bank_balance_krw: reportedBankBalance,
  });
}

export async function cancelFiscalYearClose(closingId: number): Promise<void> {
  await write<void>("cancel_fiscal_year_close", { p_closing_id: closingId });
}

/** The 학회장 seat (부학회장 when empty), not the requester. Closes the year for good. */
export async function approveFiscalYearClose(closingId: number): Promise<void> {
  await write<void>("approve_fiscal_year_close", { p_closing_id: closingId });
}

/** Creates the next year as 'pending' (or returns it): safe to press twice. A current officer cannot read it afterwards. */
export function prepareNextFiscalYear(orgId: number): Promise<number> {
  return write<number>("prepare_next_fiscal_year", { p_org: orgId });
}

/** Opens the next year and books the carryover of the closing balance; returns the carryover transaction id. */
export function openNextFiscalYear(nextYearId: number): Promise<number> {
  return write<number>("open_next_fiscal_year", { p_next_year_id: nextYearId });
}
