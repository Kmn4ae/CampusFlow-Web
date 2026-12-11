import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { evidenceUrl, isPdf } from "../../lib/db/ledger";
import EvidenceView from "../EvidenceView";

vi.mock("../../lib/db/ledger");

afterEach(() => {
  vi.useRealTimers();
});

it("recovers when a later renewal succeeds after a failure", async () => {
  vi.useFakeTimers();
  vi.mocked(isPdf).mockReturnValue(false);
  vi.mocked(evidenceUrl).mockRejectedValueOnce(new Error("x")).mockResolvedValue("https://signed/1");
  render(<EvidenceView path="u1/evidence/a.jpg" />);
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent("증빙을 불러오지 못했습니다.");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("img", { name: "증빙" })).toHaveAttribute("src", "https://signed/1");
});
