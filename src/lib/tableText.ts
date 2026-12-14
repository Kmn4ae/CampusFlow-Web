// Tables the user brings from the department's Excel: a paste (tab-separated) or a CSV file. No dependency:
// Excel quotes a cell that holds the delimiter, a quote ("") or a line break, in both forms.

/** Rows of cells; tab-separated, comma-separated, or whitespace-separated when neither delimiter appears. Empty rows are dropped. */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const delim = detectDelimiter(src);
  if (delim === " ") {
    return src
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .map((line) => line.split(/\s+/));
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

/**
 * Pick tab if the first non-empty record has a tab outside quotes, else comma if any comma appears outside quotes,
 * else whitespace (for hand-typed lines like "202312345 홍길동").
 */
function detectDelimiter(src: string): "\t" | "," | " " {
  let quoted = false;
  let started = false;
  let inFirst = true;
  let hasComma = false;
  let hasSpace = false;
  for (const c of src) {
    if (c === '"') quoted = !quoted; // "" inside a quoted cell flips twice: no change
    else if (quoted) continue;
    else if (c === "\t" && inFirst) return "\t";
    else if (c === ",") hasComma = true;
    else if (c === "\n" || c === "\r") {
      if (started) inFirst = false;
      continue;
    } else if (c === " " && started && inFirst) hasSpace = true;
    if (c.trim() !== "") started = true;
  }
  if (hasComma) return ",";
  return hasSpace ? " " : ",";
}

/** A CSV file's text: UTF-8 when valid, else EUC-KR (CP949, what Korean Excel saves as plain "CSV"). */
export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("euc-kr").decode(bytes);
  }
}
