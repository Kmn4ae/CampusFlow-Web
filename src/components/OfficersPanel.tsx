import { useEffect, useState } from "react";
import { kstDate } from "../lib/bank";
import { loadWarningCounts } from "../lib/db/ledger";
import { listYearOfficers } from "../lib/db/org";
import type { OrgContextValue, Officer } from "../types/org";
import OfficerInvites from "./OfficerInvites";

export default function OfficersPanel({ ctx }: { ctx: OrgContextValue }) {
  const { year, roles } = ctx;
  const yearId = year?.id;
  const [officers, setOfficers] = useState<Officer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Map<number, number> | null>(null);
  const [warnError, setWarnError] = useState(false);

  useEffect(() => {
    if (yearId == null) return;
    let stale = false;
    setOfficers(null);
    setError(null);
    setWarnings(null);
    setWarnError(false);
    listYearOfficers(yearId, roles).then(
      (rows) => {
        if (stale) return;
        setOfficers(rows);
        loadWarningCounts(rows.filter((o) => o.membership.status === "active").map((o) => o.membership.id)).then(
          (counts) => !stale && setWarnings(counts),
          () => !stale && setWarnError(true),
        );
      },
      () => !stale && setError("임원 목록을 불러오지 못했습니다."),
    );
    return () => {
      stale = true;
    };
  }, [yearId, roles]);

  if (!year) return <p className="text-slate-500">선택된 회계연도가 없습니다.</p>;
  if (error) return <p role="alert" className="text-red-600">{error}</p>;
  if (!officers) return <p className="text-slate-500">불러오는 중…</p>;

  const active = officers.filter((o) => o.membership.status === "active");
  const revoked = officers.filter((o) => o.membership.status === "revoked");
  const name = (o: Officer) => o.fullName ?? "이름 미등록";

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 font-medium text-slate-900">임원</h3>
        {warnError && <p role="alert" className="mb-2 text-sm text-red-600">지연 경고를 불러오지 못했습니다.</p>}
        <table className="w-full text-left text-sm">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">역할</th>
              <th className="py-1">이름</th>
              <th className="py-1">임명 경로</th>
              <th className="py-1">지연 경고</th>
            </tr>
          </thead>
          <tbody>
            {active.map((o) => (
              <tr key={o.membership.id} className="border-t border-slate-100">
                <td className="py-1">{o.role.name}</td>
                <td className="py-1">{name(o)}</td>
                <td className="py-1">{o.membership.appointed_via === "operator" ? "운영자" : "초대 수락"}</td>
                <td className="py-1">{warnings ? (warnings.get(o.membership.id) ?? 0) : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <OfficerInvites key={year.id} ctx={ctx} officers={officers} />
      <section>
        <h3 className="mb-2 font-medium text-slate-900">회수 이력</h3>
        <table className="w-full text-left text-sm" aria-label="회수 이력">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">역할</th>
              <th className="py-1">이름</th>
              <th className="py-1">회수일</th>
              <th className="py-1">사유</th>
            </tr>
          </thead>
          <tbody>
            {revoked.map((o) => (
              <tr key={o.membership.id} className="border-t border-slate-100">
                <td className="py-1">{o.role.name}</td>
                <td className="py-1">{name(o)}</td>
                <td className="py-1">{o.membership.revoked_at && kstDate(o.membership.revoked_at)}</td>
                <td className="py-1">{o.membership.revoked_reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
