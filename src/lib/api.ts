import type { ParsedBankRow } from "../types/bank";
import type { SettlementMode, SettlementPdfRequest, SettlementPeriod } from "../types/settlement";
import type {
  BatchFileOutcome,
  ConfirmReceiptRequest,
  ImageUrlOut,
  ReceiptDetailOut,
  ReceiptOut,
  ReceiptSummaryOut,
  SaveResultOut,
} from "../types/receipt";
import { bankPdfMessage } from "./bank";
import { supabase } from "./supabase";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_BATCH_FILES = 20;
export const ALLOWED_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"];

/** An iPhone photo. Only Safari can draw it, and a file kept in Storage must be viewable: see heicToJpeg. */
export const isHeic = (file: File): boolean => /\.(heic|heif)$/i.test(file.name);

const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "";
const API = "/api/v1/receipts";
const FORMAT_REJECTED = "Receipt format rejected:";
const REJECTED_AT_READ = "Receipt format rejected when the file was read";
const RESCAN =
  "인식 정보가 만료(1시간)되었거나 올바르지 않습니다. 목록에서 이 파일을 제거한 뒤 다시 추가해 인식해 주세요.";

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, message: string, detail = "") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export function fileError(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return `지원하지 않는 파일 형식입니다. (${ALLOWED_EXTENSIONS.join(", ")} 만 가능)`;
  }
  if (file.size > MAX_FILE_BYTES) return "파일이 10MB를 초과합니다.";
  return null;
}

const hasKorean = (s: string) => /[가-힣]/.test(s);

// FastAPI: detail is a string (HTTPException) or a list of {msg, ...} (request validation).
function detailText(body: unknown): string {
  const d = (body as { detail?: unknown } | null)?.detail;
  if (typeof d === "string") return d;
  if (d && typeof d === "object" && !Array.isArray(d)) return JSON.stringify(d); // the bank parser's {code, line}
  if (Array.isArray(d)) {
    return d.map((e) => (typeof e === "string" ? e : ((e as { msg?: string })?.msg ?? ""))).filter(Boolean).join("; ");
  }
  return "";
}

function messageFor(status: number, detail: string): string {
  switch (status) {
    case 400:
      return "파일을 처리할 수 없습니다. 파일이 손상되었거나 형식이 올바르지 않습니다.";
    case 401:
      return "세션이 만료되었습니다. 다시 로그인해 주세요.";
    case 404:
      return "요청한 영수증을 찾을 수 없습니다.";
    case 409:
      return hasKorean(detail) ? detail : "이미 저장된 영수증과 충돌합니다.";
    case 413:
      return "파일 크기가 제한을 초과했습니다(단건 10MB, 일괄 50MB까지).";
    case 422: {
      if (detail.startsWith(REJECTED_AT_READ)) {
        return "인식할 때 형식이 거부된 영수증은 내용을 고쳐도 저장할 수 없습니다. 더 선명한 파일을 올려 주세요.";
      }
      const i = detail.indexOf(FORMAT_REJECTED);
      if (i >= 0) {
        const reasons = detail.slice(i + FORMAT_REJECTED.length).trim();
        return `영수증 형식이 거부되었습니다${reasons ? `: ${reasons}` : "."}`;
      }
      return "요청 형식이 올바르지 않습니다.";
    }
    case 429:
      return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    case 502:
      return "데이터베이스 연결에 실패했습니다. 잠시 후 다시 시도해 주세요.";
    case 503:
      return "인증 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.";
    default:
      return `요청 처리 중 오류가 발생했습니다. (${status})`;
  }
}

/** The signed-in user stored in this browser right now (another tab can switch it mid-request). */
async function currentUserId(): Promise<string | undefined> {
  return (await supabase.auth.getSession()).data.session?.user?.id;
}

