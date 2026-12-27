import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { listOperatorOrganizations, loadOrgData, type OrgData } from "../lib/db/org";
import { org } from "../test/orgFixtures";

const auth = vi.hoisted(() => ({ session: null as null | { user: { id: string; email: string } } }));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ session: auth.session, loading: false, notice: null, signIn: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("../lib/db/org");
vi.mock("../components/Layout", () => ({ default: () => <p>장부 화면</p> }));

const Probe = () => <p data-testid="path">{useLocation().pathname}</p>;
const app = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <App />
    <Probe />
  </MemoryRouter>
);
const at = (path: string) => render(app(path));
const data = (over: Partial<OrgData> = {}): OrgData => ({ organizations: [], roles: [], years: [], myMemberships: [], isOperator: true, ...over });

beforeEach(() => {
  auth.session = { user: { id: "u1", email: "op@x.kr" } };
  vi.mocked(loadOrgData).mockReset().mockResolvedValue(data());
  vi.mocked(listOperatorOrganizations).mockReset().mockResolvedValue([]);
});

// The screen is its own chunk: loaded here once, so a slow machine does not run into findBy's one second
beforeAll(() => import("../pages/OrganizationsPage"));

it("소속이 없는 운영자도 조직 관리에 들어가고, 돌아오면 조직 정보를 새로 읽는다", async () => {
  at("/");
  await userEvent.click(await screen.findByRole("link", { name: "조직 관리" }));
  expect(await screen.findByLabelText("조직 이름")).toBeInTheDocument();
  vi.mocked(loadOrgData).mockResolvedValue(data({ organizations: [org] })); // the operator took the first seat themself
  await userEvent.click(screen.getByRole("link", { name: "처음 화면으로" }));
  expect(await screen.findByText("장부 화면")).toBeInTheDocument();
  expect(loadOrgData).toHaveBeenCalledTimes(2);
});

it("운영자가 아니면 소속 없음 화면에 링크가 없고, 주소로 들어가도 볼 것이 없다", async () => {
  vi.mocked(loadOrgData).mockResolvedValue(data({ isOperator: false }));
  const { unmount } = at("/");
  expect(await screen.findByText("소속된 조직이 없습니다")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "조직 관리" })).toBeNull();
  unmount();
  vi.mocked(listOperatorOrganizations).mockResolvedValue(null);
  at("/organizations");
  expect(await screen.findByText("운영자만 볼 수 있는 화면입니다")).toBeInTheDocument();
});

it("같은 탭에서 계정이 바뀌면 앞 계정의 목록이 남지 않는다", async () => {
  vi.mocked(listOperatorOrganizations).mockResolvedValueOnce([{ id: 1, name: "가상조직", slug: "org-1", year: 2026, approver_title: "회장", approver_name: "가상인" }]).mockResolvedValue(null);
  const { rerender } = at("/organizations");
  expect(await screen.findByText("가상조직")).toBeInTheDocument();
  auth.session = { user: { id: "u2", email: "other@x.kr" } };
  rerender(app("/organizations"));
  expect(await screen.findByText("운영자만 볼 수 있는 화면입니다")).toBeInTheDocument();
  expect(screen.queryByText("가상조직")).toBeNull();
});

it("로그인하지 않았으면 로그인 화면으로 가고 아무것도 묻지 않는다", () => {
  auth.session = null;
  at("/organizations");
  expect(screen.getByTestId("path")).toHaveTextContent("/login");
  expect(listOperatorOrganizations).not.toHaveBeenCalled();
});
