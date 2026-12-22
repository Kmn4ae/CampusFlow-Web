import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import ExtraEvidencesField, { planEvidenceSync, type ExtraDraft } from "../ExtraEvidencesField";
import type { TransactionEvidence } from "../../types/ledger";

const api = vi.hoisted(() => ({ heicToJpeg: vi.fn() }));
vi.mock("../../lib/api", async (orig) => ({ ...(await orig<typeof import("../../lib/api")>()), heicToJpeg: api.heicToJpeg }));
vi.mock("../EvidenceView", () => ({ default: () => null }));

const row = (id: number, path: string, hash = `h${id}`): TransactionEvidence => ({ id, org_id: 1, transaction_id: 7, label: `L${id}`, path, file_hash: hash, created_at: "" });
const f = new File(["x"], "a.jpg");
const g = new File(["y"], "b.jpg");

describe("planEvidenceSync", () => {
  it("저장된 것은 그대로 두고, 폼에서 뺀 것만 떼며, 새 파일만 붙인다", () => {
    const current = [row(1, "me/evidence/1.jpg"), row(2, "me/evidence/2.jpg")];
    const drafts: ExtraDraft[] = [
      { key: "a", kind: "saved", row: current[0] },
      { key: "b", kind: "new", file: f, label: "통장사본" },
    ];
    const plan = planEvidenceSync(current, drafts, () => undefined);
    expect(plan.remove.map((r) => r.id)).toEqual([2]);
    expect(plan.add.map((d) => d.key)).toEqual(["b"]);
  });

  it("재시도: 이미 올려 붙인 파일은 다시 붙이지 않는다(서버에 같은 경로가 있음)", () => {
    const current = [row(1, "me/evidence/up.jpg")];
    const drafts: ExtraDraft[] = [{ key: "b", kind: "new", file: f, label: "x" }, { key: "c", kind: "new", file: g, label: "y" }];
    const plan = planEvidenceSync(current, drafts, (file) => (file === f ? "me/evidence/up.jpg" : undefined));
    expect(plan.add.map((d) => d.key)).toEqual(["c"]);
    expect(plan.remove).toEqual([]); // the retried upload is kept, not taken off
  });

  it("수정본이 이어받는 원본 증빙은 새 행에 아직 없을 때만 붙이고, 이미 있으면 건너뛴다", () => {
    const orig = row(9, "other/evidence/o.jpg", "orig");
    const drafts: ExtraDraft[] = [{ key: "i", kind: "inherit", row: orig, label: "통장사본" }];
    expect(planEvidenceSync([], drafts, () => undefined).add.map((d) => d.key)).toEqual(["i"]);
    expect(planEvidenceSync([row(1, "other/evidence/o.jpg")], drafts, () => undefined).add).toEqual([]);
  });

  it("카테고리를 환불에서 바꾸면(drafts 빈 배열) 저장된 것을 모두 뗀다", () => {
    expect(planEvidenceSync([row(1, "a"), row(2, "b")], [], () => undefined).remove).toHaveLength(2);
  });
});

