import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

export default function LoginView({
  onSignIn,
  onGoogleSignIn,
  notice,
}: {
  onSignIn(email: string, password: string): Promise<string | null>;
  onGoogleSignIn(): Promise<string | null>;
  notice?: string | null;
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
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold text-slate-900">CampusFlow 로그인</h1>
        {notice && (
          <p role="status" className="rounded bg-amber-50 p-2 text-sm text-amber-800">
            {notice}
          </p>
        )}
        <label className="block text-sm text-slate-700">
          이메일
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="block text-sm text-slate-700">
          비밀번호
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending}
          className="flex w-full items-center justify-center gap-2 rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          로그인
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => void run(onGoogleSignIn)}
          className="w-full rounded border border-slate-300 px-3 py-2 text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          Google로 로그인
        </button>
      </form>
    </main>
  );
}
