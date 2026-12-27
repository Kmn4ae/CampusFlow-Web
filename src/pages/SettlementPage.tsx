import { useEffect, useId, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import BankReconSheet from "../components/print/BankReconSheet";
import PdfDownloadButton from "../components/PdfDownloadButton";
import PublicSnapshotsPanel from "../components/PublicSnapshotsPanel";
import EvidenceSheet from "../components/print/EvidenceSheet";
import ReportSheet from "../components/print/ReportSheet";
import Alert from "../components/ui/Alert";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import PageHeader from "../components/ui/PageHeader";
import Tabs from "../components/ui/Tabs";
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
  const fieldId = useId();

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

  if (!year || !organization) return <p className="text-sm text-ink-muted">회계연도를 고르세요.</p>;

  // Plain radios: ui/Input is a text box
  const radio = (name: string, value: SettlementMode, label: string, disabled = false) => (
    <label className="inline-flex items-center gap-1.5">
      <input type="radio" id={`${fieldId}-${name}-${value}`} name={name} className="focus-ring accent-brand" checked={mode === value} disabled={disabled} onChange={() => setMode(value)} /> {label}
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="space-y-6 break-words break-keep print:hidden">
        <PageHeader title="결산" />
        <Card padded={false} className="grid grid-cols-2 gap-x-2 gap-y-3 p-3 sm:flex sm:flex-wrap sm:items-center sm:gap-x-4">
          <FormField label="시작일" labelAt="side">
            <Input type="date" className="sm:w-40" value={period.from} min={year.starts_on} max={year.ends_on} onChange={(e) => setPeriod({ from: e.target.value })} />
          </FormField>
          <FormField label="종료일" labelAt="side">
            <Input type="date" className="sm:w-40" value={period.to} min={year.starts_on} max={year.ends_on} onChange={(e) => setPeriod({ to: e.target.value })} />
          </FormField>
          <Button className="w-fit" onClick={() => setParams({}, { replace: true })}>연도 전체</Button>
        </Card>
        {problem && <Alert tone="danger" role="alert">{problem}</Alert>}
        {loadError && tab !== "public" && <Alert tone="danger" role="alert">{loadError}</Alert>}
        <Tabs label="결산 종류" tabs={tabs.map((t) => ({ id: t, label: TAB_LABELS[t] }))} value={tab} onChange={setTab} idPrefix="settlement-tab-" />

        {tab === "public" && <PublicSnapshotsPanel ctx={ctx} period={period} periodProblem={problem} />}
        {tab === "excel" && (
          <Card className="space-y-4 text-sm">
            <fieldset className="space-y-2">
              <legend className="font-medium">종류</legend>
              <div className="flex gap-4">
                {radio("mode", "public", "공개용")}
                {radio("mode", "internal", "내부용", !roster)}
              </div>
              <p className="text-ink-muted">
                공개용은 학생 개인정보가 없습니다. 내부용은 학생별 납부·환불까지 담으며, 명단을 볼 수 있는 임원만 받을 수 있습니다.
              </p>
            </fieldset>
            <Button variant="primary" disabled={!ok || busy} onClick={download}>
              {busy ? "만드는 중…" : "엑셀 내려받기"}
            </Button>
            {downloadError && <p role="alert" className="text-danger">{downloadError}</p>}
          </Card>
        )}
        {tab !== "excel" && tab !== "public" && (
          <Card className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" disabled={!printable} onClick={() => window.print()}>
                인쇄
              </Button>
              {/* Set apart from 인쇄: the choice is for the PDF, the sheet below is always the public one */}
              {tab === "report" && (
                <fieldset className="border-surface-muted sm:ml-2 sm:border-l sm:pl-5">
                  <legend className="contents">
                    <span className="mr-3 font-medium text-ink-muted">PDF 종류</span>
                  </legend>
                  <span className="inline-flex gap-3">
                    {radio("pdf-mode", "public", "공개용")}
                    {radio("pdf-mode", "internal", "내부용", !roster)}
                  </span>
                </fieldset>
              )}
              <PdfDownloadButton
                key={tab}
                label="공식 PDF 내려받기"
                scope={`${orgId}:${year.id}`}
                disabled={!ok || (tab === "evidence" && !evidence)}
                download={() => exportSettlementPdf(pdfRequest(tab))}
              />
              {tab === "bank" && (
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" id={`${fieldId}-names`} name="with-counterparty" className="focus-ring accent-brand" checked={withNames} onChange={(e) => setWithNames(e.target.checked)} /> 보낸분/받는분 포함
                </label>
              )}
            </div>
            {/* Chrome's own header and footer (the address, the date) are a print-dialog setting the page cannot switch off */}
            <p className="text-ink-muted">인쇄 창에서 '머리글 및 바닥글'을 끄면 주소가 찍히지 않습니다.</p>
            {tab === "report" && <p className="text-ink-muted">학생 돈(학생회비·환불·행사 참가비)의 거래처·적요는 항목 이름으로 가립니다.</p>}
            {tab === "evidence" && (
              <p className="text-ink-muted">
                승인된 일반 지출의 증빙만 4장씩 인쇄합니다. 영수증에 카드번호나 계좌 명의가 보이면 '빼기'를 체크하세요.
              </p>
            )}
          </Card>
        )}
        {tab === "evidence" && urlError && <Alert tone="danger" role="alert">{urlError}</Alert>}
        {tab === "bank" && bankError && <Alert tone="danger" role="alert">{bankError}</Alert>}
        {tab !== "excel" && tab !== "public" && !loadError && ok && !ready && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      </div>

      {/* The sheets keep the font and the black they are printed with, so the preview breaks lines where the paper does.
          What is wider than a phone scrolls in here instead of the page, a table inside its own section of the paper. The
          padding keeps the paper's shadow from being cut off. Printing knows nothing of this */}
      <div className="overflow-x-auto font-sheet text-black not-print:-m-3 not-print:p-3 not-print:[&_section]:overflow-x-auto print:overflow-visible">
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
