import { useState } from "react";
import { Problems, REQUESTED, btn, input, primary, type Act } from "./FeeTabs";
import { kstDate } from "../lib/bank";
import { requestChange } from "../lib/db/ledger";
import { formatWon } from "../lib/ledgerFormat";
import { DEFAULT_POLICY, checkPolicy, parseCount, parseRatesPercent, ratesText, ratesToPercent } from "../lib/refund";
import type { FeePolicy, FeePolicyBody } from "../types/ledger";
import type { FiscalYear } from "../types/org";

interface ItemDraft {
  name: string;
  cost: string;
}
interface Draft {
  regular: string;
  transfer: string;
  early: string;
  unit: string;
  items: ItemDraft[];
}

const toDraft = (p: FeePolicyBody): Draft => ({
  regular: ratesToPercent(p.regular.rates),
  transfer: ratesToPercent(p.transfer.rates),
  early: String(p.early_days),
  unit: String(p.rounding_unit),
  items: p.personal_items.map((i) => ({ name: i.name, cost: String(i.unit_cost) })),
});

/** The draft as a policy, or what is wrong with it (the DB checks the same things again). */
function fromDraft(d: Draft): { policy: FeePolicyBody | null; error: string | null } {
  const regular = parseRatesPercent(d.regular);
  if (regular.error) return { policy: null, error: `일반 요율표: ${regular.error}` };
  const transfer = parseRatesPercent(d.transfer);
  if (transfer.error) return { policy: null, error: `편입 요율표: ${transfer.error}` };
  const early = parseCount(d.early, 0, 365);
  if (early == null) return { policy: null, error: "신청 기한 일수는 0~365 사이 정수여야 합니다." };
  const unit = /^\d{1,7}$/.test(d.unit.trim()) ? Number(d.unit) : NaN;
  const items = d.items.map((i) => ({ name: i.name.trim(), unit_cost: /^\d{1,8}$/.test(i.cost.trim()) ? Number(i.cost) : NaN }));
  const policy: FeePolicyBody = {
    regular: { rates: regular.rates },
    transfer: { rates: transfer.rates },
    early_days: early,
    rounding_unit: unit,
    personal_items: items,
  };
  return { policy, error: checkPolicy(policy) };
}

const pct = ratesText;

