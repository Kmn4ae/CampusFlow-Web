import type { OrgContextValue } from "../types/org";
import { permissionLabel } from "./DashboardPage";

export default function SettingsPage({ ctx }: { ctx: OrgContextValue }) {
  const { organization, roles } = ctx;
  if (!organization) return <p className="text-slate-500">선택된 학과가 없습니다.</p>;

  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 text-xl font-semibold text-slate-900">설정</h2>
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-slate-500">조직명</dt>
          <dd>{organization.name}</dd>
          <dt className="text-slate-500">슬러그</dt>
          <dd>{organization.slug}</dd>
          <dt className="text-slate-500">회계연도 시작월</dt>
          <dd>{organization.fiscal_start_month}월</dd>
        </dl>
      </section>
      <section>
        <h3 className="mb-2 font-medium text-slate-900">역할</h3>
        <table className="w-full text-left text-sm">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">역할</th>
              <th className="py-1">권한</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="py-1">{r.name}</td>
                <td className="py-1">{permissionLabel(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
