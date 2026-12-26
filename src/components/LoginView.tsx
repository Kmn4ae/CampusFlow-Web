import { useState, type FormEvent } from "react";
import Alert from "./ui/Alert";
import BrandMark from "./ui/BrandMark";
import Button from "./ui/Button";
import Card from "./ui/Card";
import FormField from "./ui/FormField";
import Input from "./ui/Input";
import { isInAppBrowser } from "../lib/inAppBrowser";

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden>
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

export default function LoginView({
  onSignIn,
  onGoogleSignIn,
  notice,
  invitation,
}: {
  onSignIn(email: string, password: string): Promise<string | null>;
  onGoogleSignIn(): Promise<string | null>;
  notice?: string | null;
  invitation?: string; // shown to someone who came by an invite link, in place of how to get one
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(attempt: () => Promise<string | null>) {
    setPending(true);
    setError(null);
    try {
      setError(await attempt());
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그인에 실패했습니다.");
    } finally {
      setPending(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => onSignIn(email.trim(), password));
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <Card className="w-full max-w-sm sm:p-8">
        <form onSubmit={submit} className="space-y-5">
          <div className="flex flex-col items-center gap-3 text-center">
            <BrandMark className="h-11 w-11 text-2xl" />
            <div className="space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-ink">CampusFlow 로그인</h1>
              <p className="text-sm text-ink-muted">학생회 장부와 승인, 결산을 한곳에서 관리합니다.</p>
            </div>
          </div>
          {invitation && <Alert>{invitation}</Alert>}
          {notice && <Alert tone="warning" role="status">{notice}</Alert>}
          <FormField label="이메일" id="email" required>
            <Input type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          <FormField label="비밀번호" id="password" required>
            <Input type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </FormField>
          {error && <Alert tone="danger" role="alert">{error}</Alert>}
          <div className="space-y-2">
            <Button type="submit" variant="primary" loading={pending} className="w-full">이메일 로그인</Button>
            {isInAppBrowser(navigator.userAgent) && (
              <Alert tone="warning">
                카카오톡 등 앱 내 브라우저에서는 Google 로그인이 차단될 수 있습니다. 화면 메뉴(⋮)에서 '다른 브라우저로 열기(Safari/Chrome)'로 열어 주세요.
              </Alert>
            )}
            <Button disabled={pending} onClick={() => void run(onGoogleSignIn)} className="w-full">
              <GoogleMark />
              Google로 로그인 · 시작하기
            </Button>
          </div>
          {!invitation && (
            <p className="text-balance break-keep text-center text-xs text-ink-muted">
              처음이라면 Google 계정으로 시작한 뒤, 학과 관리자가 보낸 초대 링크를 열어 참여해 주세요.
            </p>
          )}
        </form>
      </Card>
    </main>
  );
}
