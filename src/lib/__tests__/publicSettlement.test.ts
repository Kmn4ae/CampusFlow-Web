import { describe, expect, it } from "vitest";
import type { PublicLedgerRow } from "../../types/publicSettlement";
import { canPublishRole, defaultTitle, expiryError, expiryIso, filterLedger, shareUrl, snapshotStatus, titleError, todayKst } from "../publicSettlement";
import { role } from "../../test/orgFixtures";

const NOW = Date.parse("2026-12-21T12:00:00+09:00");

describe("snapshotStatus", () => {
  it("폐기 > 만료 > 공개 중 순으로 판정한다", () => {
    expect(snapshotStatus({ revoked_at: "2026-12-01T00:00:00Z", expires_at: null }, NOW)).toBe("revoked");
    expect(snapshotStatus({ revoked_at: "2026-12-01T00:00:00Z", expires_at: "2026-01-01T00:00:00Z" }, NOW)).toBe("revoked");
    expect(snapshotStatus({ revoked_at: null, expires_at: "2026-12-21T12:00:00+09:00" }, NOW)).toBe("expired"); // 경계는 만료
    expect(snapshotStatus({ revoked_at: null, expires_at: "2026-12-21T12:00:01+09:00" }, NOW)).toBe("active");
    expect(snapshotStatus({ revoked_at: null, expires_at: null }, NOW)).toBe("active");
  });
});

describe("만료일", () => {
  it("그날 23:59:59 한국 시각까지, 비우면 기한 없음", () => {
    expect(expiryIso("2026-12-31")).toBe("2026-12-31T23:59:59+09:00");
    expect(expiryIso("")).toBeNull();
  });
  it("오늘은 되고 어제는 안 되며 잘못된 날짜는 거부한다", () => {
    expect(expiryError("", NOW)).toBeNull();
    expect(expiryError("2026-12-21", NOW)).toBeNull();
    expect(expiryError("2026-12-20", NOW)).toMatch(/오늘/);
    expect(expiryError("2026-12-21", Date.parse("2026-12-21T23:59:59+09:00"))).not.toBeNull(); // 만료 시각 정각은 이미 지남
    expect(expiryError("2026-12-21", Date.parse("2026-12-21T23:59:58+09:00"))).toBeNull();
    expect(expiryError("2026-02-30", NOW)).not.toBeNull();
    expect(expiryError("abc", NOW)).not.toBeNull();
  });
  it("한국 날짜로 오늘을 센다(UTC 15시 이후는 다음 날)", () => {
    expect(todayKst(Date.parse("2026-12-20T15:30:00Z"))).toBe("2026-12-21");
    expect(todayKst(Date.parse("2026-12-20T14:30:00Z"))).toBe("2026-12-20");
  });
});

describe("제목", () => {
  it("공백만이면 거부, 앞뒤 공백은 빼고 100자까지 허용", () => {
    expect(titleError("   ")).not.toBeNull();
    expect(titleError(` ${"가".repeat(100)} `)).toBeNull();
    expect(titleError("가".repeat(101))).not.toBeNull();
  });
  it("기본 제목에 연도와 기간이 들어간다", () => {
    expect(defaultTitle(2026, "2026-03-01", "2026-12-31")).toBe("2026년도 결산 (2026-03-01 ~ 2026-12-31)");
  });
});

describe("권한·주소", () => {
  it("확인·승인·대행 플래그 중 하나라도 있으면 발행 역할", () => {
    expect(canPublishRole([role(1, "총무", { can_confirm: true })])).toBe(true);
    expect(canPublishRole([role(2, "학회장", { can_approve: true })])).toBe(true);
    expect(canPublishRole([role(3, "부학회장", { can_proxy_approve: true })])).toBe(true);
    expect(canPublishRole([role(4, "서기")])).toBe(false);
    expect(canPublishRole([])).toBe(false);
  });
  it("공유 주소", () => {
    expect(shareUrl("https://x.kr", "ab12")).toBe("https://x.kr/public/settlement/ab12");
  });
});

const row = (no: number, over: Partial<PublicLedgerRow>): PublicLedgerRow => ({
  no, date: "2026-05-01", kind: "expense", prior_year_correction: false, category: "식비", event: "", counterparty: "", summary: "", income: 0, expense: 1000, balance: 0, ...over,
});
describe("filterLedger", () => {
  const rows = [
    row(1, { category: "식비", counterparty: "편의점", summary: "회의 간식" }),
    row(2, { category: "인쇄", counterparty: "Copy Shop", summary: "포스터", event: "MT" }),
    row(3, { category: "식비", summary: "MT 식사", event: "MT" }),
  ];
  it("항목과 검색어(거래처·적요·행사, 대소문자 무시)를 함께 건다", () => {
    expect(filterLedger(rows, "", "").map((r) => r.no)).toEqual([1, 2, 3]);
    expect(filterLedger(rows, "식비", "").map((r) => r.no)).toEqual([1, 3]);
    expect(filterLedger(rows, "", "copy").map((r) => r.no)).toEqual([2]);
    expect(filterLedger(rows, "", "mt").map((r) => r.no)).toEqual([2, 3]);
    expect(filterLedger(rows, "식비", "mt").map((r) => r.no)).toEqual([3]);
    expect(filterLedger(rows, "", "  편의점 ").map((r) => r.no)).toEqual([1]);
    expect(filterLedger(rows, "", "없음")).toEqual([]);
  });
});