/** 환불 세칙: the rules in force, the versions so far, and a request for the next version. */
export default function PolicyTab(props: {
  policies: FeePolicy[];
  years: FiscalYear[];
  current: FeePolicy | null;
  writable: boolean;
  busy: boolean;
  act: Act;
  yearId: number | undefined;
}) {
  const { policies, years, current, writable, busy, act, yearId } = props;
  const [draft, setDraft] = useState<Draft>(() => toDraft(current?.policy ?? DEFAULT_POLICY));
  const yearNo = new Map(years.map((y) => [y.id, y.year]));
  const { policy, error } = fromDraft(draft);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const history = [...policies].sort((a, b) => (yearNo.get(b.fiscal_year_id) ?? 0) - (yearNo.get(a.fiscal_year_id) ?? 0) || b.version - a.version);

  return (
    <div className="max-w-3xl space-y-4 text-sm">
      <section aria-label="현재 적용 세칙" className="space-y-1">
        <h3 className="font-medium text-slate-900">현재 적용 세칙</h3>
        {current ? (
          <>
            <p className="text-slate-600">
              {yearNo.get(current.fiscal_year_id) ?? "?"}년도 세칙 v{current.version} (환불하는 연도 이하 중 가장 최근 연도의 최신 버전)
            </p>
            <ul className="list-inside list-disc">
              <li>일반 입학: {pct(current.policy.regular.rates)} (등록한 학기 수 0, 1, 2 … 순서)</li>
              <li>편입: {pct(current.policy.transfer.rates)}</li>
              <li>신청 기한 {current.policy.early_days}일 이내 · {formatWon(current.policy.rounding_unit)} 단위 내림</li>
              <li>
                개인 물품:{" "}
                {current.policy.personal_items.length === 0
                  ? "없음"
                  : current.policy.personal_items.map((i) => `${i.name} ${formatWon(i.unit_cost)}`).join(", ")}
              </li>
            </ul>
          </>
        ) : (
          <p role="status" className="text-amber-700">
            적용 중인 환불 세칙이 없습니다. 아래에서 세칙을 요청하고 승인받기 전까지는 오입금 환불이나 금액 직접 입력만 가능합니다.
          </p>
        )}
      </section>

      {writable ? (
        <form
          aria-label="환불 세칙 변경 요청"
          className="space-y-2 rounded border border-slate-200 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!policy || error) return;
            void act(async () => {
              await requestChange(yearId!, "fee_policy", { policy });
              return REQUESTED;
            });
          }}
        >
          <h3 className="font-medium text-slate-900">새 세칙 요청</h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => setDraft(toDraft(DEFAULT_POLICY))}>기본 세칙 불러오기</button>
            {current && (
              <button type="button" className={btn} onClick={() => setDraft(toDraft(current.policy))}>현재 세칙 불러오기</button>
            )}
          </div>
          <label className="block">
            일반 입학 환불율(%, 등록한 학기 수 0, 1, 2 … 순서, 쉼표로 구분)
            <input aria-label="일반 요율표" className={`${input} w-full`} value={draft.regular} onChange={(e) => set({ regular: e.target.value })} />
          </label>
          <label className="block">
            편입 환불율(%)
            <input aria-label="편입 요율표" className={`${input} w-full`} value={draft.transfer} onChange={(e) => set({ transfer: e.target.value })} />
          </label>
          <div className="flex flex-wrap gap-3">
            <label>
              신청 기한(일)
              <input aria-label="신청 기한" inputMode="numeric" className={`${input} ml-1 w-20`} value={draft.early} onChange={(e) => set({ early: e.target.value.trim() })} />
            </label>
            <label>
              내림 단위(원)
              <input aria-label="내림 단위" inputMode="numeric" className={`${input} ml-1 w-28`} value={draft.unit} onChange={(e) => set({ unit: e.target.value.trim() })} />
            </label>
          </div>
          <fieldset className="space-y-1">
            <legend>개인 물품(받으면 환불에서 빼는 물품)</legend>
            {draft.items.map((it, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input
                  aria-label={`물품 ${i + 1} 이름`}
                  className={`${input} w-40`}
                  value={it.name}
                  onChange={(e) => set({ items: draft.items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                />
                <input
                  aria-label={`물품 ${i + 1} 단가`}
                  inputMode="numeric"
                  className={`${input} w-28`}
                  value={it.cost}
                  onChange={(e) => set({ items: draft.items.map((x, j) => (j === i ? { ...x, cost: e.target.value.trim() } : x)) })}
                />
                <button type="button" className="text-xs text-slate-600 underline" onClick={() => set({ items: draft.items.filter((_, j) => j !== i) })}>
                  빼기
                </button>
              </div>
            ))}
            <button type="button" className={btn} disabled={draft.items.length >= 20} onClick={() => set({ items: [...draft.items, { name: "", cost: "" }] })}>
              + 물품 추가
            </button>
          </fieldset>
          {error && <Problems errors={[error]} />}
          <button type="submit" className={primary} disabled={busy || !policy || error != null}>변경 요청</button>
        </form>
      ) : (
        <p className="text-slate-500">환불 세칙은 진행 중인 연도의 임원만 요청할 수 있습니다.</p>
      )}

      <section aria-label="세칙 버전 이력" className="space-y-1">
        <h3 className="font-medium text-slate-900">버전 이력</h3>
        {history.length === 0 ? (
          <p className="text-slate-500">아직 승인된 세칙이 없습니다.</p>
        ) : (
          <ul className="space-y-1">
            {history.map((p) => (
              <li key={p.id} className={p.id === current?.id ? "font-medium" : "text-slate-600"}>
                {yearNo.get(p.fiscal_year_id) ?? "?"}년도 v{p.version} · {kstDate(p.created_at)} · 일반 {pct(p.policy.regular.rates)} · 편입 {pct(p.policy.transfer.rates)} · {p.policy.early_days}일 ·{" "}
                {formatWon(p.policy.rounding_unit)}
                {p.id === current?.id && " (적용 중)"}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
