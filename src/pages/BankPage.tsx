import { ChevronDown } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router";
import DepositPanel from "../components/DepositPanel";
import { notify } from "../components/Toast";
import Alert from "../components/ui/Alert";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Collapse from "../components/ui/Collapse";
import { confirmDialog } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import Facts from "../components/ui/Facts";
import FileDropzone from "../components/ui/FileDropzone";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import { Table, Td, Th } from "../components/ui/Table";
import { useDeposits } from "../hooks/useDeposits";
import { fileError, parseKbPdf } from "../lib/api";
import { kstText, needsEvidence, suggestions, summarize } from "../lib/bank";
import { importBankRows, linkBankRow, listBankRows, newestBankRow, NOT_CONTINUOUS, unlinkBankRow } from "../lib/db/bank";
import { clearDbCache } from "../lib/db/cache";
import { listTransactions } from "../lib/db/ledger";
import { linkedStudents } from "../lib/fees";
import { formatWon } from "../lib/ledgerFormat";
import type { BankRow, ParsedBankRow } from "../types/bank";
import type { FeeData, Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const FILTERS = [
  ["all", "전체"],
  ["evidence", "증빙 필요(출금)"],
  ["deposit", "미연결 입금"],
  ["paired", "연결됨"],
] as const;
type Filter = (typeof FILTERS)[number][0];

const PREVIEW_ROWS = 200;
/** Only a PDF (fileError also accepts images, which the receipt screens take) within the size limit. */
const pdfError = (f: File): string | null => (f.name.toLowerCase().endsWith(".pdf") ? fileError(f) : "PDF 파일만 올릴 수 있습니다.");
const errorText = (e: unknown) => (e instanceof Error ? e.message : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");

const FOR_GOOD = "가져온 은행 내역은 삭제할 수 없습니다. 이 조직의 통장 파일이 맞는지 확인해 주세요.";

/** The end of what is stored beside the start of the file, to see whether it is the same account. The first row's own balance
 * is after its amount: the one before it is what the stored one should be equal to. `last`: null = nothing stored, undefined = not known. */
function compare(last: Pick<BankRow, "occurred_at" | "balance"> | null | undefined, rows: ParsedBankRow[]): [string, string][] {
  if (last === null) return [];
  const first = rows[0];
  // No-break spaces: on a phone the label must not stay behind when its amount goes to the next line
  return [
    ["저장된 마지막 내역", last ? `${kstText(last.occurred_at)} · 잔액\u00a0${formatWon(last.balance)}` : "불러오지 못했습니다"],
    ["가져올 파일의 첫 내역", `${first.occurred_at.slice(0, 16)} · 잔액\u00a0${formatWon(first.balance)} (거래\u00a0전\u00a0${formatWon(summarize(rows).opening)})`],
  ];
}

function ImportPanel({ ctx, onImported }: { ctx: OrgContextValue; onImported(): void }) {
  const orgId = ctx.organization?.id;
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [rows, setRows] = useState<ParsedBankRow[] | null>(null);
  const [last, setLast] = useState<Awaited<ReturnType<typeof newestBankRow>> | undefined>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null once this panel is gone (another department, another screen), inside an `inert` box from the moment it is closed
  const panel = useRef<HTMLDivElement>(null);
  const gone = () => !panel.current || panel.current.closest("[inert]") != null;
  const saveButton = useRef<HTMLButtonElement>(null);

  const pick = (f: File | null) => {
    setFile(f);
    setRows(null);
    setError(f ? pdfError(f) : null);
  };

  const read = async () => {
    if (!file || orgId == null) return;
    setBusy(true);
    setError(null);
    setRows(null);
    try {
      const [parsed, stored] = await Promise.all([parseKbPdf(file, password), newestBankRow(orgId).catch(() => undefined)]);
      setLast(stored);
      setRows(parsed);
    } catch (e) {
      setError(errorText(e));
      // A wrong password is retyped; the field never keeps what was typed
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  const save = async () => {
    if (!rows || orgId == null) return;
    setBusy(true);
    setError(null);
    try {
      let result;
      try {
        result = await importBankRows(orgId, rows, false);
      } catch (e) {
        if (!errorText(e).includes(NOT_CONTINUOUS)) throw e;
        // Closed while the first save ran, or while we asked: no question, no second save
        const ok =
          !gone() &&
          (await confirmDialog({
            title: "빠진 기간이 있을 수 있습니다",
            message: [
              `${ctx.organization?.name ?? "이 조직"}에 이미 있는 내역과 이어지지 않습니다.`,
              compare(last, rows).map(([k, v]) => `${k}: ${v}`).join("\n"),
              `${FOR_GOOD} 그래도 가져오면 빠진 기간의 거래는 나중에 따로 가져와야 합니다.`,
            ].filter(Boolean).join("\n\n"),
            confirmLabel: "그래도 가져오기",
          })) &&
          !gone();
        if (!ok) {
          flushSync(() => setBusy(false)); // off while saving: only now can the keyboard go back to it
          return saveButton.current?.focus();
        }
        result = await importBankRows(orgId, rows, true);
      }
      notify(`${result.added}건을 가져왔습니다${result.skipped > 0 ? ` (이미 있는 ${result.skipped}건은 건너뜀)` : ""}.`);
      setRows(null);
      setFile(null);
      onImported();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const s = rows && rows.length > 0 ? summarize(rows) : null;
  return (
    <div ref={panel} className="space-y-3">
      <p className="text-sm text-ink-muted">
        KB국민은행에서 받은 거래내역 PDF를 올립니다. 파일은 읽기만 하고 저장하지 않으며, 계좌번호는 가져오지 않습니다.
      </p>
      <Card>
        {/* A form, so Enter in the password field reads the file and the browser knows the field is not a login */}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (file && !busy && !pdfError(file)) void read();
          }}
        >
          <FileDropzone
            label="거래내역 PDF"
            accept=".pdf,application/pdf"
            disabled={busy} // a file picked while the last one is still being read would be shown the old file's rows
            fileName={file?.name}
            onPick={pick}
          />
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="PDF 암호(있을 때만)" className="w-52 max-w-full">
              <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
            <Button type="submit" variant={rows ? "secondary" : "primary"} disabled={!file || busy || !!pdfError(file)}>
              {busy && !rows ? "읽는 중…" : "PDF 읽기"}
            </Button>
          </div>
        </form>
      </Card>
      {error && <Alert tone="danger" role="alert">{error}</Alert>}
      {rows && !s && <Alert tone="danger" role="alert">거래 내역을 찾지 못했습니다.</Alert>}
      {rows && s && (
        <section aria-label="가져오기 미리보기" className="space-y-3">
          <Facts
            className="grid-cols-[4.5rem_1fr] overflow-hidden rounded-lg border border-line"
            rows={[
              ["기간", `${s.from} ~ ${s.to}`],
              ["거래", `${s.count}건 (입금 ${s.ins}건 ${formatWon(s.inSum)} · 출금 ${s.outs}건 ${formatWon(s.outSum)})`],
              ["잔액", `${formatWon(s.opening)} → ${formatWon(s.closing)}`],
            ]}
          />
          <Table wrapperClassName="max-h-96 overflow-auto">
            <thead>
              <tr>
                <Th numeric className="w-px">일시</Th>
                <Th>적요</Th>
                <Th>보낸분/받는분</Th>
                <Th>송금메모</Th>
                <Th numeric>출금</Th>
                <Th numeric>입금</Th>
                <Th numeric>잔액</Th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                <tr key={i}>
                  <Td numeric>{r.occurred_at}</Td>
                  <Td className="whitespace-nowrap">{r.type_label}</Td>
                  <Td className="min-w-28">{r.counterparty}</Td>
                  <Td className="min-w-24">{r.remit_memo}</Td>
                  <Td numeric className="text-expense">{r.out_amount > 0 ? formatWon(r.out_amount) : ""}</Td>
                  <Td numeric className="text-income">{r.in_amount > 0 ? formatWon(r.in_amount) : ""}</Td>
                  <Td numeric>{formatWon(r.balance)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {rows.length > PREVIEW_ROWS && <p className="text-xs text-ink-muted">처음 {PREVIEW_ROWS}건만 표시했습니다. 가져오기는 {rows.length}건 모두 합니다.</p>}
          {last !== null && (
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-surface-muted text-sm tabular-nums">
              {compare(last, rows).map(([k, v]) => (
                <div key={k} className="bg-card px-3 py-2">
                  <dt className="text-xs text-ink-muted">{k}</dt>
                  <dd className="mt-0.5 text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <Alert tone="warning">{FOR_GOOD}</Alert>
          <div className="flex flex-wrap gap-2">
            <Button ref={saveButton} variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "가져오는 중…" : `${s.count}건 가져오기`}
            </Button>
            <Button disabled={busy} onClick={() => pick(null)}>취소</Button>
          </div>
        </section>
      )}
    </div>
  );
}

/** `fees`: the links that tell apart payments of the same day and amount; null while they are not (or could not be) read. */
function MatchTab({ ctx, tick, fees, onChanged }: { ctx: OrgContextValue; tick: number; fees: FeeData | null; onChanged(): void }) {
  const orgId = ctx.organization?.id;
  const year = ctx.year;
  const [data, setData] = useState<{ rows: BankRow[]; txs: Transaction[]; tick: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("evidence");
  const [open, setOpen] = useState<number | null>(null); // the row whose candidates are shown
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setData(null); // another scope: never show the old list, nor what was refused in it
    setActionError(null);
  }, [orgId, year]);
  // Read again under what is on the screen: neither the refusal above the list nor the reader's place in it goes away
  useEffect(() => {
    if (orgId == null || !year) return;
    let stale = false;
    setError(null);
    Promise.all([listBankRows(orgId, year.starts_on, year.ends_on), listTransactions(year.id)]).then(
      ([rows, txs]) => !stale && setData({ rows, txs, tick }),
      (e: unknown) => !stale && setError(errorText(e)),
    );
    return () => {
      stale = true;
    };
  }, [orgId, year, tick]);

  const linked = useMemo(() => new Set((data?.rows ?? []).flatMap((r) => (r.transaction_id == null ? [] : [r.transaction_id]))), [data]);
  const txById = useMemo(() => new Map((data?.txs ?? []).map((t) => [t.id, t])), [data]);
  if (!year) return <p className="text-sm text-ink-muted">선택된 회계연도가 없습니다.</p>;
  if (!data) return error ? <Alert tone="danger" role="alert">{error}</Alert> : <p className="text-sm text-ink-muted">불러오는 중…</p>;

  const evidence = data.rows.filter(needsEvidence).length;
  const shown = data.rows.filter((r) =>
    filter === "all" ? true : filter === "evidence" ? needsEvidence(r) : filter === "deposit" ? r.in_amount > 0 && r.transaction_id == null : r.transaction_id != null,
  );
  const canWrite = !ctx.readOnlyReason;
  // Rows from before the last change are not to be acted on: locked until the new list is here, or cannot be read
  const locked = busy || (data.tick !== tick && !error);
  // 전년도 정정 rows are dated before the year: they belong to last year's bank rows, not to this year's
  const inYear = (t: Transaction) => t.occurred_on >= year.starts_on && t.occurred_on <= year.ends_on;

  const act = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      notify(done);
      setOpen(null);
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
      onChanged(); // a refusal too: somebody else changed the row, so the list is out of date
    }
  };
  const unlink = async (r: BankRow, tx: string) => {
    const ok = await confirmDialog({
      title: "거래와의 연결을 해제할까요?",
      message: `${tx}\n\n연결만 풀리고 거래는 그대로 남습니다.`,
      confirmLabel: "연결 해제",
      tone: "danger",
    });
    if (ok) await act(() => unlinkBankRow(r.id), "연결을 해제했습니다.");
  };

  return (
    <div className="space-y-3">
      <Card padded={false}>
        <div className="flex flex-wrap gap-1 p-2" role="group" aria-label="보기">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`focus-ring h-8 whitespace-nowrap rounded-md border px-3 text-xs font-medium transition-colors max-md:h-10 ${
                filter === id ? "border-brand/40 bg-brand-soft text-brand-strong" : "border-transparent text-ink-muted hover:bg-surface hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="rounded-b-lg border-t border-line bg-surface px-3 py-2 text-sm">
          <span className="font-semibold tabular-nums text-ink">증빙 필요 {evidence}건</span>
          <span className="text-ink-muted"> · 거래와 짝이 없는 출금입니다. 연도를 확정하기 전에 모두 처리해야 합니다.</span>
        </p>
      </Card>
      {(actionError ?? error) && <Alert tone="danger" role="alert" reveal>{actionError ?? error}</Alert>}
      {data.rows.length === 0 ? (
        <EmptyState title="이 연도에 가져온 거래내역이 없습니다. '+ KB PDF 가져오기'로 PDF를 올려 주세요." />
      ) : shown.length === 0 ? (
        <EmptyState title="해당하는 거래가 없습니다." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th numeric className="w-px">일시</Th>
              <Th className="max-sm:hidden">적요</Th>
              <Th>보낸분/받는분</Th>
              <Th numeric className="max-sm:hidden">출금</Th>
              <Th numeric className="max-sm:hidden">입금</Th>
              <Th numeric className="max-sm:hidden">잔액</Th>
              <Th>연결된 거래</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const tx = r.transaction_id == null ? null : txById.get(r.transaction_id);
              const txName = tx ? `${tx.occurred_on} ${tx.summary}` : `거래 #${r.transaction_id}`;
              const cands = r.transaction_id == null && canWrite && open === r.id ? suggestions(r, data.txs.filter(inYear), linked) : [];
              return (
                <Fragment key={r.id}>
                  <tr>
                    <Td numeric>{kstText(r.occurred_at)}</Td>
                    <Td className="whitespace-nowrap max-sm:hidden">{r.type_label}</Td>
                    <Td className="min-w-28">
                      {r.counterparty}
                      {r.remit_memo && <span className="block text-xs text-ink-muted">{r.remit_memo}</span>}
                      {/* Phone: the amount stands here so that 거래 찾기 fits beside it; the amount columns are hidden there */}
                      <span className={`block tabular-nums sm:hidden ${r.out_amount > 0 ? "text-expense" : "text-income"}`}>
                        {r.out_amount > 0 ? `−${formatWon(r.out_amount)}` : `+${formatWon(r.in_amount)}`}
                      </span>
                    </Td>
                    <Td numeric className="text-expense max-sm:hidden">{r.out_amount > 0 ? formatWon(r.out_amount) : ""}</Td>
                    <Td numeric className="text-income max-sm:hidden">{r.in_amount > 0 ? formatWon(r.in_amount) : ""}</Td>
                    <Td numeric className="max-sm:hidden">{formatWon(r.balance)}</Td>
                    <Td className="sm:min-w-56">
                      {r.transaction_id != null ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/ledger/${r.transaction_id}`} className="focus-ring rounded text-brand-strong underline">
                            {txName}
                          </Link>
                          {canWrite && (
                            <Button size="sm" disabled={locked} onClick={() => void unlink(r, txName)}>연결 해제</Button>
                          )}
                        </div>
                      ) : canWrite ? (
                        <Button size="sm" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                          거래 찾기
                        </Button>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </Td>
                  </tr>
                  {canWrite && r.transaction_id == null && open === r.id && (
                    <tr>
                      <td colSpan={7} className="bg-surface px-3 py-2">
                        {cands.length === 0 ? (
                            <p className="text-xs text-ink-muted">
                              금액이 같고 날짜가 3일 안인 제출된 거래가 없습니다.{" "}
                              <Link to="/ledger/new" className="focus-ring rounded text-brand-strong underline">거래 작성</Link>
                            </p>
                          ) : (
                            <ul className="space-y-1">
                              {cands.map((t) => {
                                const what = [t.summary, t.counterparty, fees && linkedStudents(fees, t.id)].filter(Boolean).join(" · ");
                                return (
                                  <li key={t.id} className="flex items-center gap-2 text-xs">
                                    <span className="min-w-0 tabular-nums max-sm:flex-1">
                                      <Link to={`/ledger/${t.id}`} className="focus-ring rounded text-brand-strong underline">#{t.id}</Link> {t.occurred_on} {what}
                                    </span>
                                    <Button
                                      size="sm"
                                      disabled={locked}
                                      aria-label={`#${t.id} ${what} 연결`}
                                      onClick={() => void act(() => linkBankRow(r.id, t.id), "거래와 연결했습니다.")}
                                    >
                                      연결
                                    </Button>
                                  </li>
                                );
                              })}
                            </ul>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/** 은행 대조 (/ledger/bank): the year's bank rows against the ledger. Importing a statement is a toggle above the
 * list that folds again once the rows are saved. */
export default function BankPage({ ctx }: { ctx: OrgContextValue }) {
  const [importing, setImporting] = useState(false);
  const [tick, setTick] = useState(0);
  const opened = useRef(0); // which opening of the panel is showing: a save that finishes late closes only its own
  const deposits = useDeposits(ctx, tick);
  // write() forgets the cache only on success; after a refusal the rows may have changed under us too
  const reload = () => {
    clearDbCache();
    setTick((t) => t + 1);
  };
  if (!ctx.canReadRoster) return <p className="text-sm text-ink-muted">은행 거래내역은 현재·차기 임원만 볼 수 있습니다.</p>;
  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader
        title="은행 대조"
        actions={
          !ctx.readOnlyReason && (
            <Button
              variant={importing ? "secondary" : "primary"}
              aria-expanded={importing}
              onClick={() => {
                if (!importing) opened.current++;
                setImporting((v) => !v);
              }}
            >
              {importing ? "가져오기 닫기" : "+ KB PDF 가져오기"}
              <ChevronDown className={`h-4 w-4 transition-transform duration-200 ease-glide ${importing ? "rotate-180" : ""}`} aria-hidden />
            </Button>
          )
        }
      />
      <Collapse open={importing && !ctx.readOnlyReason}>
        <section aria-label="KB PDF 가져오기" className="space-y-3">
          <h3 className="text-base font-semibold text-ink">KB PDF 가져오기</h3>
          <ImportPanel
            ctx={ctx}
            onImported={((mine) => () => {
              setTick((t) => t + 1);
              if (mine === opened.current) setImporting(false);
            })(opened.current)}
          />
        </section>
      </Collapse>
      <DepositPanel ctx={ctx} matches={deposits?.matches ?? null} onChanged={reload} />
      <MatchTab ctx={ctx} tick={tick} fees={deposits?.data ?? null} onChanged={reload} />
    </div>
  );
}
