import { useState } from "react";
import { STUDENT_STATUS_LABELS, cohortLabel } from "../lib/fees";
import type { Student } from "../types/ledger";

const field = "rounded border border-slate-300 px-2 py-1 text-sm";

/** Pick one student of the roster by 학번 or name. */
export default function StudentPicker({
  students,
  value,
  onChange,
  disabled,
}: {
  students: Student[];
  value: number | null;
  onChange(id: number | null): void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const picked = students.find((s) => s.id === value) ?? null;
  const matches = q === "" ? [] : students.filter((s) => s.student_no.startsWith(q) || s.name.includes(q)).slice(0, 10);
  if (value != null) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{picked ? `${picked.student_no} ${picked.name}` : `학생 #${value}`}</span>
        {picked && (
          <span className="text-xs text-slate-500">
            {cohortLabel(picked.cohort)} · {STUDENT_STATUS_LABELS[picked.status]}
          </span>
        )}
        <button type="button" className="text-xs text-slate-600 underline disabled:opacity-50" disabled={disabled} onClick={() => onChange(null)}>
          학생 바꾸기
        </button>
      </p>
    );
  }
  return (
    <div className="space-y-1 text-sm">
      <label className="block">
        학번·이름 검색
        <input className={`${field} w-full`} value={query} disabled={disabled} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {matches.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded border border-slate-200" aria-label="검색 결과">
          {matches.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1">
                {s.student_no} {s.name}
                <span className="ml-1 text-xs text-slate-500">
                  {cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}
                </span>
              </span>
              <button
                type="button"
                className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                onClick={() => {
                  onChange(s.id);
                  setQuery("");
                }}
              >
                선택
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
