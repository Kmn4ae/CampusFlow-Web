import { useEffect, useState } from "react";
import { LoaderCircle, Plus, Trash2 } from "lucide-react";
import { computeBalance } from "../lib/balance";
import { confirmReceipt } from "../lib/api";
import { toReceiptIn } from "../types/receipt";
import { notify } from "./Toast";
import type { LineItemIn, ReceiptIn, ReceiptOut, SaveResultOut } from "../types/receipt";

interface Props {
  receipt: ReceiptOut;
  file: File | null;
  orgId?: number; // the org it was read for, not the one selected now
  onSaved(result: SaveResultOut | null): void;
}

interface Row {
  key: number;
  item: LineItemIn;
  suggested: string;
}

const inputCls = "w-full rounded border border-slate-300 px-2 py-1 text-sm";

// Text input that accepts 0 and negatives; "-" or "1." stay as typed until they parse.
function NumInput({
  value,
  onChange,
  label,
  nullable,
  id,
  report,
}: {
  id: string;
  report(id: string, ok: boolean): void;
  value: number | null;
  onChange(v: number | null): void;
  label: string;
  nullable?: boolean;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  // Won (KRW) and quantities are integers on the API: "-", "12." or "12.5" stay visible but block saving
  const ok = text === "" || /^-?\d+$/.test(text);
  useEffect(() => {
    report(id, ok);
    return () => report(id, true);
  }, [id, ok]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      aria-label={label}
      aria-invalid={!ok}
      inputMode="numeric"
      className={`${inputCls} text-right`}
      value={text}
      onChange={(e) => {
        const t = e.target.value.trim();
        if (t === "") {
          setText("");
          onChange(nullable ? null : 0);
        } else if (/^-?\d*\.?\d*$/.test(t)) {
          setText(t);
          if (/^-?\d+$/.test(t)) onChange(Number(t)); // only whole numbers reach the receipt
        }
      }}
    />
  );
}

function Chip({ text, onClick }: { text: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 hover:bg-amber-200"
    >
      추천: {text}
    </button>
  );
}

export default function ReceiptEditor({ receipt, file, orgId, onSaved }: Props) {
  // head.items is the untouched OCR list; the edited rows replace it on save
  const [head, setHead] = useState<ReceiptIn>(() => toReceiptIn(receipt));
  const [nextKey, setNextKey] = useState(receipt.items.length);
  const [rows, setRows] = useState<Row[]>(() =>
    toReceiptIn(receipt).items.map((item, i) => ({
      key: i,
      item,
      suggested: receipt.items[i].suggested_name,
    })),
  );
  const [updateIfDuplicate, setUpdateIfDuplicate] = useState(false);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const report = (id: string, ok: boolean) =>
    setInvalid((s) => {
      if (s.has(id) === !ok) return s;
      const n = new Set(s);
      if (ok) n.delete(id);
      else n.add(id);
      return n;
    });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SaveResultOut | null | undefined>(undefined);

  const items = rows.map((r) => r.item);
  const balance = computeBalance({ items, subtotal: head.subtotal, tax: head.tax, total_amount: head.total_amount });
  const setH = <K extends keyof ReceiptIn>(k: K, v: ReceiptIn[K]) => setHead((h) => ({ ...h, [k]: v }));
  const setItem = (key: number, patch: Partial<LineItemIn>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, item: { ...r.item, ...patch } } : r)));

  const addRow = () => {
    setRows((rs) => [
      ...rs,
      {
        key: nextKey,
        suggested: "",
        item: { name: "", quantity: 1, unit_price: null, amount: 0, barcode: "", raw_name: "", confidence: 1, raw_line: "" },
      },
    ]);
    setNextKey(nextKey + 1);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await confirmReceipt(
        {
          receipt: { ...head, items },
          update_if_duplicate: updateIfDuplicate,
          learn_catalog_only: false,
          org_id: orgId,
          source_filename: file?.name ?? "",
          ocr_token: receipt.ocr_token, // what the server read; edits above do not change it
        },
        file,
      );
      setResult(res);
      notify("영수증이 저장되었습니다.");
      onSaved(res);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "저장 중 오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const v = receipt.validation;
  const textField = (k: "merchant_name" | "business_number" | "transaction_date" | "approval_number" | "representative", label: string) => (
    <label className="block text-xs text-slate-600">
      {label}
      <input className={inputCls} value={head[k]} onChange={(e) => setH(k, e.target.value)} />
    </label>
  );
  const numField = (k: "total_amount" | "subtotal" | "tax" | "discount_amount", label: string) => (
    <label className="block text-xs text-slate-600">
      {label}
      <NumInput id={k} report={report} label={label} nullable value={head[k]} onChange={(n) => setH(k, n)} />
    </label>
  );

  return (
    <div className="space-y-3">
      {v?.format_status === "reject" && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800">
          <p className="font-medium">영수증 형식이 거부되었습니다{v.format_message ? `: ${v.format_message}` : ""}</p>
          <ul className="list-disc pl-5">
            {v.format_reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="text-xs">수정해도 저장이 거부될 수 있습니다. 거부되면 더 선명한 파일을 올려 주세요.</p>
        </div>
      )}
      {receipt.duplicate_of_id !== null && (
        <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
          <p>
            이미 저장된 영수증(#{receipt.duplicate_of_id})과 중복입니다.
            {receipt.duplicate_reason ? ` (${receipt.duplicate_reason})` : ""}
          </p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={updateIfDuplicate} onChange={(e) => setUpdateIfDuplicate(e.target.checked)} />
            중복이면 기존 영수증 갱신
          </label>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          {textField("merchant_name", "상호")}
          {receipt.suggested_merchant_name && receipt.suggested_merchant_name !== head.merchant_name && (
            <Chip text={receipt.suggested_merchant_name} onClick={() => setH("merchant_name", receipt.suggested_merchant_name)} />
          )}
        </div>
        {textField("business_number", "사업자번호")}
        {textField("transaction_date", "거래일")}
        {textField("approval_number", "승인번호")}
        {textField("representative", "대표자")}
        {numField("total_amount", "총액")}
        {numField("subtotal", "공급가액")}
        {numField("tax", "세액")}
        {numField("discount_amount", "할인액")}
      </div>

      <div className="flex items-center gap-2 text-sm">
        <span
          data-testid="balance-badge"
          className={`rounded px-2 py-0.5 ${
            balance.expectedTotal === null
              ? "bg-amber-100 text-amber-800"
              : balance.isBalanced
                ? "bg-green-100 text-green-800"
                : "bg-red-100 text-red-800"
          }`}
        >
          {balance.expectedTotal === null ? "합계 없음" : balance.isBalanced ? "일치" : `불일치 (차액 ${balance.diffAmount}원)`}
        </span>
        <span className="text-xs text-slate-500">품목 합계 {balance.itemsSum}원</span>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th>품목</th>
            <th>수량</th>
            <th>단가</th>
            <th>금액</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key}>
              <td>
                <input
                  aria-label={`품목 ${i + 1} 이름`}
                  className={inputCls}
                  value={r.item.name}
                  onChange={(e) => setItem(r.key, { name: e.target.value })}
                />
                {r.suggested && r.suggested !== r.item.name && (
                  <Chip text={r.suggested} onClick={() => setItem(r.key, { name: r.suggested })} />
                )}
              </td>
              <td>
                <NumInput id={`${r.key}-q`} report={report} label={`품목 ${i + 1} 수량`} value={r.item.quantity} onChange={(n) => setItem(r.key, { quantity: n ?? 0 })} />
              </td>
              <td>
                <NumInput id={`${r.key}-u`} report={report} label={`품목 ${i + 1} 단가`} nullable value={r.item.unit_price} onChange={(n) => setItem(r.key, { unit_price: n })} />
              </td>
              <td>
                <NumInput id={`${r.key}-a`} report={report} label={`품목 ${i + 1} 금액`} value={r.item.amount} onChange={(n) => setItem(r.key, { amount: n ?? 0 })} />
              </td>
              <td>
                <button
                  type="button"
                  aria-label={`품목 ${i + 1} 삭제`}
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  className="p-1 text-slate-500 hover:text-red-600"
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={addRow} className="flex items-center gap-1 text-sm text-blue-700">
        <Plus size={14} /> 품목 추가
      </button>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {result !== undefined && (
        <p role="status" className="text-sm text-green-700">
          {result === null
            ? "저장 요청이 처리되었습니다."
            : `저장 완료 #${result.receipt_id}` +
              (result.is_duplicate ? ` · 중복${result.duplicate_reason ? ` (${result.duplicate_reason})` : ""}` : "") +
              (result.updated_existing ? " · 기존 영수증 갱신됨" : "") +
              (result.image_backfilled ? " · 이미지 보완됨" : "")}
        </p>
      )}
      {invalid.size > 0 && <p className="text-sm text-amber-700">금액·수량은 원 단위 정수로 입력해야 저장할 수 있습니다.</p>}
      <button
        type="button"
        disabled={saving || invalid.size > 0}
        onClick={save}
        className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {saving && <LoaderCircle size={14} className="animate-spin" />}
        확정 저장
      </button>
    </div>
  );
}
