import { Link } from "react-router";
import Button, { buttonClass } from "./ui/Button";
import EntryCard from "./ui/EntryCard";

export default function NoOrgView({
  email,
  isOperator,
  onRetry,
  onSignOut,
}: {
  email: string;
  isOperator: boolean;
  onRetry(): void;
  onSignOut(): void;
}) {
  return (
    <EntryCard
      title="소속된 조직이 없습니다"
      subtitle={<>로그인 계정: <span className="break-all font-medium text-ink">{email}</span></>}
    >
      <div className="space-y-1 text-sm text-ink-muted">
        <p>초대를 받았다면 전달받은 초대 링크를 다시 열어 수락해 주세요.</p>
        <p>{isOperator ? "운영자 계정입니다. 조직 관리에서 새 조직을 추가할 수 있습니다." : "새 조직을 처음 개설하는 경우에만 운영자에게 요청해 주세요."}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {isOperator && <Link to="/organizations" className={`col-span-2 ${buttonClass("primary")}`}>조직 관리</Link>}
        <Button variant={isOperator ? "secondary" : "primary"} onClick={onRetry}>다시 확인</Button>
        <Button onClick={onSignOut}>로그아웃</Button>
      </div>
    </EntryCard>
  );
}
