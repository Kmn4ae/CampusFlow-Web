import { useEffect, useId, useMemo, useRef, useState } from "react";
import { decodeText, parseTable } from "../lib/tableText";
import { notify } from "./Toast";
import Alert from "./ui/Alert";
import Button from "./ui/Button";
import FileDropzone from "./ui/FileDropzone";
import FormField from "./ui/FormField";
import Select from "./ui/Select";
import { Table, Td, Th } from "./ui/Table";
import Textarea from "./ui/Textarea";

export interface ColumnSpec {
  key: string;
  label: string;
  optional?: boolean; // may stay "선택 안 함" (its value is then "")
  guess: RegExp; // matched against the header row to preselect the column
  guessValue?: RegExp; // matched against the first data row when no header row is present
}

function looksLikeHeader(row: string[], columns: ColumnSpec[]): boolean {
  return row.some((cell) => columns.some((c) => c.guess.test(cell.trim())));
}

function guessColumns(head: string[], columns: ColumnSpec[], header: boolean): number[] {
  if (header) return columns.map((c) => head.findIndex((h) => c.guess.test(h)));
  const used = new Set<number>();
  const out = columns.map(() => -1);
  // 1) Columns with explicit value patterns (e.g., 학번, 학적 상태, 금액)
  columns.forEach((c, ci) => {
    if (!c.guessValue) return;
    const found = head.findIndex((cell, i) => !used.has(i) && c.guessValue!.test(cell.trim()));
    if (found >= 0) {
      out[ci] = found;
      used.add(found);
    }
  });
  // 2) Remaining required columns (e.g., 이름) take the first unused column
  columns.forEach((c, ci) => {
    if (out[ci] >= 0 || c.optional) return;
    const found = head.findIndex((_, i) => !used.has(i));
    if (found >= 0) {
      out[ci] = found;
      used.add(found);
    }
  });
  return out;
}

/**
 * The department's table, pasted from Excel or read from a CSV file, with the user picking which column is which.
 * Only the picked columns leave this component (other columns, e.g. phone numbers, are never sent anywhere).
 * onRows gets the mapped, trimmed rows, or [] while nothing usable is entered.
 */