// Concurrent 401s share one refresh: a second refreshSession with the already-rotated refresh token can be rejected,
// and a rejection signs the (healthy) session out
let refreshing: ReturnType<typeof supabase.auth.refreshSession> | null = null;
function refreshOnce() {
  refreshing ??= supabase.auth.refreshSession().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const attempt = async (token: string | undefined) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    try {
      return await fetch(`${BASE_URL}${path}`, { ...init, headers });
    } catch {
      throw new ApiError(0, "서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요.");
    }
  };

  let res = await attempt(data.session?.access_token);
  if (res.status === 401) {
    const { data: refreshed, error } = await refreshOnce();
    // Transient failure (network / 429 / 5xx): keep the session, only a definitive rejection signs out
    if (error && (!error.status || error.status === 429 || error.status >= 500)) {
      throw new ApiError(503, "인증 서버에 일시적으로 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
    }
    // Another account signed in meanwhile: never replay this request under its token, and leave its session alone
    const startUser = data.session?.user?.id;
    const nowUser = refreshed?.session?.user?.id;
    if (startUser && nowUser && startUser !== nowUser) throw new ApiError(401, messageFor(401, ""));
    const token = refreshed?.session?.access_token;
    if (!error && token) res = await attempt(token);
    if (error || !token || res.status === 401) {
      // Clear the rejected session only if it is still the one this request started with.
      // shortcut: the check and the sign-out are two SDK calls (no conditional sign-out exists), so an account
      // switch landing between them can still be signed out; it only costs that user a fresh sign-in.
      const nowStored = await currentUserId();
      if (!nowStored || nowStored === startUser) await supabase.auth.signOut({ scope: "local" });
      throw new ApiError(401, messageFor(401, ""));
    }
  }
  if (!res.ok) {
    const detail = detailText(await res.json().catch(() => null));
    throw new ApiError(res.status, messageFor(res.status, detail), detail);
  }
  return res;
}

async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

/** orgId: whose catalog the server reads on top of the global one; omitted = global only. */
export function ocrReceipt(file: File, orgId?: number): Promise<ReceiptOut> {
  const form = new FormData();
  form.append("file", file);
  return json<ReceiptOut>(`${API}/ocr${orgId != null ? `?org_id=${orgId}` : ""}`, { method: "POST", body: form });
}

/** The photo as an upright JPEG (long side <= 2400 px), made by the server; the original is not kept anywhere. */
export async function heicToJpeg(file: File): Promise<File> {
  const form = new FormData();
  form.append("file", file);
  const bytes = await (await send("/api/v1/images/to-jpeg", { method: "POST", body: form })).arrayBuffer();
  return new File([bytes], file.name.replace(/\.(heic|heif)$/i, ".jpg"), { type: "image/jpeg" });
}

export function batchReceipts(files: File[], autoSave: boolean, orgId?: number): Promise<BatchFileOutcome[]> {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  const query = `auto_save=${autoSave}${orgId != null ? `&org_id=${orgId}` : ""}`;
  return json<BatchFileOutcome[]>(`${API}/batch?${query}`, { method: "POST", body: form });
}

export async function confirmReceipt(req: ConfirmReceiptRequest, file?: File | null): Promise<SaveResultOut | null> {
  const form = new FormData();
  form.append("payload", JSON.stringify(req));
  if (file) form.append("file", file);
  try {
    return await json<SaveResultOut | null>(`${API}/confirm`, { method: "POST", body: form });
  } catch (e) {
    // A 403 from confirm is the OCR token: expired, or not issued to this user for this file
    if (e instanceof ApiError && e.status === 403) throw new ApiError(403, RESCAN, e.detail);
    throw e;
  }
}

export function listReceipts(limit: number, offset: number): Promise<ReceiptSummaryOut[]> {
  return json(`${API}?limit=${limit}&offset=${offset}`);
}

export function getReceipt(id: number): Promise<ReceiptDetailOut> {
  return json(`${API}/${id}`);
}

export async function deleteReceipt(id: number): Promise<void> {
  await send(`${API}/${id}`, { method: "DELETE" }); // 204, no body
}

export function getImageUrl(id: number): Promise<ImageUrlOut> {
  return json(`${API}/${id}/image-url`);
}

function filenameFrom(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through to plain filename */
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  return (plain?.[1] ?? plain?.[2])?.trim() || fallback;
}

