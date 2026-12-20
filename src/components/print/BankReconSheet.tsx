import { formatWon } from "../../lib/ledgerFormat";
import type { BankRecon, ReconRow, ReconStatus, SettlementPeriod } from "../../types/settlement";

interface Props {
  recon: BankRecon;
  header: { orgName: string; year: number; period: SettlementPeriod };
  withNames: boolean;
}

const TH = "border border-slate-400 bg-slate-100 px-2 py-1 text-left font-semibold print:bg-slate-100";
const TD = "border border-slate-400 px-2 py-1";
const NUM = "text-right tabular-nums";

const won = (n: number | null) => (n === null ? "-" : formatWon(n));

function differenceText(d: number | null): string {
  if (d === null) return "-";
  if (d === 0) return "일치";
  return `${d > 0 ? "+" : ""}${formatWon(d)}`;
}

function UnmatchedList({ title, status, rows, withNames }: { title: string; status: ReconStatus; rows: ReconRow[]; withNames: boolean }) {
  const list = rows.filter((r) => r.status === status);
  const out = status === "need_evidence";
  return (
    <section aria-label={title} className="mt-5">
      <h3 className="mb-1 text-sm font-semibold">
        {title} ({list.length}건)
      </h3>
      {list.length === 0 ? (
        <p className="text-sm">없음</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead className="print:table-header-group">
            <tr>
              <th className={TH}>일시</th>
              <th className={TH}>적요</th>
              {withNames && <th className={TH}>보낸분/받는분</th>}
              <th className={`${TH} text-right`}>금액</th>
              <th className={`${TH} text-right`}>잔액</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} className="break-inside-avoid">
                <td className={TD}>{r.occurred_at}</td>
                <td className={TD}>{r.type_label}</td>
                {withNames && <td className={TD}>{r.counterparty}</td>}
                <td className={`${TD} ${NUM}`}>{formatWon(out ? r.out_amount : r.in_amount)}</td>
                <td className={`${TD} ${NUM}`}>{formatWon(r.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function BankReconSheet({ recon, header, withNames }: Props) {
  const { orgName, year, period } = header;
  return (
    <article className="settlement-sheet mx-auto w-full max-w-[210mm] bg-white p-8 text-sm text-slate-900 shadow-md rounded-md print:max-w-none print:rounded-none print:p-0 print:shadow-none">
      <h2 className="text-center text-lg font-bold">
        {`${orgName} ${year}년도 은행 대조 요약`}
      </h2>
      <p className="mt-1 text-center">
        {period.from} ~ {period.to}
      </p>

      {recon.rows.length === 0 ? (
        <p className="mt-6">이 기간에 통장 거래가 없습니다.</p>
      ) : (
        <>
          <table className="mt-5 w-full border-collapse" aria-label="잔액">
            <tbody>
              {(
                [
                  ["통장 기초 잔액", won(recon.bankOpening)],
                  ["통장 기말 잔액", won(recon.bankClosing)],
                  ["장부 기말 잔액", won(recon.ledgerClosing)],
                  ["차이", differenceText(recon.difference)],
                ] as const
              ).map(([label, value]) => (
                <tr key={label} className="break-inside-avoid">
                  <th scope="row" className={`${TH} w-1/3`}>
                    {label}
                  </th>
                  <td className={`${TD} ${NUM}`}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {recon.difference !== null && recon.difference !== 0 && (
            <p className="mt-1 text-xs">차이는 아직 장부와 연결하지 않은 통장 거래 때문일 수 있습니다.</p>
          )}

          <table className="mt-5 w-full border-collapse" aria-label="건수">
            <tbody>
              {(
                [
                  ["장부와 연결됨", recon.linked],
                  ["증빙 필요 (연결 없는 출금)", recon.needEvidence],
                  ["연결 안 된 입금", recon.unlinkedIn],
                ] as const
              ).map(([label, n]) => (
                <tr key={label} className="break-inside-avoid">
                  <th scope="row" className={`${TH} w-1/3`}>
                    {label}
                  </th>
                  <td className={`${TD} ${NUM}`}>{n}건</td>
                </tr>
              ))}
            </tbody>
          </table>

          <UnmatchedList title="증빙 필요 출금" status="need_evidence" rows={recon.rows} withNames={withNames} />
          <UnmatchedList title="연결 안 된 입금" status="unlinked_in" rows={recon.rows} withNames={withNames} />
        </>
      )}

      <p className="mt-6 text-xs text-slate-600">출력 시점의 연결 상태입니다.</p>
    </article>
  );
}
