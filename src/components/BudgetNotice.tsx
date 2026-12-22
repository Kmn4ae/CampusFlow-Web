import { useEffect, useState } from "react";
import { expenseWarning, lineLabel, type ExpenseOriginal } from "../lib/budget";
import { getBudgetExecution } from "../lib/db/budget";
import { loadTransactionDetail } from "../lib/db/ledger";
import { formatWon } from "../lib/ledgerFormat";
import type { BudgetExecution } from "../types/budget";
import type { Transaction } from "../types/ledger";

/** Soft Warning of the expense form: the amount against what is left of the approved budget's line. It never blocks saving
 * or submitting (the DB does not look at the budget); it only says so. `original` is the approved row a revision replaces:
 * its amount leaves the line when the revision is approved, so only the difference counts against the line.
 * A year without an approved budget, or a budget that cannot be read, shows nothing. */
export default function BudgetNotice(props: {
  yearId: number;
  categoryId: number | null;
  eventId: number | null;
  amount: number | null;
  original?: Transaction | null; // already loaded by the form, when it has it
  originalId?: number | null; // else read here
}) {
  const { yearId, originalId } = props;
  // Each answer is kept with what it was read for, so a changed year or original never shows the old one
  const [exec, setExec] = useState<{ yearId: number; value: BudgetExecution | null } | null>(null);
  const [fetched, setFetched] = useState<Transaction | null>(null);
  const needFetch = props.original == null && originalId != null;

  useEffect(() => {
    let stale = false;
    Promise.resolve(getBudgetExecution(yearId)).then(
      (value) => !stale && setExec({ yearId, value: value ?? null }),
      () => !stale && setExec({ yearId, value: null }),
    );
    return () => {
      stale = true;
    };
  }, [yearId]);

  useEffect(() => {
    setFetched(null);
    if (!needFetch || originalId == null) return;
    let stale = false;
    Promise.resolve(loadTransactionDetail(originalId)).then(
      (d) => !stale && setFetched(d?.tx ?? null),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [needFetch, originalId]);

  const src = props.original ?? (fetched && fetched.id === originalId ? fetched : null);
  // A revision waits for its original before warning: judging early would count the original's amount twice
  if (needFetch && !src) return null;
  const original: ExpenseOriginal | null = src ? { categoryId: src.category_id, eventId: src.event_id, amount: src.amount } : null;
  const w = expenseWarning(exec && exec.yearId === yearId ? exec.value : null, {
    categoryId: props.categoryId,
    eventId: props.eventId,
    amount: props.amount,
    original,
  });
  if (!w) return null;
  if (w.kind === "unbudgeted") {
    return (
      <p role="status" className="rounded-lg border border-amber-300 bg-warning-soft px-3 py-2.5 text-sm text-warning">
        승인된 예산(v{w.version})에 이 항목·행사의 줄이 없어 '예산 외 집행'으로 집계됩니다. 저장·제출은 그대로 할 수 있습니다.
      </p>
    );
  }
  return (
    <p role="status" className="rounded-lg border border-amber-300 bg-warning-soft px-3 py-2.5 text-sm text-warning">
      예산 초과 주의: '{lineLabel(w.line)}' 줄의 잔여 예산은 {formatWon(w.remaining)}인데 {original ? "이 수정으로 늘어나는 금액" : "이 지출"}은 {formatWon(w.extra)}으로,{" "}
      {formatWon(w.excess)}을 넘습니다. 저장·제출은 그대로 할 수 있습니다.
    </p>
  );
}
