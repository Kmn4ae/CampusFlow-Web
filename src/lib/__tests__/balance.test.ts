import { describe, expect, it } from "vitest";
import { computeBalance } from "../balance";

const item = (amount: number) => ({ amount });

describe("computeBalance", () => {
  it("balances when items sum equals total", () => {
    const b = computeBalance({ items: [item(1000), item(2000)], subtotal: null, tax: null, total_amount: 3000 });
    expect(b).toMatchObject({ itemsSum: 3000, expectedTotal: 3000, diffAmount: 0, isBalanced: true, taxConsistent: null });
  });

  it("uses subtotal + tax when there is no total", () => {
    const b = computeBalance({ items: [item(1000), item(100)], subtotal: 1000, tax: 100, total_amount: null });
    expect(b.expectedTotal).toBe(1100);
    expect(b.isBalanced).toBe(true);
  });

  it("treats a missing tax as 0 in the fallback total", () => {
    const b = computeBalance({ items: [item(1000)], subtotal: 1000, tax: null, total_amount: null });
    expect(b.expectedTotal).toBe(1000);
  });

  it("is never balanced for an empty item list", () => {
    const b = computeBalance({ items: [], subtotal: null, tax: null, total_amount: 0 });
    expect(b.diffAmount).toBe(0);
    expect(b.isBalanced).toBe(false);
  });

  it("is not balanced without any expected total", () => {
    const b = computeBalance({ items: [item(500)], subtotal: null, tax: null, total_amount: null });
    expect(b).toMatchObject({ expectedTotal: null, diffAmount: 0, isBalanced: false });
  });

  it("reports the signed difference", () => {
    const b = computeBalance({ items: [item(1000)], subtotal: null, tax: null, total_amount: 1500 });
    expect(b.diffAmount).toBe(500);
    expect(b.isBalanced).toBe(false);
  });

  it("allows tax inconsistency up to 10", () => {
    const ok = computeBalance({ items: [item(1110)], subtotal: 1000, tax: 100, total_amount: 1110 });
    const bad = computeBalance({ items: [item(1111)], subtotal: 1000, tax: 100, total_amount: 1111 });
    expect(ok.taxConsistent).toBe(true);
    expect(bad.taxConsistent).toBe(false);
  });

  it("handles negative discount lines", () => {
    const b = computeBalance({ items: [item(3000), item(-500)], subtotal: null, tax: null, total_amount: 2500 });
    expect(b.itemsSum).toBe(2500);
    expect(b.isBalanced).toBe(true);
  });
});
