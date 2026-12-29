import { useCallback, useEffect, useState } from "react";
import { Building2, Lock } from "lucide-react";
import { Link } from "react-router";
import Alert from "../components/ui/Alert";
import BrandMark from "../components/ui/BrandMark";
import Button, { buttonClass } from "../components/ui/Button";
import Card, { CARD } from "../components/ui/Card";
import ConfirmDialog, { confirmDialog } from "../components/ui/ConfirmDialog";
import EmptyState from "../components/ui/EmptyState";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import { createOrganization, listOperatorOrganizations } from "../lib/db/org";
import { todayKst } from "../lib/publicSettlement";
import { UnansweredError } from "../lib/unanswered";
import type { NewOrganization, OperatorOrganization } from "../types/org";

const GROUP = "min-w-0 space-y-3 border-t border-surface-muted";
const LEGEND = "pr-2 font-semibold text-ink";
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** `storedName`: what the person goes by, not always what was typed. */
type Added = NewOrganization & { storedName: string };

const thisYear = () => Number(todayKst().slice(0, 4));
const blank = (): NewOrganization => ({
  name: "", slug: "", year: thisYear(), startMonth: 1,
  approverTitle: "학회장", deputyTitle: "부학회장", confirmerTitle: "총무", email: "", fullName: "",
});
const day = (y: number, month: number, d: number) => new Date(Date.UTC(y, month - 1, d)).toISOString().slice(0, 10);
/** The first year's days, as create_organization stores them. */
const period = (o: NewOrganization) => `${day(o.year, o.startMonth, 1)} ~ ${day(o.year + 1, o.startMonth, 0)}`;

/** An operator adds organizations here and sees which exist; nothing in them. Outside the Layout: an operator may belong to none.
 * Who is an operator is decided by the database, which answers null to everyone else. */
