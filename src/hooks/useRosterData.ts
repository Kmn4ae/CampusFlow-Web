import { useEffect, useMemo, useState } from "react";
import { notify } from "../components/Toast";
import type { Act } from "../components/FeeTabs";
import { ledgerErrorMessage, loadFeeData } from "../lib/db/ledger";
import { countedRefunds, studentFees, type StudentFee } from "../lib/fees";
import type { FeeData } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

/** The organization's roster, fee standards and payments (students page, fee settings page) and the one write path
 * `act` they share: it keeps write controls locked until the refreshed data has arrived, so no preview is ever
 * computed against a stale snapshot. Nothing is loaded without roster access. */
export function useRosterData(ctx: OrgContextValue) {
  const orgId = ctx.organization?.id;
  const roster = ctx.canReadRoster;
  const [data, setData] = useState<FeeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (orgId == null || !roster) return;
    let stale = false;
    setLoading(true);
    setError(null);
    loadFeeData(orgId).then(
      (d) => {
        if (stale) return;
        setData(d);
        setLoading(false);
      },
      () => {
        if (stale) return;
        setError("학생 명단을 불러오지 못했습니다.");
        setLoading(false);
      },
    );
    return () => {
      stale = true;
    };
  }, [orgId, roster, tick]);

  // Another organization: drop the previous roster so its buttons cannot act on the new one.
  useEffect(() => {
    setData(null);
    setActionError(null);
  }, [orgId]);

  const fees = useMemo(
    () =>
      data
        ? studentFees(data.students, data.fees, data.payments, new Set(data.entries.map((e) => e.id)), countedRefunds(data.refunds, data.refundEntries))
        : new Map<number, StudentFee>(),
    [data],
  );

  const act: Act = async (fn, reload = true) => {
    setBusy(true);
    setActionError(null);
    let ok = true;
    try {
      notify(await fn());
      if (reload) {
        setLoading(true);
        setTick((t) => t + 1);
      }
    } catch (e) {
      setActionError(ledgerErrorMessage(e as Error));
      ok = false;
    }
    setBusy(false);
    return ok;
  };

  return { data, fees, error, loading, busy, actionError, act, reload: () => setTick((t) => t + 1) };
}
