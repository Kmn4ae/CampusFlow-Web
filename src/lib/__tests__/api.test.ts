import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  BankPdfError,
  exportSettlementExcel,
  exportSettlementPdf,
  fileError,
  heicToJpeg,
  isHeic,
  ocrReceipt,
  parseKbPdf,
} from "../api";
import type { SettlementPdfRequest } from "../../types/settlement";
import { supabase } from "../supabase";

vi.mock("../supabase", () => ({
  supabase: {
    auth: { getSession: vi.fn(), refreshSession: vi.fn(), signOut: vi.fn() },
  },
}));

const auth = vi.mocked(supabase.auth, true);
const fetchMock = vi.fn();

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

const lastCall = () => fetchMock.mock.calls.at(-1) as [string, RequestInit];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok1" } } } as never);
  auth.refreshSession.mockResolvedValue({ data: { session: { access_token: "tok2" } }, error: null } as never);
  auth.signOut.mockResolvedValue({ error: null } as never);
});

afterEach(() => vi.unstubAllGlobals());

const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });

describe("requests", () => {
  it("ocr posts FormData field `file` with Bearer token", async () => {
    fetchMock.mockResolvedValue(jsonRes({ merchant_name: "m" }));
    await expect(ocrReceipt(pdf)).resolves.toEqual({ merchant_name: "m" });
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/receipts/ocr");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("file")).toBe(pdf);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok1");
  });

  it("ocr carries org_id in the query when an org is given", async () => {
    fetchMock.mockResolvedValue(jsonRes({}));
    await ocrReceipt(pdf, 7);
    expect(lastCall()[0]).toBe("/api/v1/receipts/ocr?org_id=7");
    expect((lastCall()[1].body as FormData).has("org_id")).toBe(false); // the server reads it from the query only
  });
});

describe("401 handling", () => {
  it("refreshes once and retries with the new token", async () => {
    fetchMock.mockResolvedValueOnce(jsonRes({ detail: "x" }, 401)).mockResolvedValueOnce(jsonRes([]));
    await expect(ocrReceipt(pdf)).resolves.toEqual([]);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Headers(lastCall()[1].headers).get("Authorization")).toBe("Bearer tok2");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("two requests that both get 401 share one refresh", async () => {
    // the first call of each request is 401, the retries succeed
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
      new Headers(init.headers).get("Authorization") === "Bearer tok2" ? jsonRes([]) : jsonRes({ detail: "x" }, 401),
    );
    await expect(Promise.all([ocrReceipt(pdf), ocrReceipt(pdf, 7)])).resolves.toEqual([[], []]);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    // the shared promise is released: a later 401 refreshes again
    await ocrReceipt(pdf);
    expect(auth.refreshSession).toHaveBeenCalledTimes(2);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("signs out and throws ApiError 401 when still 401", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ name: "ApiError", status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("signs out when refresh is rejected (400)", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: { status: 400 } } as never);
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("treats a rate-limited refresh (429) as transient: no sign-out", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: { status: 429 } } as never);
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 503 });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("does not replay the request when another account signed in meanwhile", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok1", user: { id: "u1" } } } } as never);
    auth.refreshSession.mockResolvedValue({ data: { session: { access_token: "tokB", user: { id: "u2" } } }, error: null } as never);
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1); // the file was not resent with the other account's token
    expect(auth.signOut).not.toHaveBeenCalled(); // and the other account stays signed in
  });

  it("does not sign out an account that signed in while the retry was pending", async () => {
    auth.getSession
      .mockResolvedValueOnce({ data: { session: { access_token: "tokA", user: { id: "u1" } } } } as never) // request start
      .mockResolvedValue({ data: { session: { access_token: "tokB", user: { id: "u2" } } } } as never); // stored session when the retry fails
    auth.refreshSession.mockResolvedValue({ data: { session: { access_token: "tokA2", user: { id: "u1" } } }, error: null } as never);
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("forced sign-out after a rejected token clears only the local session", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 401 });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it.each([0, undefined, 503])("keeps the session on transient refresh failure (status %s)", async (status) => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 401));
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: { status } } as never);
    await expect(ocrReceipt(pdf)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("일시적으로") });
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe("error mapping", () => {
  const fail = async (status: number, body: unknown) => {
    fetchMock.mockResolvedValue(jsonRes(body, status));
    return ocrReceipt(pdf).then(
      () => new ApiError(-1, "no error thrown"),
      (e: ApiError) => e,
    );
  };

  it("422 and an unlisted status get a general message; the server's own text stays in detail", async () => {
    expect((await fail(422, { detail: [{ msg: "field required" }] })).message).toMatch(/형식/);
    const e = await fail(500, { detail: "Internal" });
    expect([e.status, e.message, e.detail]).toEqual([500, "요청 처리 중 오류가 발생했습니다. (500)", "Internal"]);
  });

  it("403 names the officer role that is missing", async () => {
    const e = await fail(403, { detail: "Active officer membership required" });
    expect([e.status, e.message]).toEqual([403, "현직 임원 권한이 필요합니다. 소속과 역할을 확인해 주세요."]);
  });

  it("429 asks to wait, 413 names the size limit", async () => {
    const limited = await fail(429, { detail: "Too many requests. Try again later." });
    expect([limited.status, limited.message]).toEqual([429, "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."]);
    expect((await fail(413, { detail: "File exceeds 10 MB." })).message).toBe("파일이 10MB를 초과합니다.");
  });

  it("502 and network failure", async () => {
    expect((await fail(502, { detail: "db" })).message).toBe("서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const e = await ocrReceipt(pdf).then(
      () => new ApiError(-1, "no error thrown"),
      (x: ApiError) => x,
    );
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(0);
    expect(e.message).toMatch(/연결/);
  });
});

