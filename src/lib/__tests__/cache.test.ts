import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cached, clearDbCache } from "../db/cache";
import { countEvidenceNeeded, listBankRows } from "../db/bank";
import { listCategories, myInbox, rejectTransaction } from "../db/ledger";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } },
}));

afterEach(() => vi.useRealTimers());

describe("cached", () => {
  it("overlapping readers of one key share one request", async () => {
    const load = vi.fn(() => Promise.resolve([1]));
    const [a, b] = await Promise.all([cached("k", load), cached("k", load)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it("another key is another request", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    await Promise.all([cached("org:1", load), cached("org:2", load)]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a result is reused for a few seconds and then read again", async () => {
    vi.useFakeTimers();
    const load = vi.fn(() => Promise.resolve(1));
    await cached("k", load);
    vi.advanceTimersByTime(2000);
    await cached("k", load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1500);
    await cached("k", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a failure is not kept: the next reader tries again", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(2);
    await expect(cached("k", load)).rejects.toThrow("x");
    await expect(cached("k", load)).resolves.toBe(2);
  });

  it("a read that started before a clear cannot refill the cache with its old result", async () => {
    let finishOld: (v: string) => void = () => {};
    const old = cached("k", () => new Promise<string>((r) => (finishOld = r)));
    clearDbCache(); // a write happened while the old read was on its way
    const fresh = vi.fn(() => Promise.resolve("new"));
    await expect(cached("k", fresh)).resolves.toBe("new");
    finishOld("old"); // the old one ends after the new one began
    await expect(old).resolves.toBe("old");
    await expect(cached("k", fresh)).resolves.toBe("new");
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("clearDbCache forgets finished and running requests alike", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    await cached("done", load);
    const running = cached("running", load);
    clearDbCache();
    await running;
    await Promise.all([cached("done", load), cached("running", load)]);
    expect(load).toHaveBeenCalledTimes(4);
  });
});

describe("the readers use it, writes clear it", () => {
  beforeEach(() => {
    vi.mocked(supabase.rpc).mockReset().mockResolvedValue({ data: [], error: null } as never);
  });

  it("two inbox reads at once make one RPC; after a write the next read goes to the database", async () => {
    await Promise.all([myInbox(2), myInbox(2)]);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    await myInbox(3); // another year
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    await rejectTransaction({ id: 1, updated_at: "t" } as never, "사유");
    expect(supabase.rpc).toHaveBeenCalledTimes(3); // the write itself
    await myInbox(2);
    expect(supabase.rpc).toHaveBeenCalledTimes(4);
  });

  it("categories of two organizations are cached apart", async () => {
    const select = vi.fn(() => ({ eq: () => ({ order: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }) }));
    vi.mocked(supabase.from).mockReturnValue({ select } as never);
    await Promise.all([listCategories(1), listCategories(1), listCategories(2)]);
    expect(select).toHaveBeenCalledTimes(2);
  });

  it("the bank screen and its deposit list read the same year's bank rows once (and the transactions once)", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "lt", "order", "gt", "is"]) chain[m] = vi.fn(() => chain);
    chain.range = vi.fn(() => Promise.resolve({ data: [{ id: 1 }], error: null, count: 1 }));
    vi.mocked(supabase.from).mockReturnValue(chain as never);
    const a = listBankRows(1, "2026-01-01", "2026-12-31");
    const b = await listBankRows(1, "2026-01-01", "2026-12-31"); // 250 ms later in the real screens: still within the cache time
    expect(await a).toBe(b);
    expect(chain.range).toHaveBeenCalledTimes(1);
    await listBankRows(2, "2026-01-01", "2026-12-31");
    expect(chain.range).toHaveBeenCalledTimes(2);
  });

  it("the evidence count is shared the same way", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "gt", "is"]) chain[m] = vi.fn(() => chain);
    chain.lt = vi.fn(() => Promise.resolve({ error: null, count: 4 }));
    vi.mocked(supabase.from).mockReturnValue(chain as never);
    await expect(Promise.all([countEvidenceNeeded(1, "2026-01-01", "2026-12-31"), countEvidenceNeeded(1, "2026-01-01", "2026-12-31")])).resolves.toEqual([4, 4]);
    expect(chain.lt).toHaveBeenCalledTimes(1);
  });
});