export default function TableInput({
  columns,
  example,
  disabled,
  onRows,
}: {
  columns: ColumnSpec[];
  example?: { header: string[]; rows: string[][] }; // made-up lines in the shape the columns are guessed from
  disabled?: boolean;
  onRows(rows: Record<string, string>[]): void;
}) {
  const [text, setText] = useState("");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const checkboxId = useId();
  const [headerOverride, setHeaderOverride] = useState<boolean | null>(null);
  const reads = useRef(0); // a file read that finishes after newer input must not replace it
  const table = useMemo(() => parseTable(text), [text]);
  const width = Math.max(0, ...table.map((r) => r.length));
  const head = table[0] ?? [];
  const header = headerOverride ?? (table.length > 0 && looksLikeHeader(head, columns));
  const [picks, setPicks] = useState<Record<string, number>>({});
  const guessed = useMemo(() => guessColumns(head, columns, header), [head, columns, header]);
  // A column the user has not picked uses header or value auto-detection
  const idx = columns.map((c, i) => picks[c.key] ?? guessed[i]);
  const idxKey = idx.join(",");
  const rows = useMemo(() => {
    const body = header ? table.slice(1) : table;
    if (columns.some((c, i) => !c.optional && idx[i] < 0)) return [];
    return body.map((r) => Object.fromEntries(columns.map((c, i) => [c.key, (r[idx[i]] ?? "").trim()])));
  }, [table, header, idxKey, columns]); // idx is read through idxKey
  useEffect(() => onRows(rows), [rows]); // onRows: the parent's setter

  async function readFile(file: File) {
    const read = ++reads.current;
    setFileNote(null);
    try {
      const decoded = decodeText(await file.arrayBuffer());
      if (read !== reads.current) return;
      setText(decoded);
      setFileName(file.name);
      setHeaderOverride(null);
      setPicks({});
    } catch {
      if (read === reads.current) setFileNote("파일을 읽지 못했습니다. 엑셀에서 'CSV'로 저장한 파일인지 확인해 주세요.");
    }
  }

  // A drop is not filtered by `accept`: an .xlsx would be read as text
  function pickFile(file: File) {
    reads.current++; // the newest pick wins: a file still being read must not arrive after this one is refused
    if (!file.name.toLowerCase().endsWith(".csv")) return setFileNote("CSV 파일(.csv)만 올릴 수 있습니다. 엑셀에서 파일 형식을 'CSV'로 골라 저장해 주세요.");
    void readFile(file);
  }

  // The header line only: a sample line left in the sheet would overwrite a real 학번
  async function copyHeader() {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(example!.header.join("\t"));
      notify("머리글 줄을 복사했습니다. 엑셀에 붙여넣고 아랫줄부터 내용을 채워 주세요.");
    } catch {
      setCopyFailed(true);
    }
  }

  const colName = (i: number) => (header && head[i]?.trim() ? `${i + 1}열 · ${head[i].trim()}` : `${i + 1}열`);
  return (
    <div className="space-y-3 text-sm">
      {example && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-ink-muted">붙여넣기 예시(가상의 값)</p>
            <Button size="sm" onClick={() => void copyHeader()}>양식 복사</Button>
          </div>
          <Table aria-label="붙여넣기 예시" className="whitespace-nowrap">
            <thead>
              <tr>{example.header.map((h) => <Th key={h}>{h}</Th>)}</tr>
            </thead>
            <tbody>
              {example.rows.map((r) => (
                <tr key={r.join()}>{r.map((v, i) => <Td key={i} className="text-ink-muted">{v}</Td>)}</tr>
              ))}
            </tbody>
          </Table>
          <p className="text-xs text-ink-muted">'양식 복사'는 머리글 줄만 복사합니다.</p>
          {copyFailed && (
            <Alert tone="warning" role="alert">복사하지 못했습니다. 예시의 머리글 줄을 직접 선택해 복사해 주세요.</Alert>
          )}
        </div>
      )}
      <FormField label="엑셀에서 표를 복사해 붙여넣기">
        <Textarea
          className="h-28 font-mono"
          value={text}
          disabled={disabled}
          onChange={(e) => {
            reads.current++;
            setText(e.target.value);
            setFileName(null);
            setHeaderOverride(null);
            setPicks({});
          }}
        />
      </FormField>
      <FileDropzone label="또는 CSV 파일" accept=".csv,text/csv" disabled={disabled} fileName={fileName} onPick={pickFile} />
      {fileNote && <Alert tone="danger" role="alert">{fileNote}</Alert>}
      {table.length > 0 && (
        <div className="space-y-3 rounded-lg bg-surface-muted p-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              id={checkboxId}
              name={checkboxId}
              className="h-4 w-4 accent-brand"
              checked={header}
              onChange={(e) => setHeaderOverride(e.target.checked)}
            />
            첫 줄은 열 이름
          </label>
          <div className="flex flex-wrap gap-3">
            {columns.map((c, ci) => (
              <FormField key={c.key} label={c.label} className="w-40 max-w-full">
                <Select value={idx[ci]} onChange={(e) => setPicks((p) => ({ ...p, [c.key]: Number(e.target.value) }))}>
                  <option value={-1}>{c.optional ? "선택 안 함" : "열 고르기"}</option>
                  {Array.from({ length: width }, (_, i) => (
                    <option key={i} value={i}>{colName(i)}</option>
                  ))}
                </Select>
              </FormField>
            ))}
          </div>
          <p className="text-xs text-ink-muted">
            {(header ? table.length - 1 : table.length)}줄
          </p>
        </div>
      )}
    </div>
  );
}
