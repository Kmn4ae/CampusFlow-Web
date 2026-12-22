import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import BankReconSheet from "../components/print/BankReconSheet";
import PdfDownloadButton from "../components/PdfDownloadButton";
import PublicSnapshotsPanel from "../components/PublicSnapshotsPanel";
import EvidenceSheet from "../components/print/EvidenceSheet";
import ReportSheet from "../components/print/ReportSheet";
import { exportSettlementExcel, exportSettlementPdf } from "../lib/api";
import { listBankRows } from "../lib/db/bank";
import { evidenceUrls, listCategories, listEvents, listLedgerEntries } from "../lib/db/ledger";
import { listYearOfficers } from "../lib/db/org";
import { buildReport, evidenceSheet, periodError, reconcile } from "../lib/settlement";
import type { BankRow } from "../types/bank";
import type { Category, LedgerEvent, Transaction } from "../types/ledger";
import type { Officer, OrgContextValue } from "../types/org";
import type { SettlementMode, SettlementPdfRequest, SettlementPeriod } from "../types/settlement";

type Tab = "excel" | "report" | "evidence" | "bank" | "public";
const TAB_LABELS: Record<Tab, string> = { excel: "엑셀", report: "수지결산서", evidence: "증빙철", bank: "은행 대조", public: "학우 공개" };
const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1 text-sm";

interface Loaded {
  yearId: number;
  entries: Transaction[];
  categories: Category[];
  events: LedgerEvent[];
}

/** 결산 (/ledger/settlement): one period of one fiscal year as an Excel file, a printed settlement report, a 4-up evidence
 * sheet and a bank reconciliation. Everything printed is built here from rows the caller can already read; the Excel file
 * comes from the server. The chrome is hidden by print: classes, so window.print() prints the open sheet only. */