/** Save a generated file, unless the signed-in account changed while it was made: never keep that data on this shared browser. */
async function saveDownload(res: Response, startUser: string | undefined, fallbackName: string): Promise<void> {
  const blob = await res.blob();
  if ((await currentUserId()) !== startUser) {
    throw new ApiError(401, "계정이 바뀌어 다운로드를 취소했습니다.");
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filenameFrom(res.headers.get("Content-Disposition"), fallbackName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function exportExcel(ids: number[]): Promise<void> {
  const startUser = await currentUserId();
  const res = await send(`${API}/export-excel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ receipt_ids: ids }),
  });
  await saveDownload(res, startUser, "receipts.xlsx");
}

const SETTLEMENT_ERRORS: Record<number, string> = {
  403: "내부용 결산은 명단을 볼 수 있는 임원만 받을 수 있습니다.",
  404: "회계연도를 찾을 수 없습니다.",
  422: "결산 기간은 그 회계연도 안이어야 합니다.",
};

/** The settlement workbook of a period inside one fiscal year; "internal" needs the right to read the roster. */
export async function exportSettlementExcel(fiscalYearId: number, period: SettlementPeriod, mode: SettlementMode): Promise<void> {
  const startUser = await currentUserId();
  let res: Response;
  try {
    res = await send("/api/v1/settlement/export-excel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fiscal_year_id: fiscalYearId, date_from: period.from, date_to: period.to, mode }),
    });
  } catch (e) {
    if (e instanceof ApiError && SETTLEMENT_ERRORS[e.status]) throw new ApiError(e.status, SETTLEMENT_ERRORS[e.status], e.detail);
    throw e;
  }
  await saveDownload(res, startUser, "settlement.xlsx");
}

const PDF_ERRORS: Record<number, string> = {
  403: "이 PDF는 명단을 볼 수 있는 임원만 받을 수 있습니다.",
  404: "회계연도 또는 마감 기록을 찾을 수 없습니다.",
  413: "증빙 사진이 너무 많습니다(60장까지). 기간을 나누어 다시 시도해 주세요.",
  422: "결산 기간은 그 회계연도 안이어야 하고, 증빙철에서 뺄 수 있는 건은 200건까지입니다.",
};

/** An official A4 PDF made by the server: 수지결산서, 연도 마감 확인서, 은행 대조표 or 증빙철. The server decides what the caller may get. */
export async function exportSettlementPdf(req: SettlementPdfRequest): Promise<void> {
  const startUser = await currentUserId();
  let res: Response;
  try {
    res = await send("/api/v1/settlement/export-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
  } catch (e) {
    if (e instanceof ApiError && PDF_ERRORS[e.status]) throw new ApiError(e.status, PDF_ERRORS[e.status], e.detail);
    throw e;
  }
  await saveDownload(res, startUser, "settlement.pdf");
}

/** The bank parser refused the file: a code (see bankPdfMessage) and the row it stopped at, if any. */
export class BankPdfError extends ApiError {
  code: string;
  line: number | null;
  constructor(code: string, line: number | null) {
    super(400, bankPdfMessage(code, line), code);
    this.name = "BankPdfError";
    this.code = code;
    this.line = line;
  }
}

/** Rows of a KB 거래내역 PDF, oldest first. The password travels in the request body and is not kept. */
export async function parseKbPdf(file: File, password: string): Promise<ParsedBankRow[]> {
  const form = new FormData();
  form.append("file", file);
  if (password) form.append("password", password);
  try {
    return (await json<{ rows: ParsedBankRow[] }>("/api/v1/bank/parse-kb-pdf", { method: "POST", body: form })).rows;
  } catch (e) {
    if (e instanceof ApiError && e.status === 400) {
      let d: { code?: unknown; line?: unknown } = {};
      try {
        d = JSON.parse(e.detail) as typeof d;
      } catch {
        /* not the parser's detail: falls through to the generic message */
      }
      throw new BankPdfError(typeof d.code === "string" ? d.code : "unreadable", typeof d.line === "number" ? d.line : null);
    }
    throw e;
  }
}

