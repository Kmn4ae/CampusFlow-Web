import type { PublicLedgerRow, SnapshotMeta, SnapshotStatus } from "../types/publicSettlement";
import type { OrgRole } from "../types/org";

const KST = 9 * 3_600_000;
export const TITLE_MAX = 100;

/** Today in Korean time, YYYY-MM-DD. */
export const todayKst = (now: number = Date.now()): string => new Date(now + KST).toISOString().slice(0, 10);

/** Active, expired or withdrawn, the way the database decides it when a student opens the link. The browser clock only
 * labels the list; get_public_settlement is the authority. */
export function snapshotStatus(s: Pick<SnapshotMeta, "revoked_at" | "expires_at">, now: number = Date.now()): SnapshotStatus {
  if (s.revoked_at) return "revoked";
  if (s.expires_at && Date.parse(s.expires_at) <= now) return "expired";
  return "active";
}

/** The chosen expiry day lasts until 23:59:59 Korean time. Empty = no expiry. */
export const expiryIso = (day: string): string | null => (day ? `${day}T23:59:59+09:00` : null);

/** The expiry day must not be a day that has already gone by. */
export function expiryError(day: string, now: number = Date.now()): string | null {
  if (!day) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(expiryIso(day)!))) return "만료일을 날짜로 입력하세요.";
  return Date.parse(expiryIso(day)!) <= now ? "만료일은 오늘 또는 그 이후여야 합니다." : null;
}

/** The title is trimmed by the database too; 1~100 characters. */
export function titleError(title: string): string | null {
  const t = title.trim();
  if (t === "") return "제목을 입력하세요.";
  return t.length > TITLE_MAX ? `제목은 ${TITLE_MAX}자 이하로 적어 주세요.` : null;
}

export const defaultTitle = (year: number, from: string, to: string): string => `${year}년도 결산 (${from} ~ ${to})`;

/** The address students get. */
export const shareUrl = (origin: string, slug: string): string => `${origin}/public/settlement/${slug}`;

/** Same rule as the database: an officer of the year whose role confirms, approves or stands in for the 학회장. */
export const canPublishRole = (roles: OrgRole[]): boolean => roles.some((r) => r.can_confirm || r.can_approve || r.can_proxy_approve);

/** Rows of the public ledger for a category and a search text (counterparty, summary, event). The balance column is the
 * balance of the whole period, so a filtered list keeps the numbers the published sheet has. */
export function filterLedger(rows: PublicLedgerRow[], category: string, query: string): PublicLedgerRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter(
    (r) => (category === "" || r.category === category) && (q === "" || [r.counterparty, r.summary, r.event].some((v) => v.toLowerCase().includes(q))),
  );
}
