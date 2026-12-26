// Year, month, day with - . / (spaces allowed) or 년 월 일 between them. A weekday or a time may follow the day; another
// digit may not, or 12-05-2026 would be read as 2012-05-20
const DATE = /^\s*(\d{4}|\d{2})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})(?!\d)/;

/**
 * The day of a receipt as the server read it ("2026.12.03 14:20", "26/12/03(목)", "2026년 12월 3일") → YYYY-MM-DD.
 * A two-digit year is 20YY. null = no date in it, or a day that does not exist (2월 30일).
 */
export function receiptDate(text: string): string | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const year = Number(m[1]) + (m[1].length === 2 ? 2000 : 0);
  const [month, day] = [Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  // A day that does not exist rolls over into another month, and Date.UTC takes the year 0026 for 1926
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}
