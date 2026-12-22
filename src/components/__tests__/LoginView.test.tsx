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

describe("LoginView 이메일", () => {
  it("칸마다 id·name·자동 완성이 있고, Enter로 보내며 오류를 보여준다", async () => {
    const onSignIn = vi.fn().mockResolvedValue("이메일 또는 비밀번호가 올바르지 않습니다.");
    render(<LoginView onSignIn={onSignIn} onGoogleSignIn={vi.fn()} notice="안내" />);
    expect(screen.getByRole("status")).toHaveTextContent("안내");
    const email = screen.getByLabelText("이메일");
    const password = screen.getByLabelText("비밀번호");
    expect([email.id, email.getAttribute("name"), email.getAttribute("autocomplete")]).toEqual(["email", "email", "email"]);
    expect([password.id, password.getAttribute("name"), password.getAttribute("autocomplete")]).toEqual(["password", "password", "current-password"]);
    expect(email).toBeRequired();
    expect(password).toBeRequired();
    await userEvent.type(email, "a@b.kr");
    await userEvent.type(password, "pw{Enter}");
    expect(onSignIn).toHaveBeenCalledWith("a@b.kr", "pw");
    expect(await screen.findByRole("alert")).toHaveTextContent("올바르지 않습니다");
  });
});