describe("ExtraEvidencesField: 아이폰 사진", () => {
  const jpeg = (name: string) => new File(["j"], name, { type: "image/jpeg" });
  const newDraft = (key: string, file: File): ExtraDraft => ({ key, kind: "new", file, label: "x" });

  it("HEIC는 JPEG로 바꿔서 목록에 더하고, 일반 사진은 그대로 더한다(앞의 것은 남는다)", async () => {
    api.heicToJpeg.mockReset().mockResolvedValue(jpeg("IMG.jpg"));
    const seen: ExtraDraft[][] = [];
    function Parent() {
      const [d, setD] = useState<ExtraDraft[]>([]);
      return <ExtraEvidencesField drafts={d} onChange={(next) => (seen.push(next), setD(next))} />;
    }
    const user = userEvent.setup();
    render(<Parent />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "IMG.HEIC"));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0][0]).toMatchObject({ kind: "new", file: { name: "IMG.jpg", type: "image/jpeg" } });
    api.heicToJpeg.mockClear();
    await user.upload(screen.getByLabelText(/파일/), jpeg("plain.jpg"));
    expect(api.heicToJpeg).not.toHaveBeenCalled();
    expect(seen[1].map((x) => (x.kind === "new" ? x.file.name : ""))).toEqual(["IMG.jpg", "plain.jpg"]);
  });

  it("한 건이 끝나 다시 그려져도 아직 반영되지 않은 앞 결과를 잃지 않는다", async () => {
    const done: Array<(f: File) => void> = [];
    api.heicToJpeg.mockReset().mockImplementation(() => new Promise<File>((r) => done.push(r)));
    const onChange = vi.fn(); // a parent that has not taken the first result yet
    const user = userEvent.setup();
    render(<ExtraEvidencesField drafts={[]} onChange={onChange} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "one.heic"));
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "two.heic"));
    await waitFor(() => expect(done).toHaveLength(2));
    done[0](jpeg("one.jpg"));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    await screen.findByText("사진을 변환하는 중…"); // the field re-rendered on its own (note changed) while the second is pending
    done[1](jpeg("two.jpg"));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect((onChange.mock.calls[1][0] as ExtraDraft[]).map((x) => (x.kind === "new" ? x.file.name : ""))).toEqual(["one.jpg", "two.jpg"]);
  });

  it("다른 사진의 변환 실패 안내는 성공한 변환이 지우지 않는다", async () => {
    const done: Array<{ ok(f: File): void; fail(e: Error): void }> = [];
    api.heicToJpeg.mockReset().mockImplementation(() => new Promise<File>((ok, fail) => done.push({ ok, fail })));
    const user = userEvent.setup();
    render(<ExtraEvidencesField drafts={[]} onChange={() => {}} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "bad.heic"));
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "good.heic"));
    await waitFor(() => expect(done).toHaveLength(2));
    done[0].fail(new Error("파일을 처리할 수 없습니다."));
    expect(await screen.findByText("파일을 처리할 수 없습니다.")).toBeInTheDocument();
    done[1].ok(jpeg("good.jpg"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("파일을 처리할 수 없습니다.")).toBeInTheDocument();
  });

  it("변환 실패는 사유만 보이고 목록은 그대로다", async () => {
    api.heicToJpeg.mockReset().mockRejectedValue(new Error("파일을 처리할 수 없습니다."));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ExtraEvidencesField drafts={[]} onChange={onChange} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "bad.heic"));
    expect(await screen.findByText("파일을 처리할 수 없습니다.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("변환하는 동안 목록이 바뀌었으면 바뀐 목록에 더한다(다른 증빙을 지우지 않는다)", async () => {
    let finish!: (f: File) => void;
    api.heicToJpeg.mockReset().mockReturnValue(new Promise<File>((r) => (finish = r)));
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ExtraEvidencesField drafts={[]} onChange={onChange} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "slow.heic"));
    expect(await screen.findByText("사진을 변환하는 중…")).toBeInTheDocument();
    const other = newDraft("o", jpeg("other.jpg"));
    rerender(<ExtraEvidencesField drafts={[other]} onChange={onChange} />); // another file was added while the first converts
    finish(jpeg("slow.jpg"));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect((onChange.mock.calls[0][0] as ExtraDraft[]).map((d) => (d.kind === "new" ? d.file.name : ""))).toEqual(["other.jpg", "slow.jpg"]);
  });

  it("변환 두 건이 같은 틱에 끝나도 서로를 지우지 않는다", async () => {
    const done: Array<(f: File) => void> = [];
    api.heicToJpeg.mockReset().mockImplementation(() => new Promise<File>((r) => done.push(r)));
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ExtraEvidencesField drafts={[]} onChange={onChange} />); // the parent has not rendered between the two completions
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "one.heic"));
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "two.heic"));
    await waitFor(() => expect(done).toHaveLength(2));
    done[0](jpeg("one.jpg"));
    done[1](jpeg("two.jpg"));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect((onChange.mock.calls[1][0] as ExtraDraft[]).map((d) => (d.kind === "new" ? d.file.name : ""))).toEqual(["one.jpg", "two.jpg"]);
  });

  it("아홉 개가 있을 때 변환 두 건이 끝나면 열 번째까지만 더한다", async () => {
    const done: Array<(f: File) => void> = [];
    api.heicToJpeg.mockReset().mockImplementation(() => new Promise<File>((r) => done.push(r)));
    const onChange = vi.fn();
    const user = userEvent.setup();
    const nine = Array.from({ length: 9 }, (_, i) => newDraft(`k${i}`, jpeg(`f${i}.jpg`)));
    render(<ExtraEvidencesField drafts={nine} onChange={onChange} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "one.heic"));
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "two.heic"));
    await waitFor(() => expect(done).toHaveLength(2));
    done[0](jpeg("one.jpg"));
    done[1](jpeg("two.jpg"));
    expect(await screen.findByText(/최대 10개/)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0][0] as ExtraDraft[])).toHaveLength(10);
  });

  it("변환 중에는 바쁘다고 알리고, 끝나거나 실패하면 알린다", async () => {
    let finish!: (f: File) => void;
    api.heicToJpeg.mockReset().mockReturnValueOnce(new Promise<File>((r) => (finish = r))).mockRejectedValueOnce(new Error("x"));
    const busy = vi.fn();
    const user = userEvent.setup();
    render(<ExtraEvidencesField drafts={[]} onChange={() => {}} onBusyChange={busy} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "a.heic"));
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(true));
    finish(jpeg("a.jpg"));
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "b.heic"));
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false)); // a failure also ends it
    expect(busy.mock.calls.map((c) => c[0])).toEqual([true, false, true, false]);
  });

  it("변환하는 동안 10개가 다 찼으면 더하지 않고 알린다", async () => {
    let finish!: (f: File) => void;
    api.heicToJpeg.mockReset().mockReturnValue(new Promise<File>((r) => (finish = r)));
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ExtraEvidencesField drafts={[]} onChange={onChange} />);
    await user.upload(screen.getByLabelText(/파일/), new File(["h"], "slow.heic"));
    await screen.findByText("사진을 변환하는 중…");
    rerender(<ExtraEvidencesField drafts={Array.from({ length: 10 }, (_, i) => newDraft(`k${i}`, jpeg(`f${i}.jpg`)))} onChange={onChange} />);
    finish(jpeg("slow.jpg"));
    expect(await screen.findByText(/최대 10개/)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

it("저장 중(disabled)에는 끌어다 놓은 파일도 받지 않는다", () => {
  const onChange = vi.fn();
  render(<ExtraEvidencesField drafts={[]} disabled onChange={onChange} />);
  fireEvent.drop(screen.getByText("추가 증빙 파일").closest("label")!, { dataTransfer: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } });
  expect(onChange).not.toHaveBeenCalled();
});
