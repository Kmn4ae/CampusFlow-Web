import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { deleteReceipt, getImageUrl, getReceipt } from "../lib/api";
import type { ReceiptDetailOut } from "../types/receipt";
import { notify } from "./Toast";

const won = (n: number | null) => (n == null ? "-" : `${n.toLocaleString("ko-KR")}원`);
const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export default function ReceiptDetailModal({
  receiptId,
  onClose,
  onDeleted,
}: {
  receiptId: number;
  onClose(): void;
  onDeleted(): void;
}) {
  const [detail, setDetail] = useState<ReceiptDetailOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getReceipt(receiptId)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setError(msg(e, "영수증을 불러오지 못했습니다.")));
    return () => {
      cancelled = true;
    };
  }, [receiptId]);

  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Move focus into the dialog; give it back on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => prev?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !dialogRef.current) return;
      // Wrap Tab / Shift+Tab inside the dialog.
      const f = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, iframe, [tabindex]:not([tabindex="-1"])',
      );
      if (f.length === 0) return e.preventDefault();
      const first = f[0];
      const last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function showImage() {
    setImageLoading(true);
    setImageError(null);
    try {
      setImageUrl((await getImageUrl(receiptId)).url);
    } catch (e) {
      setImageError(msg(e, "원본을 불러오지 못했습니다."));
    } finally {
      setImageLoading(false);
    }
  }

  async function remove() {
    if (!window.confirm("이 영수증을 삭제하시겠습니까? 삭제한 영수증은 복구할 수 없습니다.")) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteReceipt(receiptId);
      notify("영수증이 삭제되었습니다.");
      onDeleted();
    } catch (e) {
      setError(msg(e, "삭제하지 못했습니다."));
      setDeleting(false);
    }
  }

  const isPdf = detail?.image_path.toLowerCase().endsWith(".pdf");
  const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="영수증 상세"
        className="max-h-full w-full max-w-3xl space-y-4 overflow-auto rounded-lg bg-white p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">영수증 상세</h2>
          <button ref={closeRef} type="button" aria-label="닫기" onClick={onClose} className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {!detail && !error && <p className="text-sm text-slate-500">불러오는 중...</p>}
        {detail && (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {(
                [
                  ["가맹점", detail.merchant_name],
                  ["사업자번호", detail.business_number],
                  ["날짜", detail.transaction_date],
                  ["승인번호", detail.approval_number],
                  ["공급가액", won(detail.subtotal)],
                  ["세액", won(detail.tax)],
                  ["할인", won(detail.discount_amount)],
                  ["합계", won(detail.total_amount)],
                  ["품목합", won(detail.items_sum)],
                  ["검산", detail.is_balanced ? "일치" : "불일치"],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="w-20 shrink-0 text-slate-500">{k}</dt>
                  <dd>{v || "-"}</dd>
                </div>
              ))}
            </dl>
            <table className="w-full text-left text-sm">
              <thead className="border-b text-slate-600">
                <tr>
                  <th className="p-1">품목</th>
                  <th className="p-1 text-right">수량</th>
                  <th className="p-1 text-right">단가</th>
                  <th className="p-1 text-right">금액</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((it) => (
                  <tr key={it.line_order} className="border-b">
                    <td className="p-1">{it.name}</td>
                    <td className="p-1 text-right">{it.quantity}</td>
                    <td className="p-1 text-right">{won(it.unit_price)}</td>
                    <td className="p-1 text-right">{won(it.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.warnings.length > 0 && (
              <ul className="list-disc rounded bg-amber-50 p-2 pl-6 text-sm text-amber-800">
                {detail.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            {imageError && (
              <p role="alert" className="text-sm text-red-600">
                {imageError}
              </p>
            )}
            {imageUrl &&
              (isPdf ? (
                <div className="space-y-1">
                  <iframe src={imageUrl} title="영수증 원본" className="h-96 w-full rounded border" />
                  <a href={imageUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 underline">
                    새 탭에서 열기
                  </a>
                </div>
              ) : (
                <img src={imageUrl} alt="영수증 원본" className="max-h-96 rounded border" />
              ))}
            <div className="flex gap-2">
              {detail.image_path && !imageUrl && (
                <button type="button" onClick={showImage} disabled={imageLoading} className={`${btn} flex items-center gap-1`}>
                  {imageLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  원본 보기
                </button>
              )}
              <button
                type="button"
                onClick={remove}
                disabled={deleting}
                className={`${btn} flex items-center gap-1 text-red-700`}
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                삭제
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
