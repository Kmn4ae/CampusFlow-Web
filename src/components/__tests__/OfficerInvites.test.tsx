import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFrozenYear } from "../../hooks/useFrozenYear";
import { cached, clearDbCache } from "../../lib/db/cache";
import { listClosings, prepareNextFiscalYear } from "../../lib/db/closing";
import { cancelOfficerInvite, createOfficerInvite, getYearInviteManager, listOfficerInvites } from "../../lib/db/officers";
import { listYearOfficers } from "../../lib/db/org";
import { answer, mountConfirm } from "../../test/confirm";
import { OWN_TITLES, makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { CreatedInvite, OfficerInvite } from "../../types/officers";
import type { Officer, OrgContextValue } from "../../types/org";
import OfficerInvites from "../OfficerInvites";
import { notify } from "../Toast";

vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/officers");
vi.mock("../../lib/db/org");
vi.mock("../Toast");

const treasurer = role(1, "총무", { can_confirm: true });
const president = role(2, "학회장", { can_approve: true });
const clerk = role(4, "서기");
const roles = [treasurer, president, clerk];
const officers = [officer(1, treasurer, "김총무"), officer(2, president, "이학회")];
const names = new Map([["u1", "김총무"], ["u2", "이학회"], ["u7", "박수락"]]);
const token = "cd".repeat(32);
const url = `${window.location.origin}/invite/${token}`;
const FUTURE = "2099-01-01T00:00:00Z";
const invite = (id: number, over: Partial<OfficerInvite> = {}): OfficerInvite => ({
  id, org_id: 1, fiscal_year_id: 2, role_id: 4, target_email: `p${id}@x.kr`, status: "pending", expires_at: FUTURE,
  created_by: "u2", created_at: "2026-12-22T00:00:00Z", accepted_by: null, accepted_at: null, cancelled_by: null, cancelled_at: null, ...over,
});
const created: CreatedInvite = { id: 50, token, expires_at: "2026-12-24T03:00:00Z", target_email: "new@x.kr" };

const setInvites = (...invites: OfficerInvite[]) => vi.mocked(listOfficerInvites).mockResolvedValue({ invites, names });
const ctxAs = (userId = "u2", over: Partial<OrgContextValue> = {}) =>
  makeCtx({ userId, roles, myRoles: [president], years: [year(2, 2026), year(1, 2025, { status: "closed" })], year: year(2, 2026), ...over });
// The refresh cycle OfficersPanel owns
function Panel({ ctx, list, removed }: { ctx: OrgContextValue; list: Officer[]; removed: Set<string> | null }) {
  const [tick, setTick] = useState(0);
  const reload = () => {
    clearDbCache();
    setTick((n) => n + 1);
  };
  return <OfficerInvites ctx={ctx} officers={list} removed={removed} frozen={useFrozenYear(ctx, tick) !== null} tick={tick} reload={reload} />;
}
const mount = (ctx = ctxAs(), list: Officer[] = officers, removed: Set<string> | null = new Set()) =>
  render(<Panel ctx={ctx} list={list} removed={removed} />);
const THIS = "2026년도 임원 초대";
const NEXT = "다음 연도(2027년도) 임원 초대";
const region = (name: string) => within(screen.getByRole("region", { name }));
const ready = async (name = THIS) => {
  await waitFor(() => expect(region(name).queryByText("불러오는 중…")).toBeNull());
  return region(name);
};
const options = (name: string) => region(name).getAllByRole("option").slice(1).map((o) => o.textContent);
async function make(name = THIS, roleName = "서기", email = "new@x.kr") {
  const r = await ready(name);
  await userEvent.selectOptions(r.getByLabelText("역할"), roleName);
  await userEvent.type(r.getByLabelText("이메일"), email);
  await userEvent.click(r.getByRole("button", { name: "초대 링크 만들기" }));
}

beforeEach(() => {
  setInvites();
  vi.mocked(listOfficerInvites).mockClear();
  vi.mocked(listClosings).mockReset().mockResolvedValue({ closings: [], names });
  vi.mocked(listYearOfficers).mockReset().mockResolvedValue([officer(8, president, "전학회")]);
  vi.mocked(getYearInviteManager).mockReset().mockResolvedValue("u2");
  vi.mocked(createOfficerInvite).mockReset().mockResolvedValue(created);
  vi.mocked(cancelOfficerInvite).mockReset().mockResolvedValue();
  vi.mocked(prepareNextFiscalYear).mockReset().mockResolvedValue(3);
  vi.mocked(notify).mockReset();
  mountConfirm();
  localStorage.clear();
  sessionStorage.clear();
});

describe("이 연도 초대", () => {
  it("조직의 초대를 읽고, 임원이 있는 역할과 대기 초대가 있는 역할은 고를 수 없다", async () => {
    mount();
    const r = await ready();
    expect(listOfficerInvites).toHaveBeenCalledWith(1);
    expect(options(THIS)).toEqual(["서기"]);
    expect(r.getByText("보낸 초대가 없습니다.")).toBeInTheDocument();
    expect(r.getByText(/받는 사람은 이 이메일의 Google 계정이나 이미 만든 CampusFlow 계정으로 로그인해 수락합니다/)).toBeInTheDocument();
    expect(r.queryByText(/인계 대기/)).toBeNull();
    expect(r.getByRole("button", { name: "초대 링크 만들기" })).toBeDisabled();
    expect(listYearOfficers).not.toHaveBeenCalled();
  });

  it("회수된 임원의 역할은 다시 초대할 수 있다", async () => {
    mount(ctxAs(), [...officers, officer(3, clerk, "전서기", { status: "revoked" })]);
    await ready();
    expect(options(THIS)).toEqual(["서기"]);
  });

  it("만들면 링크를 한 번 보이고 입력을 비우며 목록을 다시 읽는다. 토큰은 알림·저장소에 남지 않는다", async () => {
    mount();
    await ready();
    setInvites(invite(50, { target_email: "new@x.kr" }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    await make(THIS, "서기", "  new@x.kr ");
    const r = region(THIS);
    expect(createOfficerInvite).toHaveBeenCalledWith(2, 4, "new@x.kr");
    expect(await r.findByText(url)).toBeInTheDocument();
    expect(r.getByText("서기 · new@x.kr · 2026-12-24 12:00까지")).toBeInTheDocument();
    expect(r.getByText(/지금만 볼 수 있습니다/)).toBeInTheDocument();
    // the last vacant role is now invited: the form goes, the link stays
    await waitFor(() => expect(r.getByText("초대할 수 있는 빈 역할이 없습니다.")).toBeInTheDocument());
    expect(r.getByText(url)).toBeInTheDocument();
    expect(r.getByRole("listitem")).not.toHaveTextContent(token);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(r.getByRole("button", { name: "링크 복사" }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith("링크를 복사했습니다."));
    expect(writeText).toHaveBeenCalledWith(url);
    expect(JSON.stringify(vi.mocked(notify).mock.calls)).not.toContain(token);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(token);
  });

  it("만든 뒤 입력이 비고, 복사에 실패하면 직접 복사하라고 한다", async () => {
    mount(ctxAs(), [officers[1]]);
    await make();
    const r = region(THIS);
    await r.findByText(url);
    expect(r.getByLabelText("이메일")).toHaveValue("");
    expect(r.getByLabelText("역할")).toHaveValue("");
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    fireEvent.click(r.getByRole("button", { name: "링크 복사" }));
    expect(await r.findByRole("alert")).toHaveTextContent("주소를 직접 선택해 복사해 주세요");
  });

  it("처리 중에는 버튼이 꺼져 한 번만 보낸다", async () => {
    vi.mocked(createOfficerInvite).mockReturnValue(new Promise(() => {}));
    mount();
    await make();
    const button = region(THIS).getByRole("button", { name: "처리 중…" });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form")!);
    expect(createOfficerInvite).toHaveBeenCalledTimes(1);
  });

  it("거부되면 DB 문구를 보이고 캐시를 비운 뒤 목록을 다시 읽는다", async () => {
    vi.mocked(createOfficerInvite).mockRejectedValue(new Error("이미 초대한 역할입니다"));
    mount();
    await ready();
    const load = vi.fn(() => Promise.resolve(1));
    await cached("officer_invites:1", load);
    await make();
    expect(await region(THIS).findByRole("alert")).toHaveTextContent("이미 초대한 역할입니다");
    await cached("officer_invites:1", load);
    expect(load).toHaveBeenCalledTimes(2); // a refused write does not clear the cache by itself
    await waitFor(() => expect(listOfficerInvites).toHaveBeenCalledTimes(2));
    expect(region(THIS).queryByText(url)).toBeNull();
    expect(region(THIS).getByLabelText("이메일")).toHaveValue("new@x.kr");
  });

  it("목록 읽기 실패는 오류와 다시 시도. 만든 뒤 목록이 실패해도 링크는 남는다", async () => {
    vi.mocked(listOfficerInvites).mockRejectedValueOnce(new Error("초대 목록을 불러오지 못했습니다."));
    mount();
    const r = region(THIS);
    expect(await r.findByRole("alert")).toHaveTextContent("초대 목록을 불러오지 못했습니다.");
    expect(r.queryByText("불러오는 중…")).toBeNull();
    await userEvent.click(r.getByRole("button", { name: "다시 시도" }));
    await r.findByText("보낸 초대가 없습니다.");
    vi.mocked(listOfficerInvites).mockRejectedValue(new Error("초대 목록을 불러오지 못했습니다."));
    await make();
    await r.findByRole("alert");
    expect(r.getByText(url)).toBeInTheDocument();
  });

  it("권한자가 아니면 폼이 없고 안내만, 남이 만든 초대는 취소할 수 없다", async () => {
    setInvites(invite(1));
    mount(ctxAs("u1", { myRoles: [] }));
    const r = await ready();
    expect(r.getByText("초대는 학회장(공석이면 부학회장)만 만들 수 있습니다.")).toBeInTheDocument();
    expect(r.queryByLabelText("이메일")).toBeNull();
    expect(r.getByText("대기 중")).toBeInTheDocument();
    expect(r.queryByRole("button", { name: "초대 취소" })).toBeNull();
  });

  it("발급자는 권한을 잃어도 자기 초대를 취소할 수 있고, 그 초대는 무효로 보인다", async () => {
    setInvites(invite(1, { created_by: "u1" }));
    mount(ctxAs("u1"));
    const r = await ready();
    expect(r.getByText("무효")).toBeInTheDocument();
    expect(r.getByText(/권한이 바뀌어 쓸 수 없습니다/)).toBeInTheDocument();
    expect(r.getByRole("button", { name: "초대 취소" })).toBeInTheDocument();
  });

  it("상태별 배지·이름·시각, 취소 버튼은 대기·무효에만", async () => {
    setInvites(
      invite(5),
      invite(4, { created_by: "u1", role_id: 1 }),
      invite(3, { expires_at: "2020-01-01T00:00:00Z" }),
      invite(2, { status: "accepted", accepted_by: "u7", accepted_at: "2026-12-22T01:00:00Z" }),
      invite(1, { status: "cancelled", cancelled_by: "u1", cancelled_at: "2026-12-22T02:00:00Z" }),
    );
    mount();
    const r = await ready();
    const items = r.getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("span")!.textContent)).toEqual(["대기 중", "무효", "만료", "수락", "취소"]);
    expect(items[0]).toHaveTextContent("서기");
    expect(items[0]).toHaveTextContent("p5@x.kr");
    expect(items[0]).toHaveTextContent("이학회 · 2026-12-22 09:00 보냄 · 2099-01-01 09:00까지");
    expect(items[1]).toHaveTextContent("총무");
    expect(items[2]).toHaveTextContent("2020-01-01 09:00 만료");
    expect(items[3]).toHaveTextContent("박수락 · 2026-12-22 10:00 수락");
    expect(items[4]).toHaveTextContent("김총무 · 2026-12-22 11:00 취소");
    expect(items.map((li) => within(li).queryByRole("button", { name: "초대 취소" }) != null)).toEqual([true, true, false, false, false]);
  });

  it("취소: 확인 뒤 부르고, 그 초대의 링크를 지우고, 목록을 다시 읽는다", async () => {
    mount(ctxAs(), [officers[1]]);
    await ready();
    setInvites(invite(50), invite(9, { role_id: 1 }));
    await make();
    const r = region(THIS);
    await r.findByText(url);
    await waitFor(() => expect(r.getAllByRole("listitem")).toHaveLength(2));
    const cancel = (n: number) => within(r.getAllByRole("listitem")[n]).getByRole("button", { name: "초대 취소" });
    await userEvent.click(cancel(0));
    expect(await answer("닫기")).toBe("초대를 취소할까요?\n서기 · p50@x.kr\n\n보낸 링크는 더 이상 쓸 수 없습니다.");
    expect(cancelOfficerInvite).not.toHaveBeenCalled();
    await userEvent.click(cancel(1)); // another invite: the link stays
    await answer("초대 취소");
    await waitFor(() => expect(cancelOfficerInvite).toHaveBeenLastCalledWith(9));
    expect(r.getByText(url)).toBeInTheDocument();
    const reads = vi.mocked(listOfficerInvites).mock.calls.length;
    await userEvent.click(cancel(0));
    await answer("초대 취소");
    await waitFor(() => expect(r.queryByText(url)).toBeNull());
    expect(cancelOfficerInvite).toHaveBeenLastCalledWith(50);
    expect(notify).toHaveBeenCalledWith("초대를 취소했습니다.");
    await waitFor(() => expect(listOfficerInvites).toHaveBeenCalledTimes(reads + 1));
  });

  it("취소 실패는 DB 문구를 보이고 목록을 다시 읽는다", async () => {
    setInvites(invite(1));
    vi.mocked(cancelOfficerInvite).mockRejectedValue(new Error("이미 수락된 초대입니다"));
    mount();
    await userEvent.click((await ready()).getByRole("button", { name: "초대 취소" }));
    await answer("초대 취소");
    expect(await region(THIS).findByRole("alert")).toHaveTextContent("이미 수락된 초대입니다");
    await waitFor(() => expect(listOfficerInvites).toHaveBeenCalledTimes(2));
  });

  it("마감 요청 중에는 폼 대신 안내, 취소는 되고 다음 연도 초대는 그대로", async () => {
    setInvites(invite(1));
    vi.mocked(listClosings).mockResolvedValue({ closings: [{ status: "requested" } as never], names });
    mount();
    const r = region(THIS);
    expect(await r.findByText("마감 요청 중에는 이 연도의 임원을 초대할 수 없습니다.")).toBeInTheDocument();
    expect(r.queryByLabelText("이메일")).toBeNull();
    expect(r.getByRole("button", { name: "초대 취소" })).toBeInTheDocument();
    expect(region(NEXT).getByLabelText("이메일")).toBeInTheDocument();
  });

  it("두 자리가 비면 앞 연도 임원이 관리하고, 읽기 전에는 무효라고 하지 않는다", async () => {
    let answer!: (v: Officer[]) => void;
    vi.mocked(listYearOfficers).mockReturnValue(new Promise((r) => (answer = r)));
    setInvites(invite(1, { created_by: "u8" }));
    const ctx = ctxAs("u8");
    mount(ctx, [officers[0]]);
    await act(async () => {});
    expect(listYearOfficers).toHaveBeenCalledWith(1, ctx.roles);
    expect(region(THIS).getByText("불러오는 중…")).toBeInTheDocument();
    expect(region(THIS).queryByRole("listitem")).toBeNull();
    await act(async () => answer([officer(8, president, "전학회")]));
    expect(region(THIS).getByText("대기 중")).toBeInTheDocument();
    expect(region(THIS).getByLabelText("이메일")).toBeInTheDocument();
  });

  it("앞 연도 임원을 읽지 못하면 오류와 다시 시도", async () => {
    vi.mocked(listYearOfficers).mockRejectedValueOnce(new Error("임원 목록을 불러오지 못했습니다."));
    mount(ctxAs("u8"), []);
    const r = region(THIS);
    expect(await r.findByRole("alert")).toHaveTextContent("임원 목록을 불러오지 못했습니다.");
    expect(r.queryByText(/초대는 학회장/)).toBeNull();
    await userEvent.click(r.getByRole("button", { name: "다시 시도" }));
    expect(await r.findByLabelText("이메일")).toBeInTheDocument();
  });

  it("앞 연도 학회장이 이 연도에서 해임됐으면 그 초대는 무효이고, 앞 연도 부학회장이 관리한다", async () => {
    const vice = role(3, "부학회장", { can_proxy_approve: true });
    vi.mocked(listYearOfficers).mockResolvedValue([officer(8, president, "전학회"), officer(9, vice, "전부")]);
    setInvites(invite(1, { created_by: "u8" }));
    const { unmount } = mount(ctxAs("u9"), [officers[0]], new Set(["u8"]));
    const r = await ready();
    expect(r.getByText("무효")).toBeInTheDocument();
    expect(r.getByLabelText("이메일")).toBeInTheDocument();
    unmount();
    mount(ctxAs("u8"), [officers[0]], new Set(["u8"]));
    expect((await ready()).queryByLabelText("이메일")).toBeNull();
  });

  it("해임 기록을 읽지 못하면 앞 연도가 대신하는 동안에만 판정을 미루고 이유를 보인다", async () => {
    setInvites(invite(1, { created_by: "u8" }));
    const { unmount } = mount(ctxAs("u8"), [officers[0]], null);
    expect(await region(THIS).findByRole("alert")).toHaveTextContent("해임 기록을 읽지 못해");
    expect(region(THIS).queryByText("무효")).toBeNull();
    expect(region(THIS).queryByText("대기 중")).toBeNull();
    expect(region(THIS).queryByLabelText("이메일")).toBeNull();
    unmount();
    // this year's own 학회장 does not depend on it
    setInvites(invite(1));
    mount(ctxAs(), officers, null);
    const r = await ready();
    expect(r.getByText("대기 중")).toBeInTheDocument();
    expect(r.queryByRole("alert")).toBeNull();
  });

  it("인계 대기 연도는 앞 연도 임원이 관리하고 다음 연도 구역은 없다", async () => {
    mount(ctxAs("u8", { year: year(3, 2027, { status: "pending" }), years: [year(3, 2027, { status: "pending" }), year(2, 2026)] }), []);
    const name = "2027년도 임원 초대";
    await ready(name);
    expect(listYearOfficers).toHaveBeenCalledWith(2, expect.anything());
    expect(region(name).getByLabelText("이메일")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /다음 연도/ })).toBeNull();
  });

  it("앞 연도가 인계 대기이거나 없으면 읽지 않고 권한자 없음", async () => {
    mount(ctxAs("u8", { years: [year(2, 2026), year(1, 2025, { status: "pending" })] }), []);
    expect((await ready()).getByText(/초대는 학회장/)).toBeInTheDocument();
    expect(listYearOfficers).not.toHaveBeenCalled();
  });
});

