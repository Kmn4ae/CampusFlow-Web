import { useEffect, useMemo, useRef, useState } from "react";
import { decodeText, parseTable } from "../lib/tableText";

export interface ColumnSpec {
  key: string;
  label: string;
  optional?: boolean; // may stay "선택 안 함" (its value is then "")
  guess: RegExp; // matched against the header row to preselect the column
}

/**
 * The department's table, pasted from Excel or read from a CSV file, with the user picking which column is which.
 * Only the picked columns leave this component (other columns, e.g. phone numbers, are never sent anywhere).
 * onRows gets the mapped, trimmed rows, or [] while nothing usable is entered.
 */
export default function TableInput({
  columns,
  disabled,
  onRows,
}: {
  columns: ColumnSpec[];
  disabled?: boolean;
  onRows(rows: Record<string, string>[]): void;
}) {
  const [text, setText] = useState("");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [header, setHeader] = useState(true);
  const reads = useRef(0); // a file read that finishes after newer input must not replace it
  const table = useMemo(() => parseTable(text), [text]);
  const width = Math.max(0, ...table.map((r) => r.length));
  const head = table[0] ?? [];
  const [picks, setPicks] = useState<Record<string, number>>({});
  // A column the user has not picked: the header cell that looks like it, when the first row is a header
  const idx = columns.map((c) => picks[c.key] ?? (header ? head.findIndex((h) => c.guess.test(h)) : -1));
  const idxKey = idx.join(",");
  const rows = useMemo(() => {
    const body = header ? table.slice(1) : table;
    if (columns.some((c, i) => !c.optional && idx[i] < 0)) return [];
    return body.map((r) => Object.fromEntries(columns.map((c, i) => [c.key, (r[idx[i]] ?? "").trim()])));
  }, [table, header, idxKey, columns]); // idx is read through idxKey
  useEffect(() => onRows(rows), [rows]); // onRows: the parent's setter

  async function readFile(file: File | undefined) {
    if (!file) return;
    const read = ++reads.current;
    setFileNote(null);
    try {
      const decoded = decodeText(await file.arrayBuffer());
      if (read !== reads.current) return;
      setText(decoded);
      setPicks({});
    } catch {
      if (read === reads.current) setFileNote("파일을 읽지 못했습니다. 엑셀에서 'CSV'로 저장한 파일인지 확인해 주세요.");
    }
  }

  const colName = (i: number) => (header && head[i]?.trim() ? `${i + 1}열 · ${head[i].trim()}` : `${i + 1}열`);
  return (
    <div className="space-y-2 text-sm">
      <label className="block">
        엑셀에서 표를 복사해 붙여넣기
        <textarea
          className="mt-1 h-28 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
          value={text}
          disabled={disabled}
          onChange={(e) => {
            reads.current++;
            setText(e.target.value);
            setPicks({});
          }}
        />
      </label>
      <label className="block">
        또는 CSV 파일
        <input type="file" accept=".csv,text/csv" className="ml-2 text-xs" disabled={disabled} onChange={(e) => void readFile(e.target.files?.[0])} />
      </label>
      {fileNote && <p role="alert" className="text-red-600">{fileNote}</p>}
      {table.length > 0 && (
        <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
            첫 줄은 열 이름
          </label>
          <div className="flex flex-wrap gap-3">
            {columns.map((c) => (
              <label key={c.key}>
                {c.label}
                <select
                  className="ml-1 rounded border border-slate-300 px-1 py-0.5"
                  value={idx[columns.indexOf(c)]}
                  onChange={(e) => setPicks((p) => ({ ...p, [c.key]: Number(e.target.value) }))}
                >
                  <option value={-1}>{c.optional ? "선택 안 함" : "열 고르기"}</option>
                  {Array.from({ length: width }, (_, i) => (
                    <option key={i} value={i}>{colName(i)}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {(header ? table.length - 1 : table.length)}줄 · 고른 열만 서버로 보냅니다(전화번호 등 다른 열은 보내지 않음).
          </p>
        </div>
      )}
    </div>
  );
}
