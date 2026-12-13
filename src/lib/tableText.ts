// Tables the user brings from the department's Excel: a paste (tab-separated) or a CSV file. No dependency:
// Excel quotes a cell that holds the delimiter, a quote ("") or a line break, in both forms.

/** Rows of cells; tab-separated when the first record has a tab outside quotes, else comma-separated. Empty rows are dropped. */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const sep = firstRecordHasTab(src) ? "\t" : ",";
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
    else if (c === sep) {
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
 * A tab outside quotes in the first non-empty record (a header cell may hold a quoted line break;
 * blank lines copied above the table are skipped).
 */
function firstRecordHasTab(src: string): boolean {
  let quoted = false;
  let started = false;
  for (const c of src) {
    if (c === '"') quoted = !quoted; // "" inside a quoted cell flips twice: no change
    else if (quoted) continue;
    else if (c === "\t") return true;
    else if (c === "\n" || c === "\r") {
      if (started) return false;
      continue;
    }
    if (c.trim() !== "") started = true;
  }
  return false;
}

/** A CSV file's text: UTF-8 when valid, else EUC-KR (CP949, what Korean Excel saves as plain "CSV"). */
export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("euc-kr").decode(bytes);
  }
}
