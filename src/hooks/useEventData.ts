import { useEffect, useState } from "react";
import { listEvents } from "../lib/db/ledger";
import { loadEventData, type EventData } from "../lib/db/events";
import type { LedgerEvent } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

export interface EventsLoaded extends EventData {
  events: LedgerEvent[];
}

/** The year's events with their fees; participants and payment links only for roster readers. `reload` re-reads all. */
export function useEventData(ctx: OrgContextValue) {
  const orgId = ctx.organization?.id;
  const yearId = ctx.year?.id;
  const roster = ctx.canReadRoster;
  const [data, setData] = useState<EventsLoaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (orgId == null || yearId == null) return;
    let stale = false;
    setLoading(true);
    setError(null);
    Promise.all([listEvents(yearId), loadEventData(orgId, yearId, roster)]).then(
      ([events, d]) => {
        if (stale) return;
        setData({ events, ...d });
        setLoading(false);
      },
      () => {
        if (stale) return;
        setError("행사 참가비 정보를 불러오지 못했습니다.");
        setLoading(false);
      },
    );
    return () => {
      stale = true;
    };
  }, [orgId, yearId, roster, tick]);

  // Another organization, year or roster access: drop what was read so its buttons cannot act on the new one
  // and a failed reload cannot leave the roster of the previous access on screen.
  useEffect(() => setData(null), [orgId, yearId, roster]);

  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}
