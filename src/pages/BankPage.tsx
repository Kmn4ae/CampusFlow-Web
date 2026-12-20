import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import DepositPanel from "../components/DepositPanel";
import { notify } from "../components/Toast";
import { useDeposits } from "../hooks/useDeposits";
import { fileError, parseKbPdf } from "../lib/api";
import { kstText, needsEvidence, suggestions, summarize } from "../lib/bank";
import { importBankRows, linkBankRow, listBankRows, NOT_CONTINUOUS, unlinkBankRow } from "../lib/db/bank";
import { listTransactions } from "../lib/db/ledger";
import { formatWon } from "../lib/ledgerFormat";
import type { BankRow, ParsedBankRow } from "../types/bank";
import type { Transaction } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const FILTERS = [
  ["all", "전체"],
  ["evidence", "증빙 필요(출금)"],
  ["deposit", "미연결 입금"],
  ["paired", "연결됨"],
] as const;
type Filter = (typeof FILTERS)[number][0];

const btn = "rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50";
const primary = "rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";
const PREVIEW_ROWS = 200;
const th = "border border-slate-200 bg-slate-50 px-2 py-1 text-left font-medium text-slate-600";
const td = "border border-slate-200 px-2 py-1";
const num = `${td} text-right tabular-nums`;

/** Only a PDF (fileError also accepts images, which the receipt screens take) within the size limit. */
const pdfError = (f: File): string | null => (f.name.toLowerCase().endsWith(".pdf") ? fileError(f) : "PDF 파일만 올릴 수 있습니다.");
const errorText = (e: unknown) => (e instanceof Error ? e.message : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");

function ImportPanel({ ctx, onImported }: { ctx: OrgContextValue; onImported(): void }) {
  const orgId = ctx.organization?.id;
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [rows, setRows] = useState<ParsedBankRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0); // a new key empties the file field: only on cancel, never on picking
  const active = useRef(true); // false once this panel is gone (another department, another screen)
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const pick = (f: File | null) => {
    setFile(f);
    setRows(null);
    setError(f ? pdfError(f) : null);
  };

  const read = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setRows(null);
    try {
      setRows(await parseKbPdf(file, password));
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
        const message = errorText(e);
        if (!message.includes(NOT_CONTINUOUS)) throw e;
        if (!active.current) return; // gone while the first save ran: no question, no second save
        const where = ctx.organization?.name ?? "이 학과";
        if (!window.confirm(`[${where}] ${message}\n\n그래도 가져올까요? 빠진 기간의 거래는 나중에 따로 가져와야 합니다.`)) return;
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
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        KB국민은행에서 받은 거래내역 PDF를 올립니다. 파일은 읽기만 하고 저장하지 않으며, 계좌번호는 가져오지 않습니다.
      </p>
      {/* A form, so Enter in the password field reads the file and the browser knows the field is not a login */}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (file && !busy && !pdfError(file)) void read();
        }}
      >
        <label className="block text-sm">
          거래내역 PDF
          <input
            key={inputKey}
            type="file"
            disabled={busy} // a file picked while the last one is still being read would be shown the old file's rows
            accept=".pdf,application/pdf"
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
            className="mt-1 block text-sm"
          />
        </label>
        <label className="block text-sm">
          PDF 암호(있을 때만)
          <input
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`${input} mt-1 block`}
          />
        </label>
        <button type="submit" className={primary} disabled={!file || busy || !!pdfError(file)}>
          {busy && !rows ? "읽는 중…" : "PDF 읽기"}
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows && !s && <p role="alert" className="text-sm text-red-600">거래 내역을 찾지 못했습니다.</p>}
      {rows && s && (
        <section aria-label="가져오기 미리보기" className="space-y-2">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
            <dt className="text-slate-500">기간</dt>
            <dd>{s.from} ~ {s.to}</dd>
            <dt className="text-slate-500">거래</dt>
            <dd>
              {s.count}건 (입금 {s.ins}건 {formatWon(s.inSum)} · 출금 {s.outs}건 {formatWon(s.outSum)})
            </dd>
            <dt className="text-slate-500">잔액</dt>
            <dd>{formatWon(s.opening)} → {formatWon(s.closing)}</dd>
          </dl>
          <div className="max-h-96 overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  {["일시", "적요", "보낸분/받는분", "송금메모", "출금", "입금", "잔액"].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                  <tr key={i}>
                    <td className={td}>{r.occurred_at}</td>
                    <td className={td}>{r.type_label}</td>
                    <td className={td}>{r.counterparty}</td>
                    <td className={td}>{r.remit_memo}</td>
                    <td className={num}>{r.out_amount > 0 ? formatWon(r.out_amount) : ""}</td>
                    <td className={num}>{r.in_amount > 0 ? formatWon(r.in_amount) : ""}</td>
                    <td className={num}>{formatWon(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > PREVIEW_ROWS && <p className="text-xs text-slate-500">처음 {PREVIEW_ROWS}건만 표시했습니다. 가져오기는 {rows.length}건 모두 합니다.</p>}
          <div className="flex gap-2">
            <button type="button" className={primary} disabled={busy} onClick={() => void save()}>
              {busy ? "가져오는 중…" : `${s.count}건 가져오기`}
            </button>
            <button type="button" className={btn} disabled={busy} onClick={() => {
                pick(null);
                setInputKey((k) => k + 1);
              }}
            >
              취소
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function MatchTab({ ctx, tick, onChanged }: { ctx: OrgContextValue; tick: number; onChanged(): void }) {
  const orgId = ctx.organization?.id;
  const year = ctx.year;
  const [data, setData] = useState<{ rows: BankRow[]; txs: Transaction[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("evidence");
  const [open, setOpen] = useState<number | null>(null); // the row whose candidates are shown
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (orgId == null || !year) return;
    let stale = false;
    setData(null);
    setError(null);
    Promise.all([listBankRows(orgId, year.starts_on, year.ends_on), listTransactions(year.id)]).then(
      ([rows, txs]) => !stale && setData({ rows, txs }),
      (e: unknown) => !stale && setError(errorText(e)),
    );
    return () => {
      stale = true;
    };
  }, [orgId, year, tick]);

  const linked = useMemo(() => new Set((data?.rows ?? []).flatMap((r) => (r.transaction_id == null ? [] : [r.transaction_id]))), [data]);
  const txById = useMemo(() => new Map((data?.txs ?? []).map((t) => [t.id, t])), [data]);
  if (!year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-slate-500">불러오는 중…</p>;

  const evidence = data.rows.filter(needsEvidence).length;
  const shown = data.rows.filter((r) =>
    filter === "all" ? true : filter === "evidence" ? needsEvidence(r) : filter === "deposit" ? r.in_amount > 0 && r.transaction_id == null : r.transaction_id != null,
  );
  const canWrite = !ctx.readOnlyReason;
  // 전년도 정정 rows are dated before the year: they belong to last year's bank rows, not to this year's
  const inYear = (t: Transaction) => t.occurred_on >= year.starts_on && t.occurred_on <= year.ends_on;

  const act = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      notify(done);
      setOpen(null);
      onChanged();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="font-medium text-slate-900">증빙 필요 {evidence}건</span>
        <span className="text-slate-600"> · 거래와 짝이 없는 출금입니다. 연도를 확정하기 전에 모두 처리해야 합니다.</span>
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="보기">
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
            className={`rounded-full border px-3 py-1 text-xs ${filter === id ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      {data.rows.length === 0 ? (
        <p className="text-sm text-slate-500">이 연도에 가져온 거래내역이 없습니다. '+ KB PDF 가져오기'로 PDF를 올려 주세요.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-slate-500">해당하는 거래가 없습니다.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {["일시", "적요", "보낸분/받는분", "출금", "입금", "잔액", "연결된 거래"].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const tx = r.transaction_id == null ? null : txById.get(r.transaction_id);
                const cands = r.transaction_id == null && canWrite && open === r.id ? suggestions(r, data.txs.filter(inYear), linked) : [];
                return (
                  <tr key={r.id} className="align-top">
                    <td className={`${td} whitespace-nowrap`}>{kstText(r.occurred_at)}</td>
                    <td className={td}>{r.type_label}</td>
                    <td className={td}>
                      {r.counterparty}
                      {r.remit_memo && <span className="block text-xs text-slate-500">{r.remit_memo}</span>}
                    </td>
                    <td className={num}>{r.out_amount > 0 ? formatWon(r.out_amount) : ""}</td>
                    <td className={num}>{r.in_amount > 0 ? formatWon(r.in_amount) : ""}</td>
                    <td className={num}>{formatWon(r.balance)}</td>
                    <td className={td}>
                      {r.transaction_id != null ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/ledger/${r.transaction_id}`} className="underline">
                            {tx ? `${tx.occurred_on} ${tx.summary}` : `거래 #${r.transaction_id}`}
                          </Link>
                          {canWrite && (
                            <button
                              type="button"
                              className={btn}
                              disabled={busy}
                              onClick={() => window.confirm("이 거래와의 연결을 해제할까요?") && void act(() => unlinkBankRow(r.id), "연결을 해제했습니다.")}
                            >
                              연결 해제
                            </button>
                          )}
                        </div>
                      ) : canWrite ? (
                        <div className="space-y-1">
                          <button type="button" className={btn} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                            거래 찾기
                          </button>
                          {open === r.id &&
                            (cands.length === 0 ? (
                              <p className="text-xs text-slate-500">
                                금액이 같고 날짜가 3일 안인 제출된 거래가 없습니다.{" "}
                                <Link to="/ledger/new" className="underline">거래 작성</Link>
                              </p>
                            ) : (
                              <ul className="space-y-1">
                                {cands.map((t) => (
                                  <li key={t.id} className="flex flex-wrap items-center gap-2 text-xs">
                                    <span>{t.occurred_on} {t.summary}</span>
                                    <button
                                      type="button"
                                      className={btn}
                                      disabled={busy}
                                      aria-label={`${t.summary} 연결`}
                                      onClick={() => void act(() => linkBankRow(r.id, t.id), "거래와 연결했습니다.")}
                                    >
                                      연결
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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
  if (!ctx.canReadRoster) return <p className="text-slate-500">은행 거래내역은 현재·차기 임원만 볼 수 있습니다.</p>;
  return (
    <div className="space-y-4">
      <Link to="/ledger" className="inline-block text-sm text-slate-600 underline">← 장부</Link>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-slate-900">은행 대조</h2>
        {!ctx.readOnlyReason && (
          <button type="button" className={primary} aria-expanded={importing} onClick={() => {
              if (!importing) opened.current++;
              setImporting((v) => !v);
            }}>
            {importing ? "가져오기 닫기" : "+ KB PDF 가져오기"}
          </button>
        )}
      </div>
      {importing && !ctx.readOnlyReason && (
        <section aria-label="KB PDF 가져오기" className="rounded border border-slate-200 bg-white p-4">
          <ImportPanel
            ctx={ctx}
            onImported={((mine) => () => {
              setTick((t) => t + 1);
              if (mine === opened.current) setImporting(false);
            })(opened.current)}
          />
        </section>
      )}
      <DepositPanel ctx={ctx} matches={deposits} onChanged={() => setTick((t) => t + 1)} />
      <MatchTab ctx={ctx} tick={tick} onChanged={() => setTick((t) => t + 1)} />
    </div>
  );
}