describe("fileError", () => {
  it("rejects bad extension and files over 10MB", () => {
    expect(fileError(new File(["x"], "a.txt"))).toMatch(/지원하지 않는/);
    const big = new File(["x"], "a.jpg");
    Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
    expect(fileError(big)).toMatch(/10MB/);
    expect(fileError(new File(["x"], "A.JPG"))).toBeNull();
  });

  it("accepts an iPhone photo (.heic/.heif, any case) and still limits it to 10MB", () => {
    for (const name of ["a.heic", "A.HEIC", "b.heif", "IMG_0001.HeIf"]) expect(fileError(new File(["x"], name)), name).toBeNull();
    const big = new File(["x"], "a.heic");
    Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
    expect(fileError(big)).toMatch(/10MB/);
    expect(fileError(new File(["x"], "a.txt"))).toMatch(/\.heic, \.heif/); // the refusal lists what is allowed
  });

  it("isHeic goes by the name's last extension only", () => {
    expect([isHeic(new File(["x"], "a.heic")), isHeic(new File(["x"], "A.HEIF")), isHeic(new File(["x"], "a.heic.png")), isHeic(new File(["x"], "heic"))]).toEqual([true, true, false, false]);
  });
});

describe("heicToJpeg", () => {
  const heic = new File(["h"], "IMG_0001.HEIC", { type: "" });
  const jpegRes = () => new Response("jpegbytes", { status: 200, headers: { "content-type": "image/jpeg" } });

  it("posts the photo as FormData `file` with the token and returns a .jpg File", async () => {
    fetchMock.mockResolvedValue(jpegRes());
    const out = await heicToJpeg(heic);
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/images/to-jpeg");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("file")).toBe(heic);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok1");
    expect([out.name, out.type, await out.text()]).toEqual(["IMG_0001.jpg", "image/jpeg", "jpegbytes"]);
  });

  it("an unreadable photo, an oversized one and a lost session keep the usual Korean messages", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: "Unreadable or corrupt image." }, 400));
    await expect(heicToJpeg(heic)).rejects.toMatchObject({ status: 400, message: "파일을 처리할 수 없습니다. 파일이 손상되었거나 형식이 올바르지 않습니다." });
    fetchMock.mockResolvedValue(jsonRes({ detail: "File exceeds 10 MB." }, 413));
    await expect(heicToJpeg(heic)).rejects.toMatchObject({ status: 413, message: "파일이 10MB를 초과합니다." });
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(heicToJpeg(heic)).rejects.toMatchObject({ status: 0 });
  });
});

describe("exportSettlementExcel", () => {
  const period = { from: "2026-03-01", to: "2026-06-30" };
  const stubDownload = () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let name = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    return { create, name: () => name };
  };

  it("posts the year, period and mode and saves the file under the server's Korean name", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(
      new Response(new Blob(["x"]), { status: 200, headers: { "Content-Disposition": `attachment; filename="settlement_2026.xlsx"; filename*=UTF-8''${encodeURIComponent("결산_2026_공개용")}.xlsx` } }),
    );
    await exportSettlementExcel(7, period, "internal");
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/settlement/export-excel");
    expect(JSON.parse(init.body as string)).toEqual({ fiscal_year_id: 7, date_from: "2026-03-01", date_to: "2026-06-30", mode: "internal" });
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok1");
    expect(dl.name()).toBe("결산_2026_공개용.xlsx");
  });

  it("takes the plain filename when there is no filename*, and releases the URL", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200, headers: { "Content-Disposition": 'attachment; filename="s_2026.xlsx"' } }));
    await exportSettlementExcel(7, period, "public");
    expect(dl.name()).toBe("s_2026.xlsx");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("falls back to settlement.xlsx without a header", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200 }));
    await exportSettlementExcel(7, period, "public");
    expect(dl.name()).toBe("settlement.xlsx");
  });

  it("403, 404 and 422 read as settlement problems, not receipt ones", async () => {
    const dl = stubDownload();
    for (const [status, text] of [[403, "명단을 볼 수 있는 임원만"], [404, "회계연도를 찾을 수 없습니다"], [422, "회계연도 안이어야"]] as const) {
      fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, status));
      await expect(exportSettlementExcel(7, period, "internal")).rejects.toMatchObject({ status, message: expect.stringContaining(text) });
    }
    expect(dl.create).not.toHaveBeenCalled();
  });

  it("other errors keep the usual messages, and a file is dropped when the account changed meanwhile", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 502));
    await expect(exportSettlementExcel(7, period, "public")).rejects.toMatchObject({ status: 502, message: expect.stringContaining("서버에 연결하지") });
    auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: "tok1", user: { id: "a" } } } } as never);
    auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok1", user: { id: "b" } } } } as never);
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200 }));
    await expect(exportSettlementExcel(7, period, "public")).rejects.toMatchObject({ status: 401 });
    expect(dl.create).not.toHaveBeenCalled();
  });
});