export default function SettlementPage({ ctx }: { ctx: OrgContextValue }) {
  const { year, organization } = ctx;
  const [params, setParams] = useSearchParams();
  const period: SettlementPeriod = {
    from: params.get("from") ?? year?.starts_on ?? "",
    to: params.get("to") ?? year?.ends_on ?? "",
  };
  const [chosenTab, setTab] = useState<Tab>("report");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [officers, setOfficers] = useState<{ yearId: number; list: Officer[] } | null>(null);
  const [chosenMode, setMode] = useState<SettlementMode>("public");
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [bankRows, setBankRows] = useState<BankRow[] | null>(null);
  const [bankError, setBankError] = useState<string | null>(null);
  const [withNames, setWithNames] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(new Set());
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const [urlsFor, setUrlsFor] = useState<string | null>(null); // the photo list the signed URLs were made for
  const [urlError, setUrlError] = useState<string | null>(null);
  const [photosReady, setPhotosReady] = useState(false);

  const yearId = year?.id;
  const orgId = organization?.id;
  const roster = ctx.canReadRoster;
  const mode: SettlementMode = roster ? chosenMode : "public"; // a chosen 내부용 does not outlive the right to it (another organization)
  const tab: Tab = chosenTab === "bank" && !roster ? "report" : chosenTab; // the right can go (another organization): never keep showing bank rows
  const problem = year ? periodError(period, year) : "회계연도를 고르세요.";
  const ok = year != null && problem == null;

  useEffect(() => {
    if (yearId == null || orgId == null) return;
    let live = true;
    setLoaded(null);
    setLoadError(null);
    setExcluded(new Set());
    Promise.all([listLedgerEntries(yearId), listCategories(orgId), listEvents(yearId)])
      .then(([entries, categories, events]) => live && setLoaded({ yearId, entries, categories, events }))
      .catch((e) => live && setLoadError(e instanceof Error ? e.message : "결산 자료를 불러오지 못했습니다."));
    // The signature boxes name the officers; a failure only leaves the names blank
    listYearOfficers(yearId, ctx.roles)
      .then((list) => live && setOfficers({ yearId, list }))
      .catch(() => live && setOfficers({ yearId, list: [] }));
    return () => {
      live = false;
    };
    // ctx.roles is a stable reference per organization
  }, [yearId, orgId, ctx.roles]);

  const ready = loaded != null && loaded.yearId === yearId;
  const report = useMemo(
    () =>
      ready && year && organization && ok
        ? buildReport({ orgName: organization.name, year, period, categories: loaded.categories, events: loaded.events, entries: loaded.entries })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, loaded, year, organization, ok, period.from, period.to],
  );
  const evidence = useMemo(
    () => (ready && year && ok ? evidenceSheet({ entries: loaded.entries, categories: loaded.categories, period, year }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, loaded, year, ok, period.from, period.to],
  );
  const recon = useMemo(
    () => (report && bankRows ? reconcile({ bankRows, ledgerClosing: report.closing }) : null),
    [report, bankRows],
  );

  // Bank rows of the period: only for those who can read the roster, and only when the tab is open
  useEffect(() => {
    if (tab !== "bank" || !roster || orgId == null || !ok) return;
    let live = true;
    setBankRows(null);
    setBankError(null);
    listBankRows(orgId, period.from, period.to)
      .then((r) => live && setBankRows(r))
      .catch((e) => live && setBankError(e instanceof Error ? e.message : "통장 거래를 불러오지 못했습니다."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, roster, orgId, ok, period.from, period.to]);

  // Signed URLs of the evidence photos expire in 10 minutes: they are made when the tab opens
  // shortcut: a sheet kept open longer shows broken photos; reopen the tab (upgrade: refresh on image error)
  const imagePaths = useMemo(() => (evidence ? evidence.images.map((i) => i.path).join("\n") : ""), [evidence]);
  useEffect(() => {
    if (tab !== "evidence" || !imagePaths) return;
    let live = true;
    setUrlError(null);
    setUrlsFor(null);
    evidenceUrls(imagePaths.split("\n"))
      .then((m) => live && (setUrls(m), setUrlsFor(imagePaths)))
      .catch((e) => live && setUrlError(e instanceof Error ? e.message : "증빙을 불러오지 못했습니다."));
    return () => {
      live = false;
    };
  }, [tab, imagePaths]);

  function setPeriod(next: Partial<SettlementPeriod>) {
    const merged = { ...period, ...next };
    setParams({ from: merged.from, to: merged.to }, { replace: true });
    setExcluded(new Set());
  }

  async function download() {
    if (!year || !ok) return;
    setBusy(true);
    setDownloadError(null);
    try {
      await exportSettlementExcel(year.id, period, mode);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : "결산 엑셀을 내려받지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  // What the server makes is what the open tab shows: the same period, the mode, the names ticked, the photos left out
  function pdfRequest(t: Tab): SettlementPdfRequest {
    const base = { fiscal_year_id: year!.id, date_from: period.from, date_to: period.to };
    if (t === "evidence") return { ...base, doc_type: "evidence", exclude_ids: [...excluded].sort((a, b) => a - b) };
    if (t === "bank") return { ...base, doc_type: "bank", with_counterparty: withNames };
    return { ...base, doc_type: "report", mode };
  }

  const toggle = (id: number) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const tabs = (Object.keys(TAB_LABELS) as Tab[]).filter((t) => t !== "bank" || roster);
  // A revoked officer (resigned, removed) is not who signs today
  const officersReady = officers?.yearId === yearId; // the previous year's officers never sign this year's sheet
  const signers = (officers && officersReady ? officers.list : []).filter((o) => o.membership.status === "active").map((o) => ({ title: o.role.name, name: o.fullName ?? "" }));
  const printable = tab !== "excel" && ok && !loadError && (tab === "report" ? report != null && officersReady : tab === "evidence" ? evidence != null && (imagePaths === "" || urlsFor === imagePaths) && photosReady : recon != null);

  if (!year || !organization) return <p className="text-sm text-slate-600">회계연도를 고르세요.</p>;

  return (
    <div className="space-y-4">
      <div className="space-y-4 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/ledger" className="text-sm text-slate-600 underline">← 장부</Link>
          <h2 className="text-xl font-semibold text-slate-900">결산</h2>
        </div>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="block">
            시작일
            <input type="date" className={`${input} ml-2`} value={period.from} min={year.starts_on} max={year.ends_on} onChange={(e) => setPeriod({ from: e.target.value })} />
          </label>
          <label className="block">
            종료일
            <input type="date" className={`${input} ml-2`} value={period.to} min={year.starts_on} max={year.ends_on} onChange={(e) => setPeriod({ to: e.target.value })} />
          </label>
          <button type="button" className={btn} onClick={() => setParams({}, { replace: true })}>연도 전체</button>
        </div>
        {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
        {loadError && tab !== "public" && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
        <div role="tablist" aria-label="결산 종류" className="flex flex-wrap gap-1 border-b border-slate-200">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t ? "border-slate-900 font-medium text-slate-900" : "border-transparent text-slate-600"}`}
            >
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>

        {tab === "public" && <PublicSnapshotsPanel ctx={ctx} period={period} periodProblem={problem} />}
        {tab === "excel" && (
          <div className="space-y-3 text-sm">
            <fieldset className="space-y-1">
              <legend className="font-medium">종류</legend>
              <label className="mr-4 inline-flex items-center gap-1">
                <input type="radio" name="mode" checked={mode === "public"} onChange={() => setMode("public")} /> 공개용
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="radio" name="mode" checked={mode === "internal"} disabled={!roster} onChange={() => setMode("internal")} /> 내부용
              </label>
              <p className="text-slate-600">
                공개용은 학생 개인정보가 없습니다. 내부용은 학생별 납부·환불까지 담으며, 명단을 볼 수 있는 임원만 받을 수 있습니다.
              </p>
            </fieldset>
            <button type="button" className={btn} disabled={!ok || busy} onClick={download}>
              {busy ? "만드는 중…" : "엑셀 내려받기"}
            </button>
            {downloadError && <p role="alert" className="text-red-700">{downloadError}</p>}
          </div>
        )}
        {tab !== "excel" && tab !== "public" && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button type="button" className={btn} disabled={!printable} onClick={() => window.print()}>
              인쇄
            </button>
            {tab === "report" && (
              <fieldset className="inline-flex items-center gap-3">
                <legend className="sr-only">PDF 종류</legend>
                <label className="inline-flex items-center gap-1">
                  <input type="radio" name="pdf-mode" checked={mode === "public"} onChange={() => setMode("public")} /> 공개용
                </label>
                <label className="inline-flex items-center gap-1">
                  <input type="radio" name="pdf-mode" checked={mode === "internal"} disabled={!roster} onChange={() => setMode("internal")} /> 내부용
                </label>
              </fieldset>
            )}
            <PdfDownloadButton
              key={tab}
              label="공식 PDF 내려받기"
              scope={`${orgId}:${year.id}`}
              disabled={!ok || (tab === "evidence" && !evidence)}
              download={() => exportSettlementPdf(pdfRequest(tab))}
            />
            {/* Chrome's own header and footer (the address, the date) are a print-dialog setting the page cannot switch off */}
            <span className="text-slate-500">인쇄 창에서 '머리글 및 바닥글'을 끄면 주소가 찍히지 않습니다.</span>
            {tab === "report" && <span className="text-slate-600">학생 돈(학생회비·환불·행사 참가비)의 거래처·적요는 항목 이름으로 가립니다.</span>}
            {tab === "evidence" && (
              <span className="text-slate-600">
                승인된 일반 지출의 증빙만 4장씩 인쇄합니다. 영수증에 카드번호나 계좌 명의가 보이면 '빼기'를 체크하세요.
              </span>
            )}
            {tab === "bank" && (
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={withNames} onChange={(e) => setWithNames(e.target.checked)} /> 보낸분/받는분 포함
              </label>
            )}
          </div>
        )}
        {tab === "evidence" && urlError && <p role="alert" className="text-sm text-red-700">{urlError}</p>}
        {tab === "bank" && bankError && <p role="alert" className="text-sm text-red-700">{bankError}</p>}
        {tab !== "excel" && tab !== "public" && !loadError && ok && !ready && <p className="text-sm text-slate-600">불러오는 중…</p>}
      </div>

      {/* The sheets keep the font and the black they are printed with, so the preview breaks lines where the paper does */}
      <div className="font-sheet text-black">
        {tab === "report" && report && <ReportSheet report={report} signers={signers} />}
        {tab === "evidence" && evidence && (
          <EvidenceSheet data={evidence} urls={urls} excluded={excluded} onToggle={toggle} onReadyChange={setPhotosReady} />
        )}
        {tab === "bank" && recon && (
          <BankReconSheet recon={recon} header={{ orgName: organization.name, year: year.year, period }} withNames={withNames} />
        )}
      </div>
    </div>
  );
}
