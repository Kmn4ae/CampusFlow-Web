import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PdfDownloadButton from "../PdfDownloadButton";

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};
const view = (scope: string, download: () => Promise<void>, disabled = false) => (
  <PdfDownloadButton label="PDF 받기" scope={scope} disabled={disabled} download={download} />
);

describe("PdfDownloadButton", () => {
  it("shows progress while the server works, then frees the button", async () => {
    const d = deferred();
    render(view("1:2", () => d.promise));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    expect(screen.getByRole("button", { name: "PDF 만드는 중…" })).toBeDisabled();
    d.resolve();
    expect(await screen.findByRole("button", { name: "PDF 받기" })).toBeEnabled();
  });

  it("shows the reason when it fails and clears it on the next try", async () => {
    const retry = deferred();
    const download = vi.fn().mockRejectedValueOnce(new Error("증빙 사진이 너무 많습니다")).mockReturnValue(retry.promise);
    render(view("1:2", download));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("증빙 사진이 너무 많습니다");
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    expect(screen.queryByRole("alert")).toBeNull(); // gone as soon as the new try starts, not when it ends
    retry.resolve();
    await waitFor(() => expect(screen.getByRole("button", { name: "PDF 받기" })).toBeEnabled());
  });

  it("is off when told so", () => {
    render(view("1:2", vi.fn(), true));
    expect(screen.getByRole("button", { name: "PDF 받기" })).toBeDisabled();
  });

  it("A → B → A with nothing downloaded in B: the error of the first visit to A does not come back", async () => {
    const { rerender } = render(view("1:2", vi.fn().mockRejectedValue(new Error("옛 오류"))));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    await screen.findByRole("alert");
    rerender(view("1:3", vi.fn()));
    rerender(view("1:2", vi.fn()));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("A → B → A while the first request still runs: the button is free and that request's late failure says nothing", async () => {
    const d = deferred();
    const { rerender } = render(view("1:2", () => d.promise));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    rerender(view("1:3", vi.fn()));
    rerender(view("1:2", vi.fn()));
    expect(screen.getByRole("button", { name: "PDF 받기" })).toBeEnabled();
    await act(async () => {
      d.reject(new Error("첫 방문의 늦은 오류"));
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an old request that finishes after the scope came back does not free a newer one still running", async () => {
    const [d1, d2, d3] = [deferred(), deferred(), deferred()];
    const { rerender } = render(view("1:2", () => d1.promise));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    rerender(view("1:3", () => d2.promise));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    rerender(view("1:2", () => d3.promise)); // back to the first scope: its old request is still running
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    await act(async () => {
      d1.resolve(); // let its continuation run before looking
    });
    expect(screen.getByRole("button", { name: "PDF 만드는 중…" })).toBeDisabled(); // the third request is the one that counts
    d3.resolve();
    await waitFor(() => expect(screen.getByRole("button", { name: "PDF 받기" })).toBeEnabled());
    d2.resolve();
  });

  it("another year: the previous year's error and progress are gone at once, and its late failure says nothing", async () => {
    const d = deferred();
    const first = vi.fn().mockRejectedValue(new Error("2026년도 오류"));
    const { rerender } = render(view("1:2", first));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("2026년도 오류");
    rerender(view("1:3", first));
    expect(screen.queryByRole("alert")).toBeNull(); // no moment with the old text

    rerender(view("1:3", () => d.promise));
    await userEvent.click(screen.getByRole("button", { name: "PDF 받기" }));
    rerender(view("1:4", first)); // switched while the request of 1:3 runs
    expect(screen.getByRole("button", { name: "PDF 받기" })).toBeEnabled();
    d.reject(new Error("2027년도 오류"));
    await waitFor(() => expect(screen.queryByText("2027년도 오류")).toBeNull());
    rerender(view("1:3", first)); // back: it is not stuck on 'making', and the late error is not shown
    expect(screen.getByRole("button", { name: "PDF 받기" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