export default function OrganizationsPage({ email }: { email: string }) {
  const [rows, setRows] = useState<OperatorOrganization[] | null>(); // undefined = not read yet, null = not an operator
  const [readError, setReadError] = useState<string | null>(null);
  const [added, setAdded] = useState<Added | null>(null);

  // A later failure keeps what was read, and with it the form: what was typed must outlive a broken connection
  const read = useCallback(() => {
    setReadError(null);
    listOperatorOrganizations().then(setRows, (e) => setReadError(e instanceof Error ? e.message : "조직 목록을 불러오지 못했습니다."));
  }, []);
  useEffect(read, [read]);

  const failed = readError && (
    <Alert tone="danger" role="alert" action={<Button size="sm" onClick={read}>다시 시도</Button>}>{readError}</Alert>
  );

  return (
    <main className="min-h-screen bg-surface text-sm text-ink">
      {/* The app's top bar, without the app */}
      <div className="border-b border-line bg-card">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2">
            <BrandMark className="h-7 w-7 text-sm" />
            <h1 className="text-base font-semibold tracking-tight">조직 관리</h1>
          </div>
          <Link to="/" className={buttonClass()}>처음 화면으로</Link>
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl space-y-6 break-words break-keep px-4 py-6">
        {rows === undefined ? (
          failed || <p className="text-ink-muted">불러오는 중…</p>
        ) : rows === null ? (
          <Card>
            <EmptyState icon={Lock} title="운영자만 볼 수 있는 화면입니다" description={`로그인 계정: ${email}`} />
          </Card>
        ) : (
          <>
            <AddForm onAdded={setAdded} onSettled={read} />
            <section aria-labelledby="organizations" className="space-y-3">
              <h2 id="organizations" className="text-base font-semibold">등록된 조직</h2>
              {added && (
                <Alert tone="success" role="status" reveal>
                  <p className="font-medium">조직을 추가했습니다: {added.name}</p>
                  <p>
                    {added.approverTitle} 자리에 {added.storedName}님을 등록했습니다.
                    {added.storedName !== added.fullName && " 이미 등록된 이름이 있어 그 이름을 그대로 씁니다."}
                  </p>
                  <p>{added.deputyTitle}·{added.confirmerTitle} 자리는 이 사람이 로그인해 ‘설정 › 임원·역할’에서 초대합니다.</p>
                </Alert>
              )}
              {failed}
              {rows.length === 0 ? (
                <Card>
                  <EmptyState icon={Building2} title="아직 조직이 없습니다" />
                </Card>
              ) : (
                <ul className={`divide-y divide-surface-muted ${CARD}`}>
                  {rows.map((o) => (
                    <li key={o.id} className="px-4 py-2.5 sm:flex sm:items-baseline sm:justify-between sm:gap-6 sm:px-5">
                      <p>
                        <span className="font-medium">{o.name}</span> <span className="text-ink-muted">{o.slug}</span>
                      </p>
                      <p className="tabular-nums text-ink-muted">
                        {o.year === null ? "회계연도 없음" : `${o.year}년도`} · {o.approver_title ?? "승인 자리"} {o.approver_name ?? "공석"}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
      <ConfirmDialog scope="organizations" />
    </main>
  );
}

/** What a field may hold is said by the browser before the question, and by the database after it (taken identifier, unknown e-mail). */
function AddForm({ onAdded, onSettled }: { onAdded(o: Added | null): void; onSettled(): void }) {
  const [v, setV] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof NewOrganization>(key: K, value: NewOrganization[K]) => setV((old) => ({ ...old, [key]: value }));
  const text = (key: Exclude<keyof NewOrganization, "year" | "startMonth">) => ({
    value: v[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
    autoComplete: "off", // somebody else's name and address, not the operator's
    disabled: busy,
  });

  async function submit() {
    const o: NewOrganization = {
      ...v, name: v.name.trim(), approverTitle: v.approverTitle.trim(), deputyTitle: v.deputyTitle.trim(),
      confirmerTitle: v.confirmerTitle.trim(), fullName: v.fullName.trim(),
    };
    const ok = await confirmDialog({
      title: "이 조직을 추가할까요?",
      message:
        `${o.name} (${o.slug})\n${o.year}년도 · ${period(o)}\n${o.approverTitle} ${o.fullName} (${o.email})\n${o.deputyTitle}·${o.confirmerTitle} 자리는 비어 있음\n\n` +
        "영문 식별자, 회계연도 시작 월, 역할 이름은 앱에서 바꿀 수 없고, 추가한 조직은 지울 수 없습니다.",
      confirmLabel: "조직 추가",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    onAdded(null); // what the last one left on the screen is not about this one
    try {
      onAdded({ ...o, storedName: await createOrganization(o) });
      setV(blank());
    } catch (e) {
      setError(
        e instanceof UnansweredError
          ? "서버의 응답을 받지 못했습니다. 이미 추가됐을 수 있으니 다시 누르기 전에 아래 목록에서 확인해 주세요."
          : e instanceof Error ? e.message : "요청을 처리하지 못했습니다.",
      );
    } finally {
      setBusy(false);
      onSettled();
    }
  }

  return (
    <Card as="section" aria-labelledby="add" className="space-y-4">
      <div className="space-y-1">
        <h2 id="add" className="text-base font-semibold">조직 추가</h2>
        <p className="text-ink-muted">장부, 통장, 학생 명단은 조직마다 따로입니다. 운영자도 그 조직의 임원이 아니면 내용을 볼 수 없습니다.</p>
      </div>
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="조직 이름" required>
            <Input {...text("name")} maxLength={50} />
          </FormField>
          <FormField label="영문 식별자" required help="영문 소문자, 숫자, 붙임표(-)로 적습니다. 예: mirae-council">
            <Input
              {...text("slug")} maxLength={50} autoCapitalize="none" spellCheck={false}
              pattern="[a-z0-9]+(-[a-z0-9]+)*" title="영문 소문자와 숫자로 적고, 붙임표(-)는 사이에만 넣어 주세요."
            />
          </FormField>
        </div>
        <fieldset className={GROUP}>
          <legend className={LEGEND}>첫 회계연도</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="연도" required>
              <Select value={v.year} disabled={busy} onChange={(e) => set("year", Number(e.target.value))}>
                {[-1, 0, 1].map((n) => thisYear() + n).map((y) => (
                  <option key={y} value={y}>{y}년도</option>
                ))}
              </Select>
            </FormField>
            <FormField label="시작 월" required>
              <Select value={v.startMonth} disabled={busy} onChange={(e) => set("startMonth", Number(e.target.value))}>
                {MONTHS.map((m) => (
                  <option key={m} value={m}>{m}월</option>
                ))}
              </Select>
            </FormField>
          </div>
          <p className="text-ink-muted">
            <span className="whitespace-nowrap tabular-nums">{period(v)}</span> 사이의 거래만 적을 수 있습니다.
          </p>
        </fieldset>
        <fieldset className={GROUP}>
          <legend className={LEGEND}>역할 이름</legend>
          <p className="text-ink-muted">조직에서 부르는 이름으로 바꿔 주세요. 이름이 달라도 자리마다 하는 일은 같습니다.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="승인 자리" required help="거래를 최종 승인하고 임원을 초대합니다.">
              <Input {...text("approverTitle")} maxLength={20} />
            </FormField>
            <FormField label="대행 자리" required help="확인·승인 자리가 비면 대신 처리합니다.">
              <Input {...text("deputyTitle")} maxLength={20} />
            </FormField>
            <FormField label="확인 자리" required help="거래를 먼저 확인하고 연도 마감을 요청합니다.">
              <Input {...text("confirmerTitle")} maxLength={20} />
            </FormField>
          </div>
        </fieldset>
        <fieldset className={GROUP}>
          <legend className={LEGEND}>승인 자리에 등록할 사람</legend>
          <p className="text-ink-muted">이 사이트에 한 번 로그인한 사람만 등록할 수 있습니다. 나머지 두 자리는 이 사람이 앱에서 초대합니다.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="이메일" required>
              <Input {...text("email")} type="email" />
            </FormField>
            <FormField label="실명" required help="이미 등록된 사람이면 그 이름을 그대로 씁니다.">
              <Input {...text("fullName")} maxLength={30} />
            </FormField>
          </div>
        </fieldset>
        {error && <Alert tone="danger" role="alert" reveal>{error}</Alert>}
        <Button type="submit" variant="primary" loading={busy}>조직 추가</Button>
      </form>
    </Card>
  );
}
