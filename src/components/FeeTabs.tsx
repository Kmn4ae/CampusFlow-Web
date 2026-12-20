import { useMemo, useState } from "react";
import TableInput, { type ColumnSpec } from "./TableInput";
import { requestChange } from "../lib/db/ledger";
import { BASIS_LABELS, cohortLabel, parseCohortInput, previewLegacy } from "../lib/fees";
import { formatWon, parseAmount } from "../lib/ledgerFormat";
import type { CohortFee, LegacyBasis, Student } from "../types/ledger";

export const btn = "rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50";
export const primary = "rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50";
export const input = "rounded border border-slate-300 px-2 py-1 text-sm";
export const REQUESTED = "변경 요청을 등록했습니다. 승인되면 반영됩니다(승인 요청).";

/** Runs one write; resolves to the toast text. Returns whether it succeeded. */
/** `reload = false`: the write changes nothing this screen shows (a change request), so skip the re-read and its lock. */
export type Act = (fn: () => Promise<string>, reload?: boolean) => Promise<boolean>;

export function Problems({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul role="alert" className="list-inside list-disc text-sm text-red-600">
      {errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}
      {errors.length > 20 && <li>외 {errors.length - 20}건</li>}
    </ul>
  );
}
/** How many lines a preview shows. Callers cut the list to this many *before* formatting each line, and pass the full
 * count as `total`: a pasted roster of thousands is not turned into thousands of strings on every keystroke. */
export const PREVIEW_MAX = 200;
export function PreviewList({ title, items, total = items.length }: { title: string; items: string[]; total?: number }) {
  if (total === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer">{title} {total}명</summary>
      <ul className="ml-4 list-disc">
        {items.slice(0, PREVIEW_MAX).map((t) => <li key={t}>{t}</li>)}
        {total > PREVIEW_MAX && <li>외 {total - PREVIEW_MAX}명</li>}
      </ul>
    </details>
  );
}

// ---- 회비 기준 ----

export function FeesTab(props: { students: Student[]; fees: CohortFee[]; writable: boolean; busy: boolean; act: Act; yearId: number | undefined }) {
  const [cohort, setCohort] = useState("");
  const [amount, setAmount] = useState("");
  const amountResult = parseAmount(amount, "income");
  const cohortValue = parseCohortInput(cohort);
  const set = new Set(props.fees.map((f) => f.cohort));
  const missing = [...new Set(props.students.map((s) => s.cohort))].filter((c) => !set.has(c)).sort();
  return (
    <div className="max-w-lg space-y-3 text-sm">
      <table className="w-full border-collapse text-left">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="border border-slate-200 px-2 py-1">입학년도</th>
            <th className="border border-slate-200 px-2 py-1">회비</th>
            {props.writable && <th className="border border-slate-200 px-2 py-1" />}
          </tr>
        </thead>
        <tbody>
          {props.fees.map((f) => (
            <tr key={f.id}>
              <td className="border border-slate-200 px-2 py-1">{cohortLabel(f.cohort)}</td>
              <td className="border border-slate-200 px-2 py-1">{formatWon(f.amount)}</td>
              {props.writable && (
                <td className="border border-slate-200 px-2 py-1">
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setCohort(String(f.cohort));
                      setAmount(String(f.amount));
                    }}
                  >
                    수정
                  </button>
                </td>
              )}
            </tr>
          ))}
          {missing.map((c) => (
            <tr key={`m${c}`}>
              <td className="border border-slate-200 px-2 py-1">{cohortLabel(c)}</td>
              <td className="border border-slate-200 px-2 py-1 text-amber-700">기준 없음</td>
              {props.writable && (
                <td className="border border-slate-200 px-2 py-1">
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setCohort(String(c));
                      setAmount("");
                    }}
                  >
                    기준 설정
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {props.writable && (
        <form
          aria-label="회비 기준 변경 요청"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void props.act(async () => {
              await requestChange(props.yearId!, "cohort_fee", { cohort: cohortValue, amount: amountResult.value });
              return REQUESTED;
            }).then((ok) => {
              if (!ok) return;
              setCohort("");
              setAmount("");
            });
          }}
        >
          <label>
            입학년도
            <input
              inputMode="numeric"
              className={`${input} ml-1 w-28`}
              value={cohort}
              onChange={(e) => setCohort(e.target.value.trim())}
            />
          </label>
          <label>
            회비
            <input inputMode="numeric" className={`${input} ml-1 w-32`} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <button type="submit" className={btn} disabled={props.busy || cohortValue == null || amountResult.value == null}>
            변경 요청
          </button>
          {cohortValue != null && /^\d{2}$/.test(cohort) && (
            <span className="self-center text-xs text-slate-500">→ {cohortLabel(cohortValue)}로 저장</span>
          )}
          {amount !== "" && amountResult.error && <p role="alert" className="w-full text-red-600">{amountResult.error}</p>}
        </form>
      )}
    </div>
  );
}

