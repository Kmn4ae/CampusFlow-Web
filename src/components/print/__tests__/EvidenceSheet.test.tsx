import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EvidenceSheet from "../EvidenceSheet";
import type { EvidenceItem, EvidenceSheetData } from "../../../types/settlement";

const item = (id: number, over: Partial<EvidenceItem> = {}): EvidenceItem => ({
  id,
  occurred_on: "2026-03-0" + ((id % 9) + 1),
  summary: `적요${id}`,
  amount: id * 1000,
  path: `u/evidence/${id}.jpg`,
  ...over,
});

const data = (n: number, over: Partial<EvidenceSheetData> = {}): EvidenceSheetData => ({
  images: Array.from({ length: n }, (_, i) => item(i + 1)),
  pdfs: [],
  missing: [],
  studentMoneyOmitted: 0,
  ...over,
});

const urlsFor = (d: EvidenceSheetData) => new Map(d.images.map((i) => [i.path, `https://signed/${i.id}`]));

function Harness({ d, onReady = () => {} }: { d: EvidenceSheetData; onReady?: (r: boolean) => void }) {
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return <EvidenceSheet data={d} urls={urlsFor(d)} excluded={excluded} onToggle={toggle} onReadyChange={onReady} />;
}

const pagesOf = (c: HTMLElement) => c.querySelectorAll(".grid-cols-2");

describe("EvidenceSheet", () => {
  it("splits photos four per page and puts break-after-page on all but the last page", () => {
    const { container } = render(<Harness d={data(5)} />);
    const pages = pagesOf(container);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelectorAll("img")).toHaveLength(4);
    expect(pages[1].querySelectorAll("img")).toHaveLength(1);
    expect(pages[0].className).toContain("break-after-page");
    expect(pages[1].className).not.toContain("break-after-page");
  });

  it("prints a caption with date, summary, amount and transaction number", () => {
    render(<Harness d={data(1, { images: [item(7, { occurred_on: "2026-03-05", summary: "회의 다과", amount: 12000 })] })} />);
    expect(screen.getByText("2026-03-05 · 회의 다과 · 12,000원 (거래 #7)")).toBeTruthy();
    expect((screen.getByAltText("증빙 7") as HTMLImageElement).src).toBe("https://signed/7");
  });

  it("takes a photo out of the grid, lists it as excluded, and puts it back", () => {
    const { container } = render(<Harness d={data(5)} />);
    fireEvent.click(screen.getByLabelText("증빙 2 빼기"));
    expect(screen.queryByAltText("증빙 2")).toBeNull();
    // 4 photos left: one page
    expect(pagesOf(container)).toHaveLength(1);
    // screen-only section and the printed last-page list both show it
    expect(screen.getByLabelText("증빙 2 다시 넣기")).toBeTruthy();
    const heading = screen.getByRole("heading", { name: "제외한 증빙" });
    expect(within(heading.parentElement!).getByText(/거래 #2\)/)).toBeTruthy();
    // the last page now exists, so the photo page breaks
    expect(pagesOf(container)[0].className).toContain("break-after-page");

    fireEvent.click(screen.getByLabelText("증빙 2 다시 넣기"));
    expect(screen.getByAltText("증빙 2")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "제외한 증빙" })).toBeNull();
    expect(pagesOf(container)).toHaveLength(2);
  });

  it("calls onToggle with the transaction id", () => {
    const d = data(2);
    const onToggle = vi.fn();
    render(<EvidenceSheet data={d} urls={urlsFor(d)} excluded={new Set()} onToggle={onToggle} onReadyChange={() => {}} />);
    fireEvent.click(screen.getByLabelText("증빙 1 빼기"));
    expect(onToggle).toHaveBeenCalledWith(1);
  });

  it("lists missing evidence, PDFs and the student-money notice on the last page", () => {
    render(
      <Harness
        d={data(1, {
          missing: [item(20, { summary: "간식", amount: 3000, path: "" })],
          pdfs: [item(21, { summary: "세금계산서", path: "u/evidence/21.pdf" })],
          studentMoneyOmitted: 3,
        })}
      />,
    );
    const missing = screen.getByRole("heading", { name: "증빙 없음" }).parentElement!;
    expect(within(missing).getByText(/간식 · 3,000원 \(거래 #20\)/)).toBeTruthy();
    const pdfs = screen.getByRole("heading", { name: "PDF 증빙(사진이 아니라 별도 첨부)" }).parentElement!;
    expect(within(pdfs).getByText(/세금계산서/)).toBeTruthy();
    expect(screen.getByText("학생 관련 거래 3건은 증빙철에서 제외했습니다.")).toBeTruthy();
  });

  it("makes no list page when every list is empty", () => {
    render(<Harness d={data(1)} />);
    expect(screen.queryByRole("heading", { name: "증빙 없음" })).toBeNull();
    expect(screen.queryByText(/학생 관련 거래/)).toBeNull();
  });

  it("shows a message in the cell when the URL is missing", () => {
    const d = data(1);
    render(<EvidenceSheet data={d} urls={new Map()} excluded={new Set()} onToggle={() => {}} onReadyChange={() => {}} />);
    expect(screen.getByText("사진을 불러오지 못했습니다")).toBeTruthy();
    expect(screen.queryByAltText("증빙 1")).toBeNull();
  });

  it("reports ready only after every printable photo loaded or failed", () => {
    const onReady = vi.fn();
    render(<Harness d={data(2)} onReady={onReady} />);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenLastCalledWith(false);
    fireEvent.load(screen.getByAltText("증빙 1"));
    expect(onReady).toHaveBeenCalledTimes(1);
    fireEvent.error(screen.getByAltText("증빙 2"));
    expect(onReady).toHaveBeenCalledTimes(2);
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it("recomputes readiness when a pending photo is taken out", () => {
    const onReady = vi.fn();
    render(<Harness d={data(2)} onReady={onReady} />);
    fireEvent.load(screen.getByAltText("증빙 1"));
    fireEvent.click(screen.getByLabelText("증빙 2 빼기"));
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it("is ready at once when there is nothing to print, and shows the empty message", () => {
    const onReady = vi.fn();
    render(<Harness d={data(0)} onReady={onReady} />);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith(true);
    expect(screen.getByText("인쇄할 증빙 사진이 없습니다.")).toBeTruthy();
  });
});