describe("다음 연도 초대", () => {
  it("화면을 열기만 하면 다음 연도를 준비하지 않고, 만들 때 준비 → 만들기 순서로 부른다", async () => {
    mount();
    const r = await ready(NEXT);
    expect(prepareNextFiscalYear).not.toHaveBeenCalled();
    expect(r.getByText(/‘인계 대기’ 상태로 함께 준비합니다/)).toBeInTheDocument();
    expect(r.queryByText(/이미 열려 있으면/)).toBeNull();
    expect(options(NEXT)).toEqual(["총무", "학회장", "서기"]); // held roles of this year stay on offer
    await make(NEXT, "총무");
    await waitFor(() => expect(createOfficerInvite).toHaveBeenCalledWith(3, 1, "new@x.kr"));
    expect(prepareNextFiscalYear).toHaveBeenCalledWith(1);
    expect(vi.mocked(prepareNextFiscalYear).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(createOfficerInvite).mock.invocationCallOrder[0]);
    expect(await region(NEXT).findByText(url)).toBeInTheDocument();
    expect(region(THIS).queryByText(url)).toBeNull();
  });

  it("초대 행에서 번호를 알면 준비하지 않는다. 대기 역할은 빼고, 수락된 역할은 표시만 한다", async () => {
    setInvites(invite(1, { fiscal_year_id: 7, role_id: 4 }), invite(2, { fiscal_year_id: 7, role_id: 2, status: "accepted" }), invite(3, { role_id: 1 }));
    mount();
    const r = await ready(NEXT);
    expect(options(NEXT)).toEqual(["총무", "학회장 (수락한 사람 있음)"]);
    expect(r.getAllByRole("listitem")).toHaveLength(2);
    expect(region(THIS).getAllByRole("listitem")).toHaveLength(1);
    await make(NEXT, "총무");
    await waitFor(() => expect(createOfficerInvite).toHaveBeenCalledWith(7, 1, "new@x.kr"));
    expect(prepareNextFiscalYear).not.toHaveBeenCalled();
    expect(region(NEXT).getByText(url).parentElement).toHaveTextContent("총무 ·");
  });

  it("다음 연도가 아직 없으면 관리자를 묻지 않고, 이 연도의 학회장 자리가 초대한다", async () => {
    setInvites(invite(1)); // this year's own invite does not name the next year
    mount();
    expect((await ready(NEXT)).getByLabelText("이메일")).toBeInTheDocument();
    expect(getYearInviteManager).not.toHaveBeenCalled();
  });

  describe("다음 연도 번호를 알면 DB가 알려 주는 관리자를 따른다", () => {
    const vice = role(3, "부학회장", { can_proxy_approve: true });
    const team = [...officers, officer(9, vice, "전부회")];
    const byBoth = () => setInvites(invite(2, { fiscal_year_id: 7, created_by: "u9" }), invite(1, { fiscal_year_id: 7, role_id: 1 }));
    const badges = () => region(NEXT).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent);

    it("이 연도 학회장이 다음 연도에서 해임됐으면 부학회장에게 폼이 있고 그 초대가 유효하다", async () => {
      byBoth();
      vi.mocked(getYearInviteManager).mockResolvedValue("u9");
      mount(ctxAs("u9"), team);
      const r = await ready(NEXT);
      expect(getYearInviteManager).toHaveBeenCalledWith(7);
      expect(r.getByLabelText("이메일")).toBeInTheDocument();
      expect(badges()).toEqual(["대기 중", "무효"]);
      expect(r.getAllByRole("button", { name: "초대 취소" })).toHaveLength(2);
      // this year is still the 학회장's
      expect(region(THIS).queryByLabelText("이메일")).toBeNull();
    });

    it("해임된 학회장에게는 폼이 없고 이유를 알 수 있으며, 자기 초대만 취소할 수 있다", async () => {
      byBoth();
      vi.mocked(getYearInviteManager).mockResolvedValue("u9");
      mount(ctxAs("u2"), team);
      const r = await ready(NEXT);
      expect(r.queryByLabelText("이메일")).toBeNull();
      expect(r.getByText("초대는 학회장(공석이거나 다음 연도에서 해임됐으면 부학회장)만 만들 수 있습니다.")).toBeInTheDocument();
      expect(badges()).toEqual(["대기 중", "무효"]);
      const [byVice, own] = r.getAllByRole("listitem");
      expect(within(byVice).queryByRole("button")).toBeNull();
      expect(within(own).getByRole("button", { name: "초대 취소" })).toBeInTheDocument();
      expect(region(THIS).getByLabelText("이메일")).toBeInTheDocument();
    });

    it("관리할 사람이 없으면(null) 아무에게도 폼이 없다", async () => {
      byBoth();
      vi.mocked(getYearInviteManager).mockResolvedValue(null);
      mount(ctxAs("u2"), team);
      expect((await ready(NEXT)).queryByLabelText("이메일")).toBeNull();
      expect(badges()).toEqual(["무효", "무효"]);
    });

    it("답을 받기 전에는 폼도 배지도 보이지 않는다", async () => {
      let answer!: (id: string | null) => void;
      vi.mocked(getYearInviteManager).mockReturnValue(new Promise((r) => (answer = r)));
      byBoth();
      mount(ctxAs("u2"), team);
      await ready(THIS);
      const r = region(NEXT);
      expect(r.getByText("불러오는 중…")).toBeInTheDocument();
      expect(r.queryByRole("listitem")).toBeNull();
      expect(r.queryByLabelText("이메일")).toBeNull();
      await act(async () => answer("u2"));
      expect(badges()).toEqual(["무효", "대기 중"]);
      expect(r.getByLabelText("이메일")).toBeInTheDocument();
    });

    it("읽지 못하면 권한 없음으로 단정하지 않고, 다음 연도 구역에만 오류와 다시 시도", async () => {
      byBoth();
      vi.mocked(getYearInviteManager).mockRejectedValueOnce(new Error("초대 권한을 확인하지 못했습니다."));
      mount(ctxAs("u2"), team);
      const r = region(NEXT);
      expect(await r.findByRole("alert")).toHaveTextContent("초대 권한을 확인하지 못했습니다.");
      expect(r.queryByText("불러오는 중…")).toBeNull();
      expect(r.queryByText(/초대는 학회장/)).toBeNull();
      expect(r.queryByRole("listitem")).toBeNull();
      expect(region(THIS).queryByRole("alert")).toBeNull();
      expect(region(THIS).getByLabelText("이메일")).toBeInTheDocument();
      await userEvent.click(r.getByRole("button", { name: "다시 시도" }));
      expect(await r.findByLabelText("이메일")).toBeInTheDocument();
      expect(r.queryByRole("alert")).toBeNull();
    });

    it("첫 초대로 다음 연도 번호가 생기면 그때 묻고, 한 번만 보이는 링크는 그대로 있다", async () => {
      let answer!: (id: string | null) => void;
      vi.mocked(getYearInviteManager).mockReturnValue(new Promise((r) => (answer = r)));
      mount();
      await ready(NEXT);
      setInvites(invite(50, { fiscal_year_id: 3, role_id: 1 }));
      await make(NEXT, "총무");
      const r = region(NEXT);
      expect(await r.findByText("불러오는 중…")).toBeInTheDocument();
      expect(getYearInviteManager).toHaveBeenCalledExactlyOnceWith(3);
      expect(r.getByText(url)).toBeInTheDocument();
      await act(async () => answer("u2"));
      expect(r.getByText("대기 중")).toBeInTheDocument();
      expect(r.getByText(url)).toBeInTheDocument();
    });

    it("새로고침하면 다시 묻고, 그동안 앞의 답을 지우지 않는다", async () => {
      byBoth();
      mount(ctxAs("u2"), team);
      expect((await ready(NEXT)).getByLabelText("이메일")).toBeInTheDocument();
      let reply!: (id: string | null) => void;
      vi.mocked(getYearInviteManager).mockReturnValue(new Promise((r) => (reply = r)));
      await userEvent.click(within(region(NEXT).getAllByRole("listitem")[1]).getByRole("button", { name: "초대 취소" }));
      await answer("초대 취소");
      await waitFor(() => expect(getYearInviteManager).toHaveBeenCalledTimes(2));
      expect(region(NEXT).getByLabelText("이메일")).toBeInTheDocument();
      await act(async () => reply("u9")); // removed in the meantime
      expect(region(NEXT).queryByLabelText("이메일")).toBeNull();
      expect(badges()).toEqual(["대기 중", "무효"]);
    });

    it.each([
      ["답", (late: { ok(id: string): void; fail(e: Error): void }) => late.ok("u2")],
      ["오류", (late: { ok(id: string): void; fail(e: Error): void }) => late.fail(new Error("끊김"))],
    ])("새로고침 전에 물은 것의 %s이 늦게 와도 새 답을 덮지 않는다", async (_, arrive) => {
      let late!: { ok(id: string): void; fail(e: Error): void };
      vi.mocked(getYearInviteManager)
        .mockReturnValueOnce(new Promise((ok, fail) => (late = { ok, fail })))
        .mockResolvedValue("u9");
      setInvites(invite(2, { fiscal_year_id: 7, created_by: "u9" }), invite(1));
      mount(ctxAs("u2"), team);
      await userEvent.click((await ready(THIS)).getByRole("button", { name: "초대 취소" }));
      await answer("초대 취소"); // reads everything again
      expect((await ready(NEXT)).queryByLabelText("이메일")).toBeNull();
      await act(async () => arrive(late));
      expect(region(NEXT).queryByLabelText("이메일")).toBeNull();
      expect(region(NEXT).queryByRole("alert")).toBeNull();
      expect(badges()).toEqual(["대기 중"]);
    });

    it("초대 목록을 읽지 못하면 다음 연도 구역도 이유를 보인다", async () => {
      vi.mocked(listOfficerInvites).mockRejectedValueOnce(new Error("초대 목록을 불러오지 못했습니다."));
      mount(ctxAs("u2"), team);
      expect(await region(NEXT).findByRole("alert")).toHaveTextContent("초대 목록을 불러오지 못했습니다.");
      expect(getYearInviteManager).not.toHaveBeenCalled();
    });

    it("다음 연도 구역이 없으면 묻지 않는다", async () => {
      byBoth();
      mount(ctxAs("u5", { myRoles: [] }), team);
      await ready();
      expect(getYearInviteManager).not.toHaveBeenCalled();
    });
  });

  it("두 구역의 입력은 따로", async () => {
    mount();
    await ready();
    await userEvent.type(region(NEXT).getByLabelText("이메일"), "n@x.kr");
    expect(region(THIS).getByLabelText("이메일")).toHaveValue("");
  });

  it("권한자는 이 연도의 학회장 자리이고, 다른 사람은 폼이 없다", async () => {
    mount(ctxAs("u1"));
    const r = await ready(NEXT);
    expect(r.getByText(/초대는 학회장/)).toBeInTheDocument();
    expect(r.queryByLabelText("이메일")).toBeNull();
  });

  it("초대하는 자리는 조직이 정한 역할 이름으로 부른다", async () => {
    const { unmount } = mount(ctxAs("u1", { roles: OWN_TITLES }));
    expect((await ready()).getByText("초대는 회장(공석이면 부회장)만 만들 수 있습니다.")).toBeInTheDocument();
    expect((await ready(NEXT)).getByText("초대는 회장(공석이거나 다음 연도에서 해임됐으면 부회장)만 만들 수 있습니다.")).toBeInTheDocument();
    unmount();
    mount(ctxAs("u2", { roles: OWN_TITLES, year: year(2, 2026, { status: "closed" }) }));
    expect((await ready(NEXT)).getByText(/초대는 그 연도의 회장만 할 수 있습니다/)).toBeInTheDocument();
  });

  it("마감된 연도: 이 연도 구역은 없고 다음 연도 안내가 더 있다", async () => {
    mount(ctxAs("u2", { year: year(2, 2026, { status: "closed" }) }));
    const r = await ready(NEXT);
    expect(screen.queryByRole("region", { name: THIS })).toBeNull();
    expect(r.getByText(/다음 연도가 이미 열려 있으면 초대는 그 연도의 학회장만 할 수 있습니다/)).toBeInTheDocument();
    expect(r.getByLabelText("이메일")).toBeInTheDocument();
  });

  it.each([
    ["내 역할이 없으면", { myRoles: [] }],
    ["다음 연도가 이미 열려 있으면", { years: [year(9, 2027), year(2, 2026)] }],
    ["다음 연도가 마감됐으면", { years: [year(9, 2027, { status: "closed" }), year(2, 2026)] }],
  ])("%s 다음 연도 구역이 없다", async (_, over) => {
    mount(ctxAs("u2", over));
    await ready();
    expect(screen.queryByRole("region", { name: NEXT })).toBeNull();
  });

  it("사이 연도가 비어 있는 옛 연도에서는 다음 연도 구역이 없다(그 초대는 더 뒤 연도의 것이다)", async () => {
    setInvites(invite(1, { fiscal_year_id: 7 }));
    const old = year(1, 2024, { status: "closed" });
    mount(ctxAs("u2", { year: old, years: [year(2, 2026), old] }));
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("읽을 수 있는 인계 대기 연도가 있으면 그 번호를 쓴다", async () => {
    mount(ctxAs("u2", { years: [year(9, 2027, { status: "pending" }), year(2, 2026)] }));
    await make(NEXT, "총무");
    await waitFor(() => expect(createOfficerInvite).toHaveBeenCalledWith(9, 1, "new@x.kr"));
    expect(prepareNextFiscalYear).not.toHaveBeenCalled();
  });
});
