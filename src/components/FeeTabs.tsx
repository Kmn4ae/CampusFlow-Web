import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import TableInput, { type ColumnSpec } from "./TableInput";
import { clearDbCache } from "../lib/db/cache";
import { listRequests, loadFeeData, requestChange } from "../lib/db/ledger";
import { BASIS_LABELS, cohortLabel, feesOf, parseCohortInput, previewLegacy, waitingLegacy, type LegacyRow, type StudentFee } from "../lib/fees";
import { formatWon, parseAmount } from "../lib/ledgerFormat";
import Alert from "./ui/Alert";
import Badge from "./ui/Badge";
import Button from "./ui/Button";
import Card from "./ui/Card";
import { confirmDialog } from "./ui/ConfirmDialog";
import FormField from "./ui/FormField";
import Input from "./ui/Input";
import Select from "./ui/Select";
import { Table, Td, Th } from "./ui/Table";
import type { CohortFee, LegacyBasis, Student } from "../types/ledger";

export const REQUESTED = "변경 요청을 등록했습니다. 승인되면 반영됩니다(승인 요청).";

/** Runs one write; resolves to the toast text. Returns whether it succeeded. */
/** `reload = false`: the write changes nothing this screen shows (a change request), so skip the re-read and its lock. */
export type Act = (fn: () => Promise<string>, reload?: boolean) => Promise<boolean>;

export function Problems({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <ul role="alert" className="list-inside list-disc text-sm text-danger">
      {errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}
      {errors.length > 20 && <li>외 {errors.length - 20}건</li>}
    </ul>
  );
}
/** How many lines a preview shows. Callers cut the list to this many *before* formatting each line, and pass the full
 * count as `total`: a pasted roster of thousands is not turned into thousands of strings on every keystroke. */
