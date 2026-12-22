import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { kstText } from "../lib/bank";
import { acceptOfficerInvite, previewOfficerInvite } from "../lib/db/officers";
import type { InvitePreview } from "../types/officers";

const UNUSABLE = "사용할 수 없는 초대입니다. 링크가 잘못되었거나 만료·취소되었거나, 이미 사용되었거나, 다른 이메일로 보낸 초대일 수 있습니다.";
const NAME_MAX = 30;
const primary = "w-full rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-700 disabled:opacity-50";
const secondary = "w-full rounded border border-slate-300 px-3 py-2 text-slate-700 hover:bg-slate-50 disabled:opacity-50";

interface Props {
  email: string;
  onSignOut(): void;
}

/** /invite/:token for a signed-in account (App.tsx shows the login in place before that, and keeps the address out of referrers). */
export default function InviteAcceptPage(props: Props) {
  const { token = "" } = useParams();
  return <Invite key={token} token={token} {...props} />; // another link starts from nothing
}

function Invite({ token, email, onSignOut }: Props & { token: string }) {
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
      await acceptOfficerInvite(token, preview.has_profile ? null : fullName);
      setDone(true);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "초대를 수락하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  const account = (
    <p className="text-sm text-slate-700">
      로그인 계정: <span className="font-medium">{email}</span>
    </p>
  );
  const otherAccount = (
    <button type="button" onClick={onSignOut} disabled={busy} className={secondary}>
      다른 계정으로 로그인
    </button>
  );
  const home = (
    <Link to="/" className="block text-center text-sm text-slate-600 underline">
      처음 화면으로
    </Link>
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold text-slate-900">임원 초대</h1>
        {!loaded ? (
          <p className="flex items-center text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> 불러오는 중…
          </p>
        ) : "error" in loaded ? (
          <>
            <p role="alert" className="text-sm text-red-700">{loaded.error}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className={primary}>
              다시 시도
            </button>
          </>
        ) : !preview ? (
          <>
            <p role="alert" className="text-sm text-slate-700">{UNUSABLE}</p>
            {account}
            {otherAccount}
            {home}
          </>
        ) : done ? (
          <>
            <p role="status" className="text-sm text-slate-700">
              {preview.org_name} {preview.year}년도 {preview.role_name}(으)로 등록되었습니다.
            </p>
            {/* replace: the address with the secret must not stay behind the back button */}
            <button type="button" onClick={() => navigate("/", { replace: true })} className={primary}>
              시작하기
            </button>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void accept();
            }}
          >
            <dl className="space-y-1 text-sm text-slate-700">
              {[
                ["학과", preview.org_name],
                ["연도", `${preview.year}년도`],
                ["역할", preview.role_name],
                ["만료", `${kstText(preview.expires_at)}(한국 시각)`],
                ...(preview.has_profile ? [["이름", preview.full_name ?? ""]] : []),
              ].map(([term, value]) => (
                <div key={term} className="flex gap-2">
                  <dt className="w-10 shrink-0 text-slate-500">{term}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            {account}
            {!preview.has_profile && (
              <label className="block text-sm text-slate-700">
                이름(1~{NAME_MAX}자)
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  className="mt-1 block w-full rounded border border-slate-300 px-3 py-2"
                />
              </label>
            )}
            {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
            <button type="submit" disabled={busy || !nameOk} className={primary}>
              {busy ? "처리 중…" : "초대 수락"}
            </button>
            {otherAccount}
            {home}
          </form>
        )}
      </div>
    </main>
  );
}
