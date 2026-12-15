import { useState } from "react";
import { Link } from "react-router";
import FeeSummaryView from "../components/FeeSummaryView";
import { FeesTab, LegacyTab, btn } from "../components/FeeTabs";
import { useRosterData } from "../hooks/useRosterData";
import { feeSummary } from "../lib/fees";
import type { OrgContextValue } from "../types/org";

const TABS = [
  ["fees", "회비 기준"],
  ["legacy", "과거 납부"],
] as const;
type Tab = (typeof TABS)[number][0];

/** 회비 설정 (/ledger/fees): the money side of the roster: the amounts at a glance, the fee standard per entry year
 * and the payments made before the app. Changes are requests that go through 승인 요청. */
export default function FeesPage({ ctx }: { ctx: OrgContextValue }) {
  const yearId = ctx.year?.id;
  const [tab, setTab] = useState<Tab>("fees");
  const { data, fees, error, loading, busy, actionError, act, reload } = useRosterData(ctx);

  if (!ctx.organization) return <p className="text-slate-500">선택된 학과가 없습니다.</p>;
  if (!ctx.canReadRoster) return <p className="text-slate-500">회비 설정은 진행 중이거나 인계 대기 중인 연도의 임원만 볼 수 있습니다.</p>;

  const writable = !ctx.readOnlyReason && yearId != null;

  return (
    <div className="space-y-4">
      <Link to="/ledger" className="inline-block text-sm text-slate-600 underline">← 장부</Link>
      <h2 className="text-xl font-semibold text-slate-900">회비 설정</h2>
      {data && <FeeSummaryView summary={feeSummary(data.students, fees, data.entries, data.payments)} />}
      {/* Tab pattern: one tab in the Tab order; ←/→ (wrapping), Home and End move and select */}
      <div
        role="tablist"
        aria-label="회비 설정"
        className="flex gap-1 overflow-x-auto border-b border-slate-200"
        onKeyDown={(e) => {
          const i = TABS.findIndex(([id]) => id === tab);
          const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
          if (next == null) return;
          e.preventDefault();
          const id = TABS[(next + TABS.length) % TABS.length][0];
          setTab(id);
          document.getElementById(`fees-tab-${id}`)?.focus();
        }}
      >
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`fees-tab-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            aria-controls="fees-panel"
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              tab === id ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {actionError && <p role="alert" className="text-sm text-red-600">{actionError}</p>}
      <div role="tabpanel" id="fees-panel" aria-labelledby={`fees-tab-${tab}`} className="space-y-3">
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-600">
            <span>{error}</span>
            <button type="button" className={btn} disabled={loading} onClick={reload}>
              명단 다시 불러오기
            </button>
          </div>
        )}
        {!error && !data && <p className="text-slate-500">불러오는 중…</p>}
        {data && tab === "fees" && (
          <FeesTab students={data.students} fees={data.fees} writable={writable} busy={busy || loading || error != null} act={act} yearId={yearId} />
        )}
        {data && tab === "legacy" &&
          (writable ? (
            <LegacyTab students={data.students} fees={data.fees} busy={busy || loading || error != null} act={act} yearId={yearId!} />
          ) : (
            <p className="text-sm text-slate-500">과거 납부는 진행 중인 연도의 임원만 요청할 수 있습니다.</p>
          ))}
      </div>
    </div>
  );
}
