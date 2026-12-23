import { useEffect, useRef, useState } from "react";
import EvidenceView from "./EvidenceView";
import Button from "./ui/Button";
import FileDropzone from "./ui/FileDropzone";
import FormField from "./ui/FormField";
import Input from "./ui/Input";
import { ALLOWED_EXTENSIONS, fileError, heicToJpeg, isHeic } from "../lib/api";
import type { TransactionEvidence } from "../types/ledger";

/** One more document of the form: already on this row (saved), the original's taken over by a correction (inherit), or a file picked now (new). */
export type ExtraDraft =
  | { key: string; kind: "saved"; row: TransactionEvidence }
  | { key: string; kind: "inherit"; row: TransactionEvidence; label: string }
  | { key: string; kind: "new"; file: File; label: string };

export const MAX_EXTRA = 10;
const CONVERTING = "사진을 변환하는 중…";
export const MAX_LABEL = 50;
export const LABEL_PRESETS = ["학적변동확인서", "통장사본", "이체확인증"];

/** What the save has to do to make the stored documents match the form: take off the rows no draft keeps, add the rest. */
export function planEvidenceSync(
  current: TransactionEvidence[],
  drafts: ExtraDraft[],
  uploadedPath: (file: File) => string | undefined,
): { remove: TransactionEvidence[]; add: Exclude<ExtraDraft, { kind: "saved" }>[] } {
  // A new file already uploaded by an earlier try is kept too: it may be attached already, and must not be taken off then
  const kept = new Set(drafts.flatMap((d) => (d.kind === "new" ? (uploadedPath(d.file) ?? []) : [d.row.path])));
  const have = new Set(current.map((c) => c.path));
  return {
    remove: current.filter((c) => !kept.has(c.path)),
    add: drafts.flatMap((d) => {
      if (d.kind === "saved") return [];
      const path = d.kind === "inherit" ? d.row.path : uploadedPath(d.file);
      return path !== undefined && have.has(path) ? [] : [d];
    }),
  };
}

let seq = 0;
export const draftKey = () => `d${++seq}`;

/** 추가 증빙: up to ten more documents (학적변동확인서, 통장사본 …), each with a name. No OCR: they are read by roster readers only. */
export default function ExtraEvidencesField({
  drafts,
  disabled,
  onChange,
  onBusyChange,
}: {
  drafts: ExtraDraft[];
  disabled?: boolean;
  onChange(d: ExtraDraft[]): void;
  /** true while a HEIC is being converted: the parent must not save yet, or the file would be left out */
  onBusyChange?(busy: boolean): void;
}) {
  const [label, setLabel] = useState(LABEL_PRESETS[0]);
  const [note, setNote] = useState<string | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const full = drafts.length >= MAX_EXTRA;
  const latest = useRef(drafts); // the list as it is after a slow HEIC conversion, not as it was when the file was picked
  const seen = useRef(drafts);
  if (seen.current !== drafts) latest.current = seen.current = drafts; // only a new list from the parent replaces it, not a local re-render
  const pending = useRef(0);
  const alive = useRef(true);
  const busyCb = useRef(onBusyChange);
  busyCb.current = onBusyChange;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (pending.current > 0) busyCb.current?.(false); // a field that is gone must not leave the form locked
    };
  }, []);

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    const bad = fileError(chosen);
    setNote(bad);
    setFileKey((k) => k + 1);
    if (bad) return;
    let file = chosen;
    const entryLabel = label.trim().slice(0, MAX_LABEL);
    if (isHeic(chosen)) {
      setNote(CONVERTING);
      if (pending.current++ === 0) onBusyChange?.(true);
      try {
        file = await heicToJpeg(chosen); // Storage keeps the picked file and only Safari can draw a HEIC
      } catch (e) {
        if (alive.current) setNote(e instanceof Error ? e.message : "사진을 변환하지 못했습니다.");
        return;
      } finally {
        if (--pending.current === 0 && alive.current) busyCb.current?.(false);
      }
      if (!alive.current) return;
      setNote((n) => (n === CONVERTING && pending.current === 0 ? null : n)); // another file's failure stays on screen
      if (latest.current.length >= MAX_EXTRA) return setNote(`추가 증빙은 최대 ${MAX_EXTRA}개까지 붙일 수 있습니다.`);
    }
    // the parent renders later than a second conversion may finish: build on what this field already handed over
    latest.current = [...latest.current, { key: draftKey(), kind: "new", file, label: entryLabel }];
    onChange(latest.current);
  }

  return (
    <fieldset className="min-w-0 space-y-3 border-t border-surface-muted pt-3 text-sm" disabled={disabled}>
      <legend className="pr-2 font-semibold text-ink">추가 증빙 ({drafts.length}/{MAX_EXTRA})</legend>
      {drafts.length > 0 && (
        <ul className="space-y-3" aria-label="추가 증빙 목록">
          {drafts.map((d) => (
            <li key={d.key} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {d.kind === "saved" ? (
                  <span className="font-medium text-ink">{d.row.label || "(이름 없음)"}</span>
                ) : (
                  <div className="w-48">
                    <Input
                      aria-label="증빙 이름"
                      maxLength={MAX_LABEL}
                      value={d.label}
                      onChange={(e) => onChange(drafts.map((x) => (x.key === d.key && x.kind !== "saved" ? { ...x, label: e.target.value } : x)))}
                    />
                  </div>
                )}
                <span className="min-w-0 break-all text-xs text-ink-muted">
                  {d.kind === "new" ? d.file.name : d.kind === "inherit" ? "원본 거래의 증빙" : "붙어 있음"}
                </span>
                <Button variant="ghost" size="sm" onClick={() => onChange(drafts.filter((x) => x.key !== d.key))}>
                  떼기
                </Button>
              </div>
              {d.kind !== "new" && <EvidenceView path={d.row.path} />}
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            {LABEL_PRESETS.map((p) => (
              <Button key={p} size="sm" onClick={() => setLabel(p)}>
                {p}
              </Button>
            ))}
          </div>
          <FormField label="증빙 이름(50자까지)">
            <Input aria-label="새 증빙 이름" maxLength={MAX_LABEL} value={label} onChange={(e) => setLabel(e.target.value)} />
          </FormField>
          {/* disabled goes to the dropzone itself: a disabled fieldset would still take a dropped file */}
          <FileDropzone
            key={fileKey}
            label="추가 증빙 파일"
            hint="사진·PDF, 10MB 이하"
            accept={ALLOWED_EXTENSIONS.join(",")}
            disabled={disabled}
            onPick={(f) => void pick(f)}
          />
        </div>
      )}
      {full && <p className="text-ink-muted">추가 증빙은 10개까지 붙일 수 있습니다.</p>}
      {note && <p role="alert" className="text-danger">{note}</p>}
    </fieldset>
  );
}
