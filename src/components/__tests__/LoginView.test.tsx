import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import LoginView from "../LoginView";

describe("LoginView Google", () => {
  it("구글 버튼이 onGoogleSignIn을 호출하고 오류를 보여준다", async () => {
    const onGoogleSignIn = vi.fn().mockResolvedValue("구글 로그인에 실패했습니다.");
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={onGoogleSignIn} />);
    await userEvent.click(screen.getByRole("button", { name: "Google로 로그인 · 시작하기" }));
    expect(onGoogleSignIn).toHaveBeenCalledOnce();
    expect(await screen.findByRole("alert")).toHaveTextContent("구글 로그인에 실패했습니다.");
  });

  it("진행 중에는 버튼이 비활성이다", async () => {
    let done!: (v: string | null) => void;
    const onGoogleSignIn = vi.fn(() => new Promise<string | null>((r) => (done = r)));
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={onGoogleSignIn} />);
    await userEvent.click(screen.getByRole("button", { name: "Google로 로그인 · 시작하기" }));
    expect(screen.getByRole("button", { name: "Google로 로그인 · 시작하기" })).toBeDisabled();
    done(null);
  });
});

describe("LoginView 앱 안의 브라우저", () => {
  const NOTICE = /앱 내 브라우저에서는 Google 로그인이 차단될 수 있습니다/;
  const asked = (userAgent: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);

  it("카카오톡에서 열리면 Google 버튼 바로 위에 다른 브라우저로 열라고 알리고, 버튼은 막지 않는다", () => {
    asked("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 11.2.0");
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={vi.fn()} invitation="초대 안내" />);
    const google = screen.getByRole("button", { name: "Google로 로그인 · 시작하기" });
    expect(google.previousElementSibling).toHaveTextContent(
      "카카오톡 등 앱 내 브라우저에서는 Google 로그인이 차단될 수 있습니다. 화면 메뉴(⋮)에서 '다른 브라우저로 열기(Safari/Chrome)'로 열어 주세요.",
    );
    expect(google).toBeEnabled();
    expect(screen.getByText("초대 안내")).toBeInTheDocument();
  });

  it("보통 브라우저에서는 그 말이 없다", () => {
    asked("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1");
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={vi.fn()} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

describe("LoginView 이메일", () => {
  it("한 화면에서 이메일 로그인과 Google 시작을 주고, 처음 온 사람에게 초대 순서를 알린다(회원가입 탭은 없다)", () => {
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={vi.fn()} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["이메일 로그인", "Google로 로그인 · 시작하기"]);
    expect(screen.getByText("처음이라면 Google 계정으로 시작한 뒤, 학과 관리자가 보낸 초대 링크를 열어 참여해 주세요.")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("초대 링크로 온 사람에게는 링크를 열라고 하지 않고, 초대 안내는 로그인 실패 안내 옆에 그대로 남는다", () => {
    render(<LoginView onSignIn={vi.fn()} onGoogleSignIn={vi.fn()} invitation="초대 안내" notice="실패 안내" />);
    expect(screen.getByText("초대 안내")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("실패 안내");
    expect(screen.queryByText(/초대 링크를 열어/)).toBeNull();
  });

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
