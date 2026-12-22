import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Upload, X } from "lucide-react";
import { ALLOWED_EXTENSIONS, MAX_BATCH_FILES, batchReceipts, fileError, heicToJpeg, isHeic, ocrReceipt } from "../lib/api";
import type { BatchFileOutcome, ReceiptOut } from "../types/receipt";
import ReceiptEditor from "./ReceiptEditor";

type Status = "queued" | "running" | "ok" | "duplicate" | "skipped" | "error" | "saved";

interface QueueItem {
  id: number;
  file: File;
  status: Status;
  receipt: ReceiptOut | null;
  error: string | null;
  orgId?: number; // the org selected when this file's reading started; its confirm goes to the same one
}

const LABEL: Record<Status, string> = {
  queued: "대기",
  running: "인식 중",
  ok: "완료",
  duplicate: "중복",
  skipped: "건너뜀",
  error: "오류",
  saved: "저장됨",
};

const BADGE: Record<Status, string> = {
  queued: "bg-slate-100 text-slate-700",
  running: "bg-blue-100 text-blue-800",
  ok: "bg-green-100 text-green-800",
  duplicate: "bg-amber-100 text-amber-800",
  skipped: "bg-slate-200 text-slate-700",
  error: "bg-red-100 text-red-800",
  saved: "bg-emerald-200 text-emerald-900",
};

const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");

function fromOutcome(o: BatchFileOutcome | undefined): Pick<QueueItem, "status" | "receipt" | "error"> {
  if (!o) return { status: "error", receipt: null, error: "결과를 받지 못했습니다." };
  const status: Status = o.status === "ok" && o.receipt_id !== null ? "saved" : o.status;
  return { status, receipt: o.receipt, error: o.status === "error" ? (o.error ?? "처리 중 오류가 발생했습니다.") : null };
}

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let u: string | null = null;
    let stale = false;
    setUrl(null);
    setFailed(false);
    // A HEIC is read by the server as it is (only the preview needs a JPEG); a failed preview does not stop the reading
    const source = isHeic(file) ? heicToJpeg(file) : Promise.resolve(file);
    source
      .then((f) => {
        if (stale) return;
        // PDFs get a fixed MIME type: whatever the file really holds, the frame renders it as PDF, never as HTML
        u = URL.createObjectURL(isPdf(f) ? new Blob([f], { type: "application/pdf" }) : f);
        setUrl(u);
      })
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
      if (u) URL.revokeObjectURL(u); // runs on file change, removal and unmount
    };
  }, [file]);
  if (failed) return <p className="text-xs text-slate-500">미리보기를 만들 수 없습니다. 인식은 그대로 진행할 수 있습니다.</p>;
  if (!url) return isHeic(file) ? <p className="text-xs text-slate-500">미리보기를 만드는 중…</p> : null;
  return isPdf(file) ? (
    <iframe src={url} title={`${file.name} 미리보기`} className="h-96 w-full rounded border" />
  ) : (
    <img src={url} alt={`${file.name} 미리보기`} className="max-h-96 w-full rounded border object-contain" />
  );
}

