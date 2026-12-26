import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigationType } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOrgContext } from "../../hooks/useOrgContext";
import { acceptOfficerInvite, previewOfficerInvite } from "../../lib/db/officers";
import { loadOrgData } from "../../lib/db/org";
import type { AcceptedInvite, InvitePreview } from "../../types/officers";
import InviteAcceptPage from "../InviteAcceptPage";

vi.mock("../../lib/db/officers");
vi.mock("../../lib/db/org", () => ({ loadOrgData: vi.fn() }));

const preview = (over: Partial<InvitePreview> = {}): InvitePreview => ({
  org_name: "컴퓨터학과", year: 2027, role_name: "총무", expires_at: "2026-12-24T03:00:00Z", has_profile: true, full_name: "김새내", ...over,
});
const accepted: AcceptedInvite = { membership_id: 1, org_id: 1, fiscal_year_id: 3, role_id: 1 };
const onSignOut = vi.fn();
const Home = () => <p>{`처음 화면 ${useNavigationType()} ${useLocation().pathname}`}</p>;
const mount = () =>
  render(
    <MemoryRouter initialEntries={["/invite/one"]}>
      <Link to="/invite/two">다른 초대</Link>
      <Routes>
        <Route path="/invite/:token" element={<InviteAcceptPage userId="u1" email="me@x.kr" onSignOut={onSignOut} />} />
        <Route path="/" element={<Home />} />
      </Routes>
    </MemoryRouter>,
  );
const acceptButton = () => screen.findByRole("button", { name: "초대 수락" });

beforeEach(() => {
  vi.mocked(previewOfficerInvite).mockReset().mockResolvedValue(preview());
  vi.mocked(acceptOfficerInvite).mockReset().mockResolvedValue(accepted);
  onSignOut.mockReset();
  localStorage.clear();
});