export const PREVIEW_MAX = 200;
export function PreviewList({ title, items, total = items.length, open }: { title: string; items: string[]; total?: number; open?: boolean }) {
  if (total === 0) return null;
  return (
    <details open={open}>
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
  const amountRef = useRef<HTMLInputElement>(null); // 수정 and 기준 설정 fill the form below: going there shows it
  const amountResult = parseAmount(amount, "income");
  const cohortValue = parseCohortInput(cohort);
  const set = new Set(props.fees.map((f) => f.cohort));
  const missing = [...new Set(props.students.map((s) => s.cohort))].filter((c) => !set.has(c)).sort();
  return (
    <div className="max-w-lg space-y-4 text-sm">
      <Table aria-label="회비 기준">
        <thead>
          <tr>
            <Th>입학년도</Th>
            <Th numeric>회비</Th>
            {props.writable && <Th aria-label="작업" />}
          </tr>
        </thead>
        <tbody>
          {props.fees.map((f) => (
            <tr key={f.id}>
              <Td>{cohortLabel(f.cohort)}</Td>
              <Td numeric>{formatWon(f.amount)}</Td>
              {props.writable && (
                <Td className="text-right">
                  <Button
                    size="sm"
                    onClick={() => {
                      setCohort(String(f.cohort));
                      setAmount(String(f.amount));
                      amountRef.current?.focus();
                    }}
                  >
                    수정
                  </Button>
                </Td>
              )}
            </tr>
          ))}
        </tbody>
        {missing.length > 0 && (
          <tbody className="border-t-2 border-line">
            <tr>
              <th scope="colgroup" colSpan={props.writable ? 3 : 2} className="bg-surface px-3 py-2 text-xs font-medium text-ink-muted">
                회비 기준이 없는 학번
              </th>
            </tr>
            {missing.map((c) => (
              <tr key={`m${c}`}>
                <Td>{cohortLabel(c)}</Td>
                <Td numeric>
                  <Badge tone="warning">기준 없음</Badge>
                </Td>
                {props.writable && (
                  <Td className="text-right">
                    <Button
                      size="sm"
                      onClick={() => {
                        setCohort(String(c));
                        setAmount("");
                        amountRef.current?.focus();
                      }}
                    >
                      기준 설정
                    </Button>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        )}
      </Table>
      {props.writable && (
        <Card className="space-y-3">
          <h3 className="text-base font-semibold text-ink">회비 기준 변경 요청</h3>
          <form
            aria-label="회비 기준 변경 요청"
            className="flex flex-wrap items-start gap-3"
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
            <FormField
              label="입학년도"
              required
              className="w-36"
              help={cohortValue != null && /^\d{2}$/.test(cohort) ? `→ ${cohortLabel(cohortValue)}로 저장` : undefined}
            >
              <Input required={false} aria-required="true" inputMode="numeric" value={cohort} onChange={(e) => setCohort(e.target.value.trim())} />
            </FormField>
            <FormField label="회비" required className="w-40" error={amount !== "" && amountResult.error}>
              <Input ref={amountRef} required={false} aria-required="true" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </FormField>
            {/* mt-[26px]: level with the inputs, below the field labels */}
            <Button type="submit" variant="primary" className="sm:mt-[26px]" disabled={props.busy || cohortValue == null || amountResult.value == null}>
              변경 요청
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}

// ---- 과거 납부 (앱 이전에 낸 회비: 장부 수입이 아니라 변경 요청으로 기록) ----

const LEGACY_COLUMNS: ColumnSpec[] = [
  { key: "student_no", label: "학번", guess: /학번/, guessValue: /^\d{4,15}$/ },
  { key: "amount", label: "금액", optional: true, guess: /금액|납부/, guessValue: /^-?[\d,\s원]+$/ },
];
const LEGACY_EXAMPLE = { header: ["학번", "금액"], rows: [["20260001", "300000"], ["20260002", "150000"]] };
const BASES = Object.keys(BASIS_LABELS) as LegacyBasis[];

/** What approving a list would add to: what each student has paid, and who is in a request that is not decided yet. */
interface Already {
  paid: Map<number, StudentFee>;
  waiting: Set<number>;
}
const readAlready = (orgId: number, yearId: number): Promise<Already | null> =>
  Promise.all([loadFeeData(orgId), listRequests(yearId)]).then(
    ([data, { requests }]) => ({ paid: feesOf(data), waiting: waitingLegacy(requests) }),
    () => null, // could not be read
  );
const inAlready = (rows: LegacyRow[], a: Already | null) => ({
  // Paid and refunded in full counts too: this may be the very payment that was given back
  again: rows.filter((r) => (a?.paid.get(r.student_id)?.paid ?? 0) !== 0 || (a?.paid.get(r.student_id)?.refunded ?? 0) > 0),
  asked: rows.filter((r) => a?.waiting.has(r.student_id)),
});

const paidAlready = (n: number) => `이미 납부 기록이 있는 학생 ${n}명이 포함되어 있습니다. 승인되면 기존 금액에 더해집니다.`;
const askedAlready = (n: number) => `결재 대기 중인 과거 납부 요청에도 있는 학생 ${n}명이 포함되어 있습니다. 둘 다 승인되면 두 번 더해집니다.`;

export function LegacyTab({ students, fees, busy, act, orgId, yearId }: { students: Student[]; fees: CohortFee[]; busy: boolean; act: Act; orgId: number; yearId: number }) {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [basis, setBasis] = useState<LegacyBasis>("excel");
  const [note, setNote] = useState("");
  const preview = useMemo(
    () => (rows.length > 0 ? previewLegacy(students, fees, rows.map((r) => ({ student_no: r.student_no, amount: r.amount })), basis) : null),
    [rows, students, fees, basis],
  );
  const sum = useMemo(() => preview?.rows.reduce((a, r) => a + r.amount, 0) ?? 0, [preview]);
  const byId = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const [already, setAlready] = useState<Already | null>(null); // read when a list is put in, and again when it is sent
  const { again, asked } = useMemo(() => inAlready(preview?.rows ?? [], already), [preview, already]);
  const [checking, setChecking] = useState(false);
  const shownYear = useRef(yearId);
  shownYear.current = yearId;
  const filled = preview != null;
  useEffect(() => {
    if (!filled) return;
    let stale = false;
    setAlready(null);
    void readAlready(orgId, yearId).then((a) => !stale && setAlready(a));
    return () => {
      stale = true;
    };
  }, [filled, orgId, yearId]);

  async function submit(button: HTMLButtonElement) {
    if (!preview) return;
    // Exactly the keys the DB accepts; the note only when written
    const payload = note.trim() ? { rows: preview.rows, note: note.trim() } : { rows: preview.rows };
    setChecking(true);
    // Again: the last request may be in although its answer was lost, or approved since the list was put in
    clearDbCache(); // it keeps an answer for 3 seconds
    const now = await readAlready(orgId, yearId);
    flushSync(() => {
      setChecking(false); // the dialog gives the keyboard back to the button: it must be on again
      if (now) setAlready(now); // refused, the preview shows who it was about
    });
    if (!button.isConnected || shownYear.current !== yearId) return; // another tab, screen or year by now
    button.focus();
    const found = inAlready(preview.rows, now);
    const warnings = [
      found.again.length > 0 && paidAlready(found.again.length),
      found.asked.length > 0 && askedAlready(found.asked.length),
      now === null && "이미 낸 학생이나 대기 중인 요청이 있는지 확인하지 못했습니다. 같은 요청이 이미 있는지 '승인 요청'에서 확인해 주세요.",
    ].filter(Boolean);
    const ok =
      warnings.length === 0 ||
      (await confirmDialog({
        title: "과거 납부를 이대로 요청할까요?",
        message: [`${preview.rows.length}명 · 합계 ${formatWon(sum)}`, ...warnings].join("\n\n"),
        confirmLabel: "그래도 요청",
        tone: "danger",
      }));
    if (!ok) return;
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
      <TableInput key={inputKey} columns={LEGACY_COLUMNS} example={LEGACY_EXAMPLE} disabled={busy || checking} onRows={setRows} />
      <FormField label="근거" className="max-w-xs">
        <Select value={basis} onChange={(e) => setBasis(e.target.value as LegacyBasis)}>
          {BASES.map((b) => <option key={b} value={b}>{BASIS_LABELS[b]}</option>)}
        </Select>
      </FormField>
      <FormField
        label="메모(선택, 200자까지)"
        help={<span className="text-warning">학생 이름·학번은 적지 마세요. 요청 기록에 남습니다.</span>}
      >
        <Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      {!preview && <p className="text-xs text-ink-muted">표를 붙여넣거나 CSV를 고르면 미리보기와 '변경 요청' 버튼이 나옵니다.</p>}
      {preview && (
        <Card as="section" aria-label="미리보기" className="space-y-3">
          <p className="font-medium tabular-nums">
            {preview.rows.length}명 · 합계 {formatWon(sum)}
          </p>
          {again.length > 0 && (
            <Alert tone="warning" role="status">
              <p className="font-medium">{paidAlready(again.length)}</p>
              <PreviewList
                title="이미 납부 기록이 있는 학생"
                open={again.length <= 10}
                total={again.length}
                items={again.slice(0, PREVIEW_MAX).map((r) => {
                  const [s, f] = [byId.get(r.student_id)!, already!.paid.get(r.student_id)!];
                  return `${s.student_no} ${s.name} · 현재 ${formatWon(f.paid)} → 반영 후 ${formatWon(f.paid + r.amount)}${f.refunded > 0 ? ` (환불 ${formatWon(f.refunded)} 있음)` : ""}`;
                })}
              />
            </Alert>
          )}
          {asked.length > 0 && (
            <Alert tone="warning" role="status">
              <p className="font-medium">{askedAlready(asked.length)}</p>
              <PreviewList
                title="대기 중인 요청에 있는 학생"
                open={asked.length <= 10}
                total={asked.length}
                items={asked.slice(0, PREVIEW_MAX).map((r) => `${byId.get(r.student_id)!.student_no} ${byId.get(r.student_id)!.name} · 이번 요청 ${formatWon(r.amount)}`)}
              />
            </Alert>
          )}
          {preview.mismatches.length > 0 && (
            <Alert tone="warning" role="status">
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
            </Alert>
          )}
          <Problems errors={preview.errors} />
          <Button variant="primary" disabled={busy || checking || preview.errors.length > 0} onClick={(e) => void submit(e.currentTarget)}>
            {checking ? "확인하는 중…" : "변경 요청"}
          </Button>
        </Card>
      )}
    </div>
  );
}
