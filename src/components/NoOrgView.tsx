import { Building2 } from "lucide-react";
import Button from "./ui/Button";
import Card from "./ui/Card";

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
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <Card className="w-full max-w-sm space-y-5 text-center sm:p-8">
        <Building2 className="mx-auto h-10 w-10 text-ink-subtle" aria-hidden />
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-ink">소속된 학과가 없습니다</h1>
          <p className="break-all text-sm text-ink-muted">
            로그인 계정: <span className="font-medium text-ink">{email}</span>
          </p>
        </div>
        <div className="space-y-1 text-balance break-keep text-sm text-ink-muted">
          <p>초대를 받았다면 전달받은 초대 링크를 다시 열어 수락해 주세요.</p>
          <p>새 학과를 처음 개설하는 경우에만 운영자에게 요청해 주세요.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" onClick={onRetry}>다시 확인</Button>
          <Button onClick={onSignOut}>로그아웃</Button>
        </div>
      </Card>
    </main>
  );
}
