import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import NoOrgView from "../NoOrgView";

it("이메일과 안내를 보여주고 버튼이 동작한다", async () => {
  const onRetry = vi.fn();
  const onSignOut = vi.fn();
  render(<NoOrgView email="a@b.kr" isOperator={false} onRetry={onRetry} onSignOut={onSignOut} />);
  expect(screen.getByText("a@b.kr")).toBeInTheDocument();
  expect(screen.getByText("초대를 받았다면 전달받은 초대 링크를 다시 열어 수락해 주세요.")).toBeInTheDocument();
  expect(screen.getByText("새 조직을 처음 개설하는 경우에만 운영자에게 요청해 주세요.")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
  await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
  expect(onRetry).toHaveBeenCalledOnce();
  expect(onSignOut).toHaveBeenCalledOnce();
});

it("운영자에게는 조직 관리로 가는 링크가 있고, 자기에게 요청하라고 하지 않는다", () => {
  render(
    <MemoryRouter>
      <NoOrgView email="a@b.kr" isOperator onRetry={vi.fn()} onSignOut={vi.fn()} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "조직 관리" })).toHaveAttribute("href", "/organizations");
  expect(screen.queryByText(/운영자에게 요청/)).toBeNull();
  expect(screen.getByRole("button", { name: "다시 확인" })).toBeInTheDocument();
});
