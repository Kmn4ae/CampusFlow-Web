import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import NoOrgView from "../NoOrgView";

it("이메일과 안내를 보여주고 버튼이 동작한다", async () => {
  const onRetry = vi.fn();
  const onSignOut = vi.fn();
  render(<NoOrgView email="a@b.kr" onRetry={onRetry} onSignOut={onSignOut} />);
  expect(screen.getByText("a@b.kr")).toBeInTheDocument();
  expect(screen.getByText("초대를 받았다면 전달받은 초대 링크를 다시 열어 수락해 주세요.")).toBeInTheDocument();
  expect(screen.getByText("새 학과를 처음 개설하는 경우에만 운영자에게 요청해 주세요.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
  await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
  expect(onRetry).toHaveBeenCalledOnce();
  expect(onSignOut).toHaveBeenCalledOnce();
});
