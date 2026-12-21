import type { PublicSettlement, PublishResult, SnapshotMeta } from "../../types/publicSettlement";
import { supabase } from "../supabase";
import { cached } from "./cache";
import { loadNames, write } from "./ledger";

const LOAD_FAILED = "공개 결산 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
// Everything but the two json bodies (summary_json, masked_ledger_json): a list must not carry the whole ledger of each row
const META = "id, org_id, fiscal_year_id, share_slug, title, period_starts_on, period_ends_on, published_by, published_at, expires_at, revoked_at, revoked_by";

export interface SnapshotList {
  snapshots: SnapshotMeta[]; // newest first
  names: Map<string, string>; // user_id → name (who published, who withdrew)
}

/** The published snapshots of a year, for the officers who can read the year (RLS). */
export function listSnapshots(yearId: number): Promise<SnapshotList> {
  return cached(`snapshots:${yearId}`, async () => {
    const r = await supabase.from("public_settlement_snapshots").select(META).eq("fiscal_year_id", yearId).order("published_at", { ascending: false });
    if (r.error) throw new Error(LOAD_FAILED);
    const snapshots = r.data as unknown as SnapshotMeta[];
    const names = await loadNames(snapshots.flatMap((s) => [s.published_by, s.revoked_by]));
    return { snapshots, names };
  });
}

/** An officer of the year with a confirming, approving or standing-in role; the year is open or closed. The copy is made
 * and masked by the database, at this moment. */
export function publishSnapshot(args: { yearId: number; from: string; to: string; title: string; expiresAt: string | null }): Promise<PublishResult> {
  return write<PublishResult>("publish_settlement_snapshot", {
    p_fiscal_year_id: args.yearId,
    p_starts_on: args.from,
    p_ends_on: args.to,
    p_title: args.title,
    p_expires_at: args.expiresAt,
  });
}

/** At once and for good. */
export async function revokeSnapshot(snapshotId: string): Promise<void> {
  await write<void>("revoke_settlement_snapshot", { p_snapshot_id: snapshotId });
}

/** Open to anyone, signed in or not. NULL = unknown, withdrawn or expired (the database does not say which). Never cached:
 * a withdrawn link has to stop working at the next open. A failure to ask is an error, not a NULL. */
export async function getPublicSettlement(slug: string): Promise<PublicSettlement | null> {
  const { data, error } = await supabase.rpc("get_public_settlement", { p_share_slug: slug });
  if (error) throw new Error("공개 결산을 불러오지 못했습니다.");
  return (data as PublicSettlement | null) ?? null;
}
