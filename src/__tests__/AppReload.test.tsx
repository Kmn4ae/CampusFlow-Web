import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Outlet } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { loadOrgData, type OrgData } from "../lib/db/org";
import { org } from "../test/orgFixtures";
import type { OrgContextValue } from "../types/org";

// The real useOrgContext: what a failed reload does to the screen that is showing
vi.mock("../lib/db/org", () => ({ loadOrgData: vi.fn() }));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "u1", email: "me@x.kr" } }, loading: false, notice: null, signIn: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("../components/Layout", async () => {
  const { default: Toast } = await import("../components/Toast");
  return {
    default: () => (
      <>
        <Outlet />
        <Toast />
      </>
    ),
  };
});
vi.mock("../pages/DashboardPage", () => ({
  default: ({ ctx }: { ctx: OrgContextValue }) => {
    const [v, setV] = useState("");
    return (
      <>
        <p>{ctx.organization?.name}</p>
        <input aria-label="입력" value={v} onChange={(e) => setV(e.target.value)} />
        <button onClick={ctx.reload}>다시 읽기</button>
      </>
    );
  },
}));

const data = (name?: string): OrgData => ({ organizations: name ? [{ ...org, name }] : [], roles: [], years: [], myMemberships: [], isOperator: false });
const load = vi.mocked(loadOrgData);
const open = () =>
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );

beforeEach(() => {
  load.mockReset(); // a returned function would be run as a teardown, so no expression body
});

describe("조직 정보 재조회 실패", () => {
  it("화면과 입력을 그대로 두고 알림만 띄우며, 다음 재조회가 성공하면 새 데이터로 바뀐다", async () => {
    load.mockResolvedValueOnce(data("옛 이름")).mockRejectedValueOnce(new Error("실패")).mockResolvedValueOnce(data("새 이름"));
    open();
    await userEvent.type(await screen.findByLabelText("입력"), "abc");
    await userEvent.click(screen.getByRole("button", { name: "다시 읽기" }));
    expect(await screen.findByText(/최신 정보를 불러오지 못했습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("옛 이름")).toBeInTheDocument();
    expect(screen.getByLabelText("입력")).toHaveValue("abc");
    await userEvent.click(screen.getByRole("button", { name: "다시 읽기" }));
    expect(await screen.findByText("새 이름")).toBeInTheDocument();
    expect(screen.getByLabelText("입력")).toHaveValue("abc");
  });

  it("첫 로딩 실패는 오류 화면이다", async () => {
    load.mockRejectedValue(new Error("첫 실패"));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("첫 실패");
  });

  it("조직이 0개인 화면에서 다시 확인이 실패하면 오류 화면이다", async () => {
    load.mockResolvedValueOnce(data()).mockRejectedValueOnce(new Error("재시도 실패"));
    open();
    await userEvent.click(await screen.findByRole("button", { name: "다시 확인" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("재시도 실패");
  });
});
