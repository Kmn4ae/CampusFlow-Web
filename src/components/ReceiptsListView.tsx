import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { exportExcel, listReceipts } from "../lib/api";
import type { ReceiptSummaryOut } from "../types/receipt";
import ReceiptDetailModal from "./ReceiptDetailModal";

const PAGE_SIZE = 50;
const MAX_EXPORT = 100;

const won = (n: number | null) => (n == null ? "-" : `${n.toLocaleString("ko-KR")}원`);

export default function ReceiptsListView() {
  const [rows, setRows] = useState<ReceiptSummaryOut[]>([]);
  const [offset, setOffset] = useState(0); // page currently shown
  const [target, setTarget] = useState(0); // page being requested; committed to offset only after success
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listReceipts(PAGE_SIZE, target)
      .then((data) => {
        if (cancelled) return;
        // Deleting the last row of a later page leaves it empty: step back.
        if (data.length === 0 && target > 0) setTarget(target - PAGE_SIZE);
        else {
          setRows(data);
          setOffset(target);
        }
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "목록을 불러오지 못했습니다."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [target, reload]);

  const refetch = useCallback(() => setReload((n) => n + 1), []);
  // Also bump reload so retrying the same failed target refetches.
  const go = (t: number) => {
    setTarget(t);
    refetch();
  };

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of rows) allOnPage ? next.delete(r.id) : next.add(r.id);
      return next;
    });

  async function download() {
    setExporting(true);
    setExportError(null);
    try {
      await exportExcel([...selected]);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "엑셀 다운로드에 실패했습니다.");
    } finally {
      setExporting(false);
    }
  }

  function onDeleted(id: number) {
    setRows((rs) => rs.filter((r) => r.id !== id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setOpenId(null);
    refetch();
  }

  const canExport = selected.size >= 1 && selected.size <= MAX_EXPORT && !exporting;
  const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50";

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={refetch} disabled={loading} className={`${btn} flex items-center gap-1`}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden />
          새로고침
        </button>
        <button
          type="button"
          onClick={download}
          disabled={!canExport}
          className={`${btn} flex items-center gap-1`}
        >
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
          엑셀 다운로드
        </button>
        <span className="text-sm text-slate-600">
          {selected.size}건 선택{selected.size > MAX_EXPORT && ` (최대 ${MAX_EXPORT}건까지 다운로드할 수 있습니다)`}
        </span>
      </div>
      {exportError && (
        <p role="alert" className="text-sm text-red-600">
          {exportError}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {loading && rows.length === 0 && <p className="text-sm text-slate-500">불러오는 중...</p>}
      {!loading && !error && rows.length === 0 && (
        <p className="text-sm text-slate-500">저장된 영수증이 없습니다.</p>
      )}
      {rows.length > 0 && (
        <table className="w-full text-left text-sm">
          <thead className="border-b text-slate-600">
            <tr>
              <th className="w-10 p-2">
                <input type="checkbox" aria-label="현재 페이지 전체 선택" checked={allOnPage} onChange={toggleAll} />
              </th>
              <th className="p-2">날짜</th>
              <th className="p-2">가맹점</th>
              <th className="p-2 text-right">합계</th>
              <th className="p-2">검산</th>
              <th className="p-2">파일명</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                onClick={() => setOpenId(r.id)}
                className="cursor-pointer border-b hover:bg-slate-50"
              >
                <td className="p-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`${r.merchant_name || r.source_filename} 선택`}
                    checked={selected.has(r.id)}
                    onChange={() => toggle(r.id)}
                  />
                </td>
                <td className="p-2">{r.transaction_date}</td>
                <td className="p-2">
                  <button type="button" onClick={() => setOpenId(r.id)} className="text-left text-blue-700 underline">
                    {r.merchant_name || r.source_filename}
                  </button>
                </td>
                <td className="p-2 text-right">{won(r.total_amount)}</td>
                <td className="p-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${r.is_balanced ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}
                  >
                    {r.is_balanced ? "일치" : "불일치"}
                  </span>
                </td>
                <td className="p-2 text-slate-600">{r.source_filename}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={btn}
          disabled={offset === 0 || loading}
          onClick={() => go(Math.max(0, offset - PAGE_SIZE))}
        >
          이전
        </button>
        <span className="text-sm text-slate-600">{offset / PAGE_SIZE + 1} 페이지</span>
        <button
          type="button"
          className={btn}
          disabled={rows.length < PAGE_SIZE || loading}
          onClick={() => go(offset + PAGE_SIZE)}
        >
          다음
        </button>
      </div>
      {openId !== null && (
        <ReceiptDetailModal key={openId} receiptId={openId} onClose={() => setOpenId(null)} onDeleted={() => onDeleted(openId)} />
      )}
    </section>
  );
}
