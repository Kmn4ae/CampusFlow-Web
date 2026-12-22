export default function NoOrgView({
  email,
  onRetry,
  onSignOut,
}: {
  email: string;
  onRetry(): void;
  onSignOut(): void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold text-slate-900">소속된 학과가 없습니다</h1>
        <p className="text-sm text-slate-700">
          로그인 계정: <span className="font-medium">{email}</span>
        </p>
        <p className="text-sm text-slate-600">운영자에게 학과 등록을 요청해 주세요.</p>
        <p className="text-sm text-slate-600">초대를 받았다면 받은 초대 링크를 다시 열어 주세요.</p>
        <div className="flex gap-2">
          <button
            onClick={onRetry}
            className="flex-1 rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-700"
          >
            다시 확인
          </button>
          <button
            onClick={onSignOut}
            className="flex-1 rounded border border-slate-300 px-3 py-2 text-slate-700 hover:bg-slate-50"
          >
            로그아웃
          </button>
        </div>
      </div>
    </main>
  );
}
