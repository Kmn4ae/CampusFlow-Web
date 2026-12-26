import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import Alert from "../components/ui/Alert";
import Badge from "../components/ui/Badge";
import BrandMark from "../components/ui/BrandMark";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import FormField from "../components/ui/FormField";
import Input from "../components/ui/Input";
import { writeSelection } from "../hooks/useOrgContext";
import { kstText } from "../lib/bank";
import { acceptOfficerInvite, previewOfficerInvite } from "../lib/db/officers";
import type { InvitePreview } from "../types/officers";

const UNUSABLE = "사용할 수 없는 초대입니다. 링크가 잘못되었거나 만료·취소되었거나, 이미 사용되었거나, 다른 이메일로 보낸 초대일 수 있습니다.";
const NAME_MAX = 30;
interface Props {
  userId: string;
  email: string;
  onSignOut(): void;
}

/** /invite/:token for a signed-in account (App.tsx shows the login in place before that, and keeps the address out of referrers). */
export default function InviteAcceptPage(props: Props) {
  const { token = "" } = useParams();
  return <Invite key={token} token={token} {...props} />; // another link starts from nothing
}

function Invite({ token, userId, email, onSignOut }: Props & { token: string }) {
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<{ preview: InvitePreview | null } | { error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    setLoaded(null);
    previewOfficerInvite(token).then(
      (preview) => live && setLoaded({ preview }),
      (e) => live && setLoaded({ error: e instanceof Error ? e.message : "초대 정보를 불러오지 못했습니다." }),
    );
    return () => {
      live = false;
    };
  }, [token, attempt]);

  const preview = loaded && "preview" in loaded ? loaded.preview : null;
  const fullName = name.trim();
  const nameOk = preview?.has_profile || (fullName !== "" && [...fullName].length <= NAME_MAX); // the DB counts characters, not UTF-16 units

  async function accept() {
    if (!preview || busy || !nameOk) return;
    setBusy(true);
    setActionError(null);
    try {
      const seat = await acceptOfficerInvite(token, preview.has_profile ? null : fullName);
      writeSelection(userId, { orgId: seat.org_id, yearId: seat.fiscal_year_id }); // 시작하기 opens the year of the new seat, not last year's
      setDone(true);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "초대를 수락하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  const account = (
    <p className="text-sm text-ink-muted">
      로그인 계정: <span className="break-all font-medium text-ink">{email}</span>
    </p>
  );
  const otherAccount = (
    <Button onClick={onSignOut} disabled={busy} className="w-full">
      다른 계정으로 로그인
    </Button>
  );
  const home = (
    <Link to="/" className="focus-ring block rounded text-center text-sm text-ink-muted underline">
      처음 화면으로
    </Link>
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <Card className="w-full max-w-sm space-y-4 break-words break-keep">
        <div className="flex items-center gap-2">
          <BrandMark />
          <h1 className="text-xl font-semibold text-ink">임원 초대</h1>
        </div>
        {!loaded ? (
          <p className="flex items-center text-sm text-ink-muted">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
          </p>
        ) : "error" in loaded ? (
          <>
            <Alert tone="danger" role="alert">{loaded.error}</Alert>
            <Button variant="primary" className="w-full" onClick={() => setAttempt((n) => n + 1)}>
              다시 시도
            </Button>
          </>
        ) : !preview ? (
          <>
            <Alert tone="warning" role="alert">{UNUSABLE}</Alert>
            {account}
            {otherAccount}
            {home}
          </>
        ) : done ? (
          <>
            <Alert tone="success" role="status">
              {preview.org_name} {preview.year}년도 {preview.role_name}(으)로 등록되었습니다.
            </Alert>
            {/* replace: the address with the secret must not stay behind the back button */}
            <Button variant="primary" className="w-full" onClick={() => navigate("/", { replace: true })}>
              시작하기
            </Button>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void accept();
            }}
          >
            <dl className="space-y-1.5 text-sm text-ink">
              {[
                ["학과", preview.org_name],
                ["연도", `${preview.year}년도`],
                ["역할", preview.role_name],
                ["만료", `${kstText(preview.expires_at)}(한국 시각)`],
                ...(preview.has_profile ? [["이름", preview.full_name ?? ""]] : []),
              ].map(([term, value]) => (
                <div key={term} className="flex gap-2">
                  <dt className="w-10 shrink-0 text-ink-muted">{term}</dt>
                  <dd className="min-w-0 break-words font-medium tabular-nums">{term === "역할" ? <Badge tone="brand">{value}</Badge> : value}</dd>
                </div>
              ))}
            </dl>
            {account}
            {!preview.has_profile && (
              <FormField label={`이름(1~${NAME_MAX}자)`} required>
                <Input required={false} aria-required="true" name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
              </FormField>
            )}
            {actionError && <Alert tone="danger" role="alert">{actionError}</Alert>}
            <Button type="submit" variant="primary" className="w-full" disabled={busy || !nameOk}>
              {busy ? "처리 중…" : "초대 수락"}
            </Button>
            {otherAccount}
            {home}
          </form>
        )}
      </Card>
    </main>
  );
}