describe("InviteAcceptPage", () => {
  it("초대 내용을 보이고, 이름이 있는 계정은 이름 없이(null) 수락한 뒤 replace로 처음 화면에 간다", async () => {
    mount();
    await acceptButton();
    expect(previewOfficerInvite).toHaveBeenCalledWith("one");
    for (const text of ["컴퓨터학과", "2027년도", "총무", "2026-12-24 12:00(한국 시각)", "김새내", "me@x.kr"]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(await acceptButton());
    expect(acceptOfficerInvite).toHaveBeenCalledWith("one", null);
    expect(await screen.findByRole("status")).toHaveTextContent("컴퓨터학과 2027년도 총무(으)로 등록되었습니다.");
    expect(previewOfficerInvite).toHaveBeenCalledTimes(1); // a used link would now preview as null
    await userEvent.click(screen.getByRole("button", { name: "시작하기" }));
    expect(screen.getByText("처음 화면 REPLACE /")).toBeInTheDocument();
  });

  describe("수락한 학과와 연도로 바로 들어간다", () => {
    const KEY = "campusflow:sel:u1";
    // Last year is still open, so it is what the app would pick by itself; the invite is for the year being prepared
    const orgs = {
      organizations: [{ id: 5, name: "앞 학과" }, { id: 1, name: "컴퓨터학과" }],
      roles: [],
      years: [{ id: 50, org_id: 5, year: 2026, status: "open" }, { id: 2, org_id: 1, year: 2026, status: "open" }, { id: 3, org_id: 1, year: 2027, status: "pending" }],
      myMemberships: [{ id: 1, fiscal_year_id: 3, role_id: 1, status: "active" }],
    };
    const opened = async () => {
      vi.mocked(loadOrgData).mockResolvedValue(orgs as never);
      const { result } = renderHook(() => useOrgContext("u1"));
      await waitFor(() => expect(result.current.loading).toBe(false));
      return [result.current.organization?.id, result.current.year?.id];
    };

    it("수락 응답의 학과·연도를 이 계정의 선택으로 저장해, 앱이 그 연도를 연다", async () => {
      localStorage.setItem(KEY, JSON.stringify({ orgId: 5, yearId: 50 })); // where this account was before
      localStorage.setItem("campusflow:sel:u2", JSON.stringify({ orgId: 5, yearId: 50 }));
      mount();
      await userEvent.click(await acceptButton());
      await screen.findByRole("status");
      expect(await opened()).toEqual([1, 3]);
      expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ orgId: 1, yearId: 3 });
      expect(JSON.parse(localStorage.getItem("campusflow:sel:u2")!)).toEqual({ orgId: 5, yearId: 50 }); // another account's choice
    });

    it("거부되면 앞의 선택을 건드리지 않는다", async () => {
      localStorage.setItem(KEY, JSON.stringify({ orgId: 5, yearId: 50 }));
      vi.mocked(acceptOfficerInvite).mockRejectedValue(new Error("초대를 수락하지 못했습니다."));
      mount();
      await userEvent.click(await acceptButton());
      await screen.findByRole("alert");
      expect(await opened()).toEqual([5, 50]);
    });

    it("저장소가 막혀 있어도 수락은 수락이다: 오류 대신 완료 화면이 나온다", async () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      mount();
      await userEvent.click(await acceptButton());
      expect(await screen.findByRole("status")).toHaveTextContent("등록되었습니다");
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("이름이 없는 계정은 1~30자를 넣어야 하고 앞뒤 공백을 떼어 보낸다", async () => {
    vi.mocked(previewOfficerInvite).mockResolvedValue(preview({ has_profile: false, full_name: null }));
    mount();
    const button = await acceptButton();
    const box = screen.getByLabelText(/이름\(1~30자\)/);
    expect(button).toBeDisabled();
    await userEvent.type(box, "   ");
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form")!);
    expect(acceptOfficerInvite).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "가".repeat(31) } });
    expect(button).toBeDisabled();
    fireEvent.change(box, { target: { value: ` ${"𠮷".repeat(30)} ` } }); // 30 characters, 60 UTF-16 units
    expect(button).toBeEnabled();
    fireEvent.change(box, { target: { value: "  홍길동 " } });
    await userEvent.click(button);
    expect(acceptOfficerInvite).toHaveBeenCalledWith("one", "홍길동");
  });

  it("두 번 눌러도 한 번만 보내고, 처리 중에는 버튼이 꺼진다", async () => {
    let finish!: (v: AcceptedInvite) => void;
    vi.mocked(acceptOfficerInvite).mockReturnValue(new Promise((r) => (finish = r)));
    mount();
    const button = await acceptButton();
    await userEvent.dblClick(button);
    fireEvent.submit(button.closest("form")!);
    expect(acceptOfficerInvite).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "처리 중…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다른 계정으로 로그인" })).toBeDisabled();
    await act(async () => finish(accepted));
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("거부되면 DB 문구를 그 자리에 보이고 다시 누를 수 있다. 다시 누르면 앞 오류는 지운다", async () => {
    vi.mocked(acceptOfficerInvite).mockRejectedValueOnce(new Error("마감 요청 중에는 수락할 수 없습니다")).mockReturnValue(new Promise(() => {}));
    mount();
    await userEvent.click(await acceptButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("마감 요청 중에는 수락할 수 없습니다");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("link", { name: "처음 화면으로" })).toHaveAttribute("href", "/"); // a refusal is not a dead end
    await userEvent.click(await acceptButton());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(acceptOfficerInvite).toHaveBeenCalledTimes(2);
  });

  it("다른 계정으로 로그인", async () => {
    mount();
    await acceptButton();
    await userEvent.click(screen.getByRole("button", { name: "다른 계정으로 로그인" }));
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(acceptOfficerInvite).not.toHaveBeenCalled();
  });

  it("null이면 이유를 구분하지 않는 한 문구, 로그인 계정, 계정 전환, 처음 화면 링크", async () => {
    vi.mocked(previewOfficerInvite).mockResolvedValue(null);
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "사용할 수 없는 초대입니다. 링크가 잘못되었거나 만료·취소되었거나, 이미 사용되었거나, 다른 이메일로 보낸 초대일 수 있습니다.",
    );
    expect(screen.getByText("me@x.kr")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "초대 수락" })).toBeNull();
    expect(screen.getByRole("link", { name: "처음 화면으로" })).toHaveAttribute("href", "/");
    await userEvent.click(screen.getByRole("button", { name: "다른 계정으로 로그인" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("불러오기 실패는 오류와 다시 시도", async () => {
    vi.mocked(previewOfficerInvite).mockRejectedValueOnce(new Error("초대 정보를 불러오지 못했습니다."));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("초대 정보를 불러오지 못했습니다.");
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await acceptButton()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("토큰이 바뀌면 앞 결과와 입력을 지우고, 늦은 앞 응답은 버린다", async () => {
    let lateOne!: (v: InvitePreview) => void;
    vi.mocked(previewOfficerInvite).mockImplementation((t) =>
      t === "one" ? new Promise((r) => (lateOne = r)) : Promise.resolve(preview({ role_name: "학회장" })),
    );
    mount();
    await userEvent.click(screen.getByRole("link", { name: "다른 초대" }));
    expect(await screen.findByText("학회장")).toBeInTheDocument();
    await act(async () => lateOne(preview({ role_name: "옛역할" })));
    expect(screen.queryByText("옛역할")).toBeNull();
  });

  it("토큰이 바뀌면 앞 초대의 성공 화면이 남지 않는다", async () => {
    mount();
    await userEvent.click(await acceptButton());
    await screen.findByRole("status");
    await userEvent.click(screen.getByRole("link", { name: "다른 초대" }));
    await waitFor(() => expect(previewOfficerInvite).toHaveBeenCalledWith("two"));
    expect(await acceptButton()).toBeEnabled();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
