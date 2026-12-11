import { READ_ONLY_LABELS, type FiscalYearStatus, type OrgContextValue, type OrgRole } from "../types/org";

const STATUS_LABELS: Record<FiscalYearStatus, string> = { pending: "준비 중", open: "진행 중", closed: "마감" };

export function permissionLabel(r: OrgRole): string {
  const flags = [r.can_confirm && "확인", r.can_approve && "승인", r.can_proxy_approve && "대행"].filter(Boolean);
  return flags.length ? flags.join(" · ") : "권한 없음";
}

export default function DashboardPage({ ctx }: { ctx: OrgContextValue }) {
  const { organization, year, myRoles, readOnlyReason } = ctx;
  if (!organization || !year) return <p className="text-slate-500">선택된 학과 또는 회계연도가 없습니다.</p>;

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-xl font-semibold text-slate-900">{organization.name}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {year.year}년도{year.cabinet_name && ` · ${year.cabinet_name}`}
        </p>
        <p className="text-sm text-slate-600">
          {year.starts_on} ~ {year.ends_on}
        </p>
        <span className="mt-2 inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          {readOnlyReason ? READ_ONLY_LABELS[readOnlyReason] : STATUS_LABELS[year.status]}
        </span>
      </section>
      <section>
        <h3 className="mb-2 font-medium text-slate-900">내 역할</h3>
        {myRoles.length === 0 ? (
          <p className="text-sm text-slate-500">이 연도에 맡은 역할이 없습니다.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {myRoles.map((r) => (
              <li key={r.id}>
                <span className="font-medium text-slate-900">{r.name}</span>
                <span className="ml-2 text-slate-600">{permissionLabel(r)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
