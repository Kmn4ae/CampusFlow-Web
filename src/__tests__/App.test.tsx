import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import App from "../App";

const signOut = vi.fn();
const reload = vi.fn();
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({
    session: { user: { id: "u1", email: "me@x.kr" } },
    loading: false,
    notice: null,
    signIn: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut,
  }),
}));
vi.mock("../hooks/useOrgContext", () => ({
  useOrgContext: () => ({ loading: false, error: "조직 정보를 불러오지 못했습니다.", organizations: [], reload }),
}));

describe("App", () => {
  it("조직 조회 오류 화면에서 다시 시도와 로그아웃을 제공한다", async () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("조직 정보를 불러오지 못했습니다.");
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(reload).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(signOut).toHaveBeenCalled();
  });
});
