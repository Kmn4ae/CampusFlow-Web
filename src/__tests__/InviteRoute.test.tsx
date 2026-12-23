import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, useLocation } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { useOrgContext } from "../hooks/useOrgContext";
import { previewOfficerInvite } from "../lib/db/officers";

const auth = vi.hoisted(() => ({ session: null as null | { user: { id: string; email: string } } }));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ session: auth.session, loading: false, notice: null, signIn: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("../hooks/useOrgContext", () => ({ useOrgContext: vi.fn() }));
vi.mock("../lib/db/officers", () => ({ previewOfficerInvite: vi.fn().mockResolvedValue(null), acceptOfficerInvite: vi.fn() }));

const path = `/invite/${"ab".repeat(32)}`;
const me = { user: { id: "u1", email: "new@x.kr" } };
const Probe = () => <p data-testid="path">{useLocation().pathname}</p>;
const tree = () => (
  <MemoryRouter initialEntries={[path]}>
    <App />
    <Probe />
    <Link to="/login">떠나기</Link>
  </MemoryRouter>
);
const metas = () => [...document.querySelectorAll('meta[name="robots"], meta[name="referrer"]')].map((m) => m.getAttribute("content"));
const HIDDEN = ["noindex,nofollow", "no-referrer"];

beforeEach(() => {
  auth.session = null;
  vi.mocked(useOrgContext).mockReset();
});

// The screen is its own chunk: loaded here once, so a slow machine does not run into findBy's one second
beforeAll(() => import("../pages/InviteAcceptPage"));

describe("초대 주소", () => {
  it("비로그인이면 주소를 바꾸지 않고 로그인 화면과 초대 안내, 로그인되면 같은 주소에서 수락 화면", async () => {
    const view = render(tree());
    expect(screen.getByText(/초대를 수락하려면 초대받은 이메일로 로그인해 주세요/)).toBeInTheDocument();
    expect(screen.queryByText(/초대 링크를 열어/)).toBeNull(); // it is open already
    expect(screen.getByTestId("path").textContent).toBe(path);
    expect(metas()).toEqual(HIDDEN);
    auth.session = me;
    view.rerender(tree());
    expect(await screen.findByText(/사용할 수 없는 초대입니다/)).toBeInTheDocument();
    expect(screen.getByTestId("path").textContent).toBe(path);
    expect(metas()).toEqual(HIDDEN);
  });

  it("소속이 없는 계정도 NoOrgView가 아니라 수락 화면을 보고, 조직 정보를 읽지 않는다", async () => {
    auth.session = me;
    render(tree());
    expect(await screen.findByText(/사용할 수 없는 초대입니다/)).toBeInTheDocument();
    expect(screen.getByText("new@x.kr")).toBeInTheDocument();
    expect(screen.queryByText("소속된 학과가 없습니다")).toBeNull();
    expect(useOrgContext).not.toHaveBeenCalled();
  });

  it("다른 탭에서 계정이 바로 바뀌면 앞 계정이 본 초대를 남기지 않고 다시 조회한다", async () => {
    vi.mocked(previewOfficerInvite).mockResolvedValueOnce({
      org_name: "컴퓨터공학과", year: 2026, role_name: "서기", expires_at: "2026-12-24T00:00:00Z", has_profile: true, full_name: "홍길동",
    });
    auth.session = me;
    const view = render(tree());
    expect(await screen.findByText("컴퓨터공학과")).toBeInTheDocument();
    auth.session = { user: { id: "u2", email: "other@x.kr" } };
    view.rerender(tree());
    expect(await screen.findByText(/사용할 수 없는 초대입니다/)).toBeInTheDocument();
    expect(screen.queryByText("컴퓨터공학과")).toBeNull();
  });

  it("주소를 떠나면 메타가 사라진다", async () => {
    render(tree());
    expect(metas()).toEqual(HIDDEN);
    await userEvent.click(screen.getByRole("link", { name: "떠나기" }));
    expect(metas()).toEqual([]);
  });
});
