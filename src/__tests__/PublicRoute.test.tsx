import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeAll, describe, expect, it, vi } from "vitest";
import App from "../App";

// The public page must open without asking who is signed in: reading the session at all would fail this test
const auth = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAuth", () => ({ useAuth: auth }));
vi.mock("../lib/db/publicSettlement", () => ({ getPublicSettlement: vi.fn().mockResolvedValue(null) }));

// The screen is its own chunk: loaded here once, so a slow machine does not run into findBy's one second
beforeAll(() => import("../pages/PublicSettlementPage"));

describe("공개 결산 주소", () => {
  it("로그인 없이, 인증 확인을 거치지 않고 열린다(로그인 화면으로 보내지 않음)", async () => {
    render(
      <MemoryRouter initialEntries={["/public/settlement/abc"]}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("공개 결산을 찾을 수 없거나");
    expect(auth).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /로그인/ })).toBeNull();
  });
});
