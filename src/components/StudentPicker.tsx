import { useState } from "react";
import { STUDENT_STATUS_LABELS, cohortLabel } from "../lib/fees";
import type { Student } from "../types/ledger";
import Button from "./ui/Button";
import FormField from "./ui/FormField";
import Input from "./ui/Input";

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
          <span className="text-xs text-ink-muted">
            {cohortLabel(picked.cohort)} · {STUDENT_STATUS_LABELS[picked.status]}
          </span>
        )}
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(null)}>
          학생 바꾸기
        </Button>
      </p>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <FormField label="학번·이름 검색">
        <Input value={query} disabled={disabled} onChange={(e) => setQuery(e.target.value)} />
      </FormField>
      {matches.length > 0 && (
        <ul className="divide-y divide-surface-muted rounded-lg border border-surface-muted bg-card" aria-label="검색 결과">
          {matches.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1">
                {s.student_no} {s.name}
                <span className="ml-1 text-xs text-ink-muted">
                  {cohortLabel(s.cohort)} · {STUDENT_STATUS_LABELS[s.status]}
                </span>
              </span>
              <Button
                size="sm"
                onClick={() => {
                  onChange(s.id);
                  setQuery("");
                }}
              >
                선택
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