// ---- 과거 납부 (앱 이전에 낸 회비: 장부 수입이 아니라 변경 요청으로 기록) ----

const LEGACY_COLUMNS: ColumnSpec[] = [
  { key: "student_no", label: "학번", guess: /학번/, guessValue: /^\d{4,15}$/ },
  { key: "amount", label: "금액", optional: true, guess: /금액|납부/, guessValue: /^-?[\d,\s원]+$/ },
];
const BASES = Object.keys(BASIS_LABELS) as LegacyBasis[];

export function LegacyTab({ students, fees, busy, act, yearId }: { students: Student[]; fees: CohortFee[]; busy: boolean; act: Act; yearId: number }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [basis, setBasis] = useState<LegacyBasis>("excel");
  const [note, setNote] = useState("");
  const preview = useMemo(
    () => (rows.length > 0 ? previewLegacy(students, fees, rows.map((r) => ({ student_no: r.student_no, amount: r.amount })), basis) : null),
    [rows, students, fees, basis],
  );
  const sum = useMemo(() => preview?.rows.reduce((a, r) => a + r.amount, 0) ?? 0, [preview]);

  function submit() {
    if (!preview) return;
    // Exactly the keys the DB accepts; the note only when written
    const payload = note.trim() ? { rows: preview.rows, note: note.trim() } : { rows: preview.rows };
    void act(async () => {
      await requestChange(yearId, "legacy_payments", payload);
      return REQUESTED;
    }).then((ok) => {
      if (!ok) return;
      setInputKey((k) => k + 1);
      setRows([]);
      setNote("");
    });
  }

  return (
    <div className="max-w-3xl space-y-3 text-sm">
      <TableInput key={inputKey} columns={LEGACY_COLUMNS} disabled={busy} onRows={setRows} />
      <label className="block">
        근거
        <select className={`${input} ml-1`} value={basis} onChange={(e) => setBasis(e.target.value as LegacyBasis)}>
          {BASES.map((b) => <option key={b} value={b}>{BASIS_LABELS[b]}</option>)}
        </select>
      </label>
      <label className="block">
        메모(선택, 200자까지)
        <input className={`${input} ml-1 w-80`} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        <span className="mt-1 block text-xs text-amber-700">학생 이름·학번은 적지 마세요. 요청 기록에 남습니다.</span>
      </label>
      {preview && (
        <section aria-label="미리보기" className="space-y-2 rounded border border-slate-200 bg-white p-3">
          <p>
            {preview.rows.length}명 · 합계 {formatWon(sum)}
          </p>
          {preview.mismatches.length > 0 && (
            <div role="status" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
              <p className="font-medium">
                학번 기준 회비와 다른 금액이 {preview.mismatches.length}건 있습니다. 부분 납부·초과 납부·조정이라면 그대로 요청할 수 있습니다.
              </p>
              <PreviewList
                title="학번 기준 불일치 내역"
                total={preview.mismatches.length}
                items={preview.mismatches.slice(0, PREVIEW_MAX).map(({ student: s, amount: amt, due, diff }) =>
                  due == null
                    ? `${s.student_no} ${s.name} (${cohortLabel(s.cohort)}) · 입력 ${formatWon(amt)} (회비 기준 없음)`
                    : `${s.student_no} ${s.name} (${cohortLabel(s.cohort)}) · 입력 ${formatWon(amt)} / 기준 ${formatWon(due)} (${diff! > 0 ? "+" : "−"}${formatWon(Math.abs(diff!))})`,
                )}
              />
            </div>
          )}
          <Problems errors={preview.errors} />
          <button type="button" className={primary} disabled={busy || preview.errors.length > 0} onClick={submit}>
            변경 요청
          </button>
        </section>
      )}
    </div>
  );
}