export default function UploadWorkbench({ orgId }: { orgId?: number }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [autoSave, setAutoSave] = useState(false);
  const [running, setRunning] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const nextId = useRef(0);

  const patch = (ids: number[], fn: (q: QueueItem) => Partial<QueueItem>) =>
    setQueue((qs) => qs.map((q) => (ids.includes(q.id) ? { ...q, ...fn(q) } : q)));

  const addFiles = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const errs: string[] = [];
    const valid: QueueItem[] = [];
    let room = MAX_BATCH_FILES - queue.length;
    for (const file of files) {
      const err = fileError(file);
      if (err) errs.push(`${file.name}: ${err}`);
      else if (room <= 0) errs.push(`${file.name}: 한 번에 최대 ${MAX_BATCH_FILES}개까지만 올릴 수 있습니다.`);
      else {
        room--;
        valid.push({ id: nextId.current++, file, status: "queued", receipt: null, error: null });
      }
    }
    setErrors(errs);
    if (valid.length === 0) return;
    setQueue((qs) => [...qs, ...valid]);
    setSelectedId((s) => s ?? valid[0].id);
  };

  const remove = (id: number) => {
    setQueue((qs) => qs.filter((q) => q.id !== id));
    setSelectedId((s) => (s === id ? null : s));
  };

  const start = async () => {
    const todo = queue.filter((q) => q.status === "queued" || q.status === "error");
    if (todo.length === 0 || running) return;
    const ids = todo.map((q) => q.id);
    setRunning(true);
    // an item being (re)run holds no receipt: the batch API sends none with an error, so orgId never relabels an old one
    patch(ids, () => ({ status: "running", error: null, orgId }));
    try {
      if (todo.length === 1 && !autoSave) {
        const receipt = await ocrReceipt(todo[0].file, orgId);
        patch(ids, () => ({ status: receipt.duplicate_of_id !== null ? "duplicate" : "ok", receipt }));
      } else {
        const outcomes = await batchReceipts(
          todo.map((q) => q.file),
          autoSave,
          orgId,
        );
        const byId = new Map(ids.map((id, i) => [id, outcomes[i]]));
        patch(ids, (q) => fromOutcome(byId.get(q.id)));
      }
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : "인식 중 오류가 발생했습니다.";
      patch(ids, () => ({ status: "error", error: msg }));
    } finally {
      setRunning(false);
    }
  };

  const selected = queue.find((q) => q.id === selectedId) ?? null;
  const pending = queue.some((q) => q.status === "queued" || q.status === "error");

  return (
    <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
      <div className="space-y-3">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
          className="rounded border-2 border-dashed border-slate-300 p-4 text-center text-sm text-slate-600 focus-within:ring-2 focus-within:ring-blue-500"
        >
          <Upload className="mx-auto mb-1" size={20} />
          <p>영수증 파일을 끌어다 놓거나</p>
          <label className="cursor-pointer text-blue-700 underline">
            파일 선택
            <input
              type="file"
              multiple
              className="sr-only"
              aria-label="영수증 파일"
              accept={ALLOWED_EXTENSIONS.join(",")}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
          <p className="mt-1 text-xs">PDF, JPG, PNG, WEBP · 최대 {MAX_BATCH_FILES}개</p>
        </div>

        {errors.length > 0 && (
          <ul role="alert" className="space-y-0.5 text-sm text-red-700">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}

        <ul className="space-y-1">
          {queue.map((q) => (
            <li
              key={q.id}
              className={`flex items-center gap-1 rounded border p-1 text-sm ${q.id === selectedId ? "border-blue-500 bg-blue-50" : "border-slate-200"}`}
            >
              <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setSelectedId(q.id)} title={q.error ?? q.file.name}>
                {q.file.name}
              </button>
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${BADGE[q.status]}`}>{LABEL[q.status]}</span>
              <button
                type="button"
                aria-label={`${q.file.name} 제거`}
                disabled={running}
                onClick={() => remove(q.id)}
                className="shrink-0 p-1 text-slate-500 hover:text-red-600 disabled:opacity-50"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={autoSave} disabled={running} onChange={(e) => setAutoSave(e.target.checked)} />
          자동 저장
        </label>
        <button
          type="button"
          onClick={start}
          disabled={running || !pending}
          className="flex w-full items-center justify-center gap-1 rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          {running && <LoaderCircle size={14} className="animate-spin" />}
          인식 시작
        </button>
      </div>

      <div className="min-w-0 space-y-3">
        {selected?.error && <p role="alert" className="text-sm text-red-700">{selected.error}</p>}
        {!selected && <p className="text-sm text-slate-500">왼쪽에서 파일을 추가하고 선택하세요.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          {selected && <Preview file={selected.file} />}
          {/* every editor stays mounted (hidden unless selected) so unsaved edits survive switching/removal of others */}
          <div>
            {queue.map(
              (q) =>
                q.receipt && (
                  <div key={q.id} hidden={q.id !== selectedId}>
                    <ReceiptEditor
                      receipt={q.receipt}
                      file={q.file}
                      orgId={q.orgId}
                      onSaved={(res) => res && patch([q.id], () => ({ status: "saved" }))}
                    />
                  </div>
                ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