describe("exportSettlementPdf", () => {
  const stubDownload = () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let name = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    return { create, name: () => name };
  };
  const req: SettlementPdfRequest = { doc_type: "evidence", fiscal_year_id: 7, date_from: "2026-03-01", date_to: "2026-06-30", exclude_ids: [3, 9] };

  it("posts the request as it is, with the Bearer token, and saves the file under the server's Korean name", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(
      new Response(new Blob(["%PDF"]), { status: 200, headers: { "Content-Disposition": `attachment; filename="settlement.pdf"; filename*=UTF-8''${encodeURIComponent("증빙철_2026_20260301_20260630")}.pdf` } }),
    );
    await exportSettlementPdf(req);
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/settlement/export-pdf");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ doc_type: "evidence", fiscal_year_id: 7, date_from: "2026-03-01", date_to: "2026-06-30", exclude_ids: [3, 9] });
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok1");
    expect(dl.name()).toBe("증빙철_2026_20260301_20260630.pdf");
  });

  it("a handover carries no period and no other option", async () => {
    stubDownload();
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200 }));
    await exportSettlementPdf({ doc_type: "handover", fiscal_year_id: 7 });
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({ doc_type: "handover", fiscal_year_id: 7 });
  });

  it("falls back to settlement.pdf without a header", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200 }));
    await exportSettlementPdf({ doc_type: "report", fiscal_year_id: 7, mode: "public" });
    expect(dl.name()).toBe("settlement.pdf");
  });

  it("403, 404, 413 and 422 read as PDF problems, 413 tells to split the period", async () => {
    const dl = stubDownload();
    for (const [status, text] of [
      [403, "명단을 볼 수 있는 임원만"],
      [404, "회계연도 또는 마감 기록을 찾을 수 없습니다"],
      [413, "증빙 사진 60장, 내역 5,000줄까지). 기간을 나누어"],
      [422, "회계연도 안이어야"],
    ] as const) {
      fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, status));
      await expect(exportSettlementPdf(req)).rejects.toMatchObject({ status, message: expect.stringContaining(text) });
    }
    expect(dl.create).not.toHaveBeenCalled();
  });

  it("other errors keep the usual messages, and a file is dropped when the account changed meanwhile", async () => {
    const dl = stubDownload();
    fetchMock.mockResolvedValue(jsonRes({ detail: "x" }, 502));
    await expect(exportSettlementPdf(req)).rejects.toMatchObject({ status: 502, message: expect.stringContaining("서버에 연결하지") });
    auth.getSession.mockResolvedValueOnce({ data: { session: { access_token: "tok1", user: { id: "a" } } } } as never);
    auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok1", user: { id: "b" } } } } as never);
    fetchMock.mockResolvedValue(new Response(new Blob(["x"]), { status: 200 }));
    await expect(exportSettlementPdf(req)).rejects.toMatchObject({ status: 401 });
    expect(dl.create).not.toHaveBeenCalled();
  });
});

describe("parseKbPdf", () => {
  it("posts the file and the password in the body and returns the rows", async () => {
    fetchMock.mockResolvedValue(jsonRes({ rows: [{ balance: 1 }] }));
    await expect(parseKbPdf(pdf, "secret")).resolves.toEqual([{ balance: 1 }]);
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/bank/parse-kb-pdf");
    const form = init.body as FormData;
    expect([form.get("file"), form.get("password")]).toEqual([pdf, "secret"]);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok1");
  });

  it("sends no password field when there is none", async () => {
    fetchMock.mockResolvedValue(jsonRes({ rows: [] }));
    await parseKbPdf(pdf, "");
    expect((lastCall()[1].body as FormData).has("password")).toBe(false);
  });

  it("the parser's refusal becomes a coded Korean error", async () => {
    fetchMock.mockResolvedValue(jsonRes({ detail: { code: "chain", line: 3 } }, 400));
    const e = await parseKbPdf(pdf, "").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BankPdfError);
    expect(e).toMatchObject({ status: 400, code: "chain", line: 3 });
    expect((e as Error).message).toContain("위에서 3번째 거래");
  });

  it("a 400 that is not the parser's is an unreadable file; other statuses keep their message", async () => {
    fetchMock.mockResolvedValueOnce(jsonRes({ detail: "boom" }, 400));
    await expect(parseKbPdf(pdf, "")).rejects.toMatchObject({ code: "unreadable", line: null });
    fetchMock.mockResolvedValueOnce(jsonRes({ detail: "x" }, 413));
    await expect(parseKbPdf(pdf, "")).rejects.toMatchObject({ status: 413, message: "파일이 10MB를 초과합니다." });
  });
});

