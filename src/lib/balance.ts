// Same rule as compute_balance in CampusFlow-Engine engine/schemas.py: keep the two in step.

export interface BalanceInput {
  items: { amount: number }[];
  subtotal: number | null;
  tax: number | null;
  total_amount: number | null;
}

export interface Balance {
  itemsSum: number;
  expectedTotal: number | null;
  diffAmount: number;
  isBalanced: boolean;
  taxConsistent: boolean | null;
}

export function computeBalance(r: BalanceInput): Balance {
  const itemsSum = r.items.reduce((s, it) => s + it.amount, 0);
  // Without a total line, subtotal + tax stands in for it
  const expectedTotal = r.total_amount ?? (r.subtotal !== null ? r.subtotal + (r.tax ?? 0) : null);
  const diffAmount = expectedTotal !== null ? expectedTotal - itemsSum : 0;
  // An empty item list with a garbled 0 total is never "balanced"
  const isBalanced = r.items.length > 0 && expectedTotal !== null && diffAmount === 0;
  const taxConsistent =
    expectedTotal !== null && r.subtotal !== null && r.tax !== null
      ? Math.abs(r.subtotal + r.tax - expectedTotal) <= 10
      : null;
  return { itemsSum, expectedTotal, diffAmount, isBalanced, taxConsistent };
}
