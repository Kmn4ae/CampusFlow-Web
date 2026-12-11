import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import LoginView from "../LoginView";

describe("LoginView Google", () => {
  it("구글 버튼이 onGoogleSignIn을 호출하고 오류를 보여준다", async () => {
    const onGoogleSignIn = vi.fn().mockResolvedValue("구글 로그인에 실패했습니다.");
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={onGoogleSignIn} />);
    await userEvent.click(screen.getByRole("button", { name: "Google로 로그인" }));
    expect(onGoogleSignIn).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent("구글 로그인에 실패했습니다.");
  });

  it("진행 중에는 버튼이 비활성이다", async () => {
    let done!: (v: string | null) => void;
    const onGoogleSignIn = vi.fn(() => new Promise<string | null>((r) => (done = r)));
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={onGoogleSignIn} />);
    await userEvent.click(screen.getByRole("button", { name: "Google로 로그인" }));
    expect(screen.getByRole("button", { name: "Google로 로그인" })).toBeDisabled();
    done(null);
  });
});
