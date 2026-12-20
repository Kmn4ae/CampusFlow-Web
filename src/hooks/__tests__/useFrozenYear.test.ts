import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listClosings } from "../../lib/db/closing";
import { makeCtx, year } from "../../test/orgFixtures";
import type { FiscalYearClosing } from "../../types/closing";
import { useFrozenYear } from "../useFrozenYear";

vi.mock("../../lib/db/closing");

const requested = { id: 5, status: "requested" } as FiscalYearClosing;
const ctxOf = (id: number, status: "open" | "closed" = "open") => makeCtx({ year: year(id, 2020 + id, { status }) });

beforeEach(() => {
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [requested], names: new Map() });
});

describe("useFrozenYear", () => {
  it("열린 연도의 요청 중인 마감을 돌려주고, 닫힌 연도에서는 null", async () => {
    const { result, rerender } = renderHook(({ c }) => useFrozenYear(c), { initialProps: { c: ctxOf(1) } });
    await waitFor(() => expect(result.current?.id).toBe(5));
    rerender({ c: ctxOf(1, "closed") });
    expect(result.current).toBeNull();
  });

  it("연도를 바꾼 바로 그 렌더에서 이전 연도의 마감을 돌려주지 않는다", async () => {
    const { result, rerender } = renderHook(({ c }) => useFrozenYear(c), { initialProps: { c: ctxOf(1) } });
    await waitFor(() => expect(result.current).not.toBeNull());
    vi.mocked(listClosings).mockReturnValue(new Promise(() => {})); // the new year is still loading
    rerender({ c: ctxOf(2) });
    expect(result.current).toBeNull();
  });
});
