import { useEffect, useMemo, useState } from "react";
import FeeSummaryView from "../components/FeeSummaryView";
import { FeesTab, LegacyTab } from "../components/FeeTabs";
import Alert from "../components/ui/Alert";
import Button from "../components/ui/Button";
import PageHeader from "../components/ui/PageHeader";
import Tabs from "../components/ui/Tabs";
import PolicyTab from "../components/PolicyTab";
import RefundCalcTab from "../components/RefundCalcTab";
import { useRosterData } from "../hooks/useRosterData";
import { listFeePolicies } from "../lib/db/refunds";
import { feeSummary } from "../lib/fees";
import { useSlideIn } from "../lib/motion";
import { currentPolicy } from "../lib/refund";
import type { FeePolicy } from "../types/ledger";
import type { OrgContextValue } from "../types/org";

const TABS = [
  { id: "fees", label: "회비 기준" },
  { id: "legacy", label: "과거 납부" },
  { id: "policy", label: "환불 세칙" },
  { id: "refund", label: "환불 계산기" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** 회비 설정 (/ledger/fees): the money side of the roster: the amounts at a glance, the fee standard per entry year
 * and the payments made before the app. Changes are requests that go through 승인 요청. */
export default function FeesPage({ ctx }: { ctx: OrgContextValue }) {
  const yearId = ctx.year?.id;
  const [tab, setTab] = useState<Tab>("fees");
  const panel = useSlideIn<HTMLDivElement>(TABS.findIndex((t) => t.id === tab));
  const { data, fees, error, loading, busy, actionError, act, reload } = useRosterData(ctx);
  const orgId = ctx.organization?.id;
  const roster = ctx.canReadRoster;
  const [policies, setPolicies] = useState<FeePolicy[] | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);
  // Another organization (or no roster access): the previous one's rules must not be visible, not even for a moment
  useEffect(() => {
    setPolicies(null);
    setPolicyError(null);
  }, [orgId, roster]);
  // A policy request is approved elsewhere: the list is read again whenever a load of the roster data has finished, which
  // also follows every write here. Waiting for `data` keeps mounting at one read (`loading` is false before the first load starts).
  useEffect(() => {
    if (orgId == null || !roster || loading || !data) return;
    let stale = false;
    setPolicyError(null);
    listFeePolicies(orgId).then(
      (p) => !stale && setPolicies(p),
      () => {
        if (stale) return;
        setPolicies(null); // never calculate from rules that may have been replaced meanwhile
        setPolicyError("환불 세칙을 불러오지 못했습니다.");
      },
    );
    return () => {
      stale = true;
    };
  }, [orgId, roster, loading, data]); // `data` too: a cached roster can arrive before `loading` is ever rendered as true
  const current = useMemo(() => (policies && ctx.year ? currentPolicy(policies, ctx.years, ctx.year) : null), [policies, ctx.years, ctx.year]);

  const tabKey = `${orgId}:${yearId}:${current?.id ?? 0}`;

  if (!ctx.organization) return <p className="text-sm text-ink-muted">선택된 학과가 없습니다.</p>;
  if (!ctx.canReadRoster) return <p className="text-sm text-ink-muted">회비 설정은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>;

  const writable = !ctx.readOnlyReason && yearId != null;

  return (
    <div className="space-y-6 break-words break-keep">
      <PageHeader title="회비 설정" back={{ to: "/ledger", label: "장부" }} />
      {data && <FeeSummaryView summary={feeSummary(data.students, fees, data.entries, data.payments)} />}
      <Tabs label="회비 설정" tabs={TABS} value={tab} onChange={setTab} idPrefix="fees-tab-" panelId="fees-panel" />
      {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
      <div ref={panel} role="tabpanel" id="fees-panel" aria-labelledby={`fees-tab-${tab}`} className="space-y-3">
        {error && (
          <Alert
            tone="danger"
            role="alert"
            action={<Button size="sm" disabled={loading} onClick={reload}>명단 다시 불러오기</Button>}
          >
            {error}
          </Alert>
        )}
        {!error && !data && <p className="text-sm text-ink-muted">불러오는 중…</p>}
        {data && !policies && !policyError && (tab === "policy" || tab === "refund") && <p className="text-sm text-ink-muted">불러오는 중…</p>}
        {policyError && <Alert tone="danger" role="alert">{policyError}</Alert>}
        {data && tab === "fees" && (
          <FeesTab students={data.students} fees={data.fees} writable={writable} busy={busy || loading || error != null} act={act} yearId={yearId} />
        )}
        {data && policies && tab === "policy" && (
          <PolicyTab key={tabKey} policies={policies} years={ctx.years} current={current} writable={writable} busy={busy || loading || error != null} act={act} yearId={yearId} />
        )}
        {data && policies && tab === "refund" && <RefundCalcTab key={tabKey} students={data.students} fees={fees} policy={current} writable={writable} />}
        {data && tab === "legacy" &&
          (writable ? (
            <LegacyTab students={data.students} fees={data.fees} busy={busy || loading || error != null} act={act} yearId={yearId!} />
          ) : (
            <p className="text-sm text-ink-muted">과거 납부는 진행 중인 연도의 임원만 요청할 수 있습니다.</p>
          ))}
      </div>
    </div>
  );
}
