import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached } from "../../lib/db/cache";
import { listClosings } from "../../lib/db/closing";
import { loadWarningCounts } from "../../lib/db/ledger";
import {
  approveMembershipRemoval, cancelMembershipRemoval, createOfficerInvite, listMembershipRemovals, listOfficerInvites, requestMembershipRemoval, resignMembership,
} from "../../lib/db/officers";
import { listYearOfficers } from "../../lib/db/org";
import { answer, mountConfirm, moveAway } from "../../test/confirm";
import { makeCtx, officer, role, year } from "../../test/orgFixtures";
import type { FiscalYearClosing } from "../../types/closing";
import type { MembershipRemoval, OfficerInvite } from "../../types/officers";
import type { Officer, OrgContextValue } from "../../types/org";
import OfficersPanel from "../OfficersPanel";
import { notify } from "../Toast";

vi.mock("../../lib/db/org");
vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/officers");
vi.mock("../Toast");

const r = role(1, "총무");
beforeEach(() => {
  vi.mocked(listYearOfficers).mockReset();
  vi.mocked(listClosings).mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(listOfficerInvites).mockReset().mockResolvedValue({ invites: [], names: new Map() });
  vi.mocked(listMembershipRemovals).mockReset().mockResolvedValue({ removals: [], names: new Map() });
  for (const f of [resignMembership, cancelMembershipRemoval, approveMembershipRemoval]) vi.mocked(f).mockReset().mockResolvedValue();
  vi.mocked(requestMembershipRemoval).mockReset().mockResolvedValue(9);
  vi.mocked(notify).mockReset();
  mountConfirm();
  vi.mocked(loadWarningCounts).mockReset().mockResolvedValue(new Map());
});

describe("OfficersPanel", () => {
  it("활성 임원과 회수 이력을 나누어 보여주고 이름이 없으면 폴백한다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([
      officer(1, r, "김총무"),
      officer(2, role(2, "학회장"), null, { appointed_via: "consent" }),
      officer(3, r, null, { status: "revoked", revoked_at: "2026-05-02T00:00:00Z", revoked_reason: "사임" }),
    ]);
    render(<OfficersPanel ctx={makeCtx()} />);
    expect(await screen.findByText("김총무")).toBeInTheDocument();
    expect(screen.getByText("운영자")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "초대 수락" })).toBeInTheDocument();
    const history = within(screen.getByRole("table", { name: "회수 이력" }));
    expect(history.getByText("2026-05-02")).toBeInTheDocument();
    expect(history.getByText("사임")).toBeInTheDocument();
    expect(history.getByText("이름 미등록")).toBeInTheDocument();
    expect(screen.getAllByText("이름 미등록")).toHaveLength(2);
  });

  it("활성 임원별 지연 경고 수를 보여주고 조회 실패해도 표는 유지한다", async () => {
    vi.mocked(listYearOfficers).mockResolvedValue([officer(1, r, "김총무"), officer(2, role(2, "학회장"), "이학회")]);
    vi.mocked(loadWarningCounts).mockResolvedValue(new Map([[1, 3]]));
    const { unmount } = render(<OfficersPanel ctx={makeCtx()} />);
    const row = async (n: string) => (await screen.findByText(n)).closest("tr") as HTMLElement;
    await waitFor(async () => expect(within(await row("김총무")).getByText("3")).toBeInTheDocument());
    expect(within(await row("이학회")).getByText("0")).toBeInTheDocument();
    expect(loadWarningCounts).toHaveBeenCalledWith([1, 2]);
    unmount();

    vi.mocked(loadWarningCounts).mockImplementation(() => Promise.reject(new Error("boom")));
    render(<OfficersPanel ctx={makeCtx()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("지연 경고를 불러오지 못했습니다.");
    expect(screen.getByText("김총무")).toBeInTheDocument();
  });

  it("임원 표 아래에 초대 구역을 선택한 연도의 임원과 함께 둔다", async () => {
    const president = role(2, "학회장", { can_approve: true });
    vi.mocked(listYearOfficers).mockResolvedValue([officer(1, president, "이학회")]);
    render(<OfficersPanel ctx={makeCtx({ roles: [r, president] })} />);
    const section = within(await screen.findByRole("region", { name: "2026년도 임원 초대" }));
    // u1 holds the president seat: the form is offered, without the role that is taken
    await section.findByLabelText("이메일");
    expect(section.queryByRole("option", { name: "학회장" })).toBeNull();
    expect(listOfficerInvites).toHaveBeenCalledWith(1);
  });

  it("조회 실패 시 한국어 오류를 보여준다", async () => {
    vi.mocked(listYearOfficers).mockImplementation(() => Promise.reject(new Error("boom")));
    render(<OfficersPanel ctx={makeCtx()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("임원 목록을 불러오지 못했습니다.");
  });

  it("연도가 바뀌면 다시 조회하고 늦은 응답은 무시한다", async () => {
    let late!: (v: ReturnType<typeof officer>[]) => void;
    vi.mocked(listYearOfficers)
      .mockImplementationOnce(() => new Promise((res) => (late = res)))
      .mockResolvedValueOnce([officer(2, r, "새임원")]);
    const ctx = makeCtx();
    const { rerender } = render(<OfficersPanel ctx={ctx} />);
    rerender(<OfficersPanel ctx={{ ...ctx, year: year(1, 2025) }} />);
    expect(await screen.findByText("새임원")).toBeInTheDocument();
    late([officer(1, r, "옛임원")]);
    await Promise.resolve();
    expect(screen.queryByText("옛임원")).toBeNull();
    expect(listYearOfficers).toHaveBeenLastCalledWith(1, ctx.roles);
  });
});

describe("사직과 해임", () => {
  const treasurer = role(1, "총무", { can_confirm: true });
  const president = role(2, "학회장", { can_approve: true });
  const vice = role(3, "부학회장", { can_proxy_approve: true });
  const clerk = role(4, "서기");
  const roles = [treasurer, president, vice, clerk];
  // u4 holds 총무 (4) and 서기 (5)
  const people = [officer(2, president, "이학회"), officer(3, vice, "최부회"), officer(4, treasurer, "김총무"), officer(5, clerk, "김총무", { user_id: "u4" })];
  const names = new Map([["u2", "이학회"], ["u3", "최부회"], ["u4", "김총무"], ["u8", "전학회"], ["u9", "전부회"]]);
  const removal = (over: Partial<MembershipRemoval> = {}): MembershipRemoval => ({
    id: 7, org_id: 1, fiscal_year_id: 2, target_membership_id: 4, target_user_id: "u4", reason: "회의 불참", status: "requested",
    requested_by: "u2", requested_at: "2026-12-23T03:00:00Z", approved_by: null, approved_at: null, cancelled_by: null, cancelled_at: null, ...over,
  });
  const ctxAs = (userId: string, over: Partial<OrgContextValue> = {}) =>
    makeCtx({ userId, roles, years: [year(2, 2026), year(1, 2025, { status: "closed" })], year: year(2, 2026), ...over });
  const setOfficers = (...list: Officer[]) => vi.mocked(listYearOfficers).mockResolvedValue(list);
  const setRemovals = (...removals: MembershipRemoval[]) => vi.mocked(listMembershipRemovals).mockResolvedValue({ removals, names });
  const freeze = () => vi.mocked(listClosings).mockResolvedValue({ closings: [{ status: "requested" } as FiscalYearClosing], names });
  const gone = (o: Officer) => ({ ...o, membership: { ...o.membership, status: "revoked" as const } });
  const mount = async (ctx: OrgContextValue) => {
    const view = render(<OfficersPanel ctx={ctx} />);
    await screen.findByRole("region", { name: "임원" });
    return view;
  };
  const button = (name: string) => screen.queryByRole("button", { name });
  const write = async (open: string, reason: string, send: string) => {
    await userEvent.click(button(open)!);
    fireEvent.change(screen.getByLabelText("사유"), { target: { value: reason } });
    await userEvent.click(button(send)!);
    return answer(send); // the button of the question has the same name
  };
  beforeEach(() => {
    setOfficers(...people);
    setRemovals();
  });

  it("내 자리마다 사직, 다른 사람의 자리마다 해임 요청. 임원이 아니면 아무것도 없다", async () => {
    const { unmount } = await mount(ctxAs("u4"));
    for (const b of ["총무 사직", "서기 사직", "이학회 학회장 해임 요청", "최부회 부학회장 해임 요청"]) expect(button(b), b).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /해임 요청$/ })).toHaveLength(2);
    unmount();
    await mount(ctxAs("u77"));
    expect(screen.queryAllByRole("button", { name: /사직|해임/ })).toHaveLength(0);
    expect(screen.queryByText("사직·해임")).toBeNull();
  });

  it("사직: 안내와 글자 수, 확인 뒤 다듬은 사유를 보내고 내 권한과 목록을 다시 읽는다", async () => {
    const ctx = ctxAs("u4");
    await mount(ctx);
    await userEvent.click(button("서기 사직")!);
    const form = within(screen.getByRole("form", { name: "서기 사직" }));
    expect(form.getByText("사유는 지워지지 않고 이후 연도 임원도 읽습니다. 사직하면 해당 역할 권한이 즉시 회수됩니다.")).toBeInTheDocument();
    expect(form.getByText("0/500자")).toBeInTheDocument();
    const send = form.getByRole("button", { name: "사직하기" });
    for (const [text, ok] of [["  ", false], ["가".repeat(501), false], ["가".repeat(500), true]] as const) {
      fireEvent.change(form.getByLabelText("사유"), { target: { value: text } });
      expect((send as HTMLButtonElement).disabled, text.slice(0, 3)).toBe(!ok);
    }
    await userEvent.click(send);
    await answer("취소");
    expect(resignMembership).not.toHaveBeenCalled();

    fireEvent.change(form.getByLabelText("사유"), { target: { value: "  휴학  " } });
    setOfficers(...people.slice(0, 3));
    await userEvent.click(send);
    expect(await answer("사직하기")).toBe("서기 자리에서 사직할까요?\n2026년도 서기 권한이 즉시 회수되며 되돌릴 수 없습니다.\n\n사유: 휴학");
    expect(resignMembership).toHaveBeenCalledExactlyOnceWith(5, "휴학");
    await waitFor(() => expect(button("서기 사직")).toBeNull());
    expect(ctx.reload).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("서기 자리에서 사직했습니다.");
    expect(screen.queryByRole("form", { name: "서기 사직" })).toBeNull();
    expect(listMembershipRemovals).toHaveBeenCalledTimes(2);
    expect(listOfficerInvites).toHaveBeenCalledTimes(2);
    expect(listClosings).toHaveBeenCalledTimes(2);
  });

  it("묻는 중에 연도가 바뀌면 사직하지 않는다", async () => {
    const ctx = ctxAs("u4");
    const { rerender } = await mount(ctx);
    await userEvent.click(button("서기 사직")!);
    fireEvent.change(screen.getByLabelText("사유"), { target: { value: "휴학" } });
    await userEvent.click(button("사직하기")!);
    await screen.findByRole("alertdialog");
    rerender(<OfficersPanel ctx={{ ...ctx, year: ctx.years[1] }} />);
    moveAway();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await act(async () => {});
    expect(resignMembership).not.toHaveBeenCalled();
  });

  it("거부되면 DB 문구를 보이고 쓰던 사유를 남기며, 캐시를 비우고 다시 읽는다", async () => {
    vi.mocked(resignMembership).mockRejectedValue(new Error("마지막 남은 임원은 사직할 수 없습니다. 다른 임원이 먼저 들어와야 합니다"));
    const ctx = ctxAs("u4");
    await mount(ctx);
    const load = vi.fn(() => Promise.resolve(1));
    await cached("k", load);
    await write("총무 사직", "휴학", "사직하기");
    expect(await screen.findByRole("alert")).toHaveTextContent("마지막 남은 임원은 사직할 수 없습니다");
    expect(screen.getByLabelText("사유")).toHaveValue("휴학");
    await waitFor(() => expect(listMembershipRemovals).toHaveBeenCalledTimes(2));
    await cached("k", load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(ctx.reload).toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("해임 요청: 안내, 확인, 보낸 뒤에는 그 자리에 다시 요청할 수 없다", async () => {
    await mount(ctxAs("u2"));
    await userEvent.click(button("김총무 총무 해임 요청")!);
    expect(screen.getByText("해임 사유는 지워지지 않고 이후 연도 임원도 읽습니다. 다른 임원 1명이 승인해야 확정됩니다.")).toBeInTheDocument();
    setRemovals(removal());
    expect(await write("김총무 총무 해임 요청", " 회의 불참 ", "해임 요청하기")).toBe(
      "김총무님의 해임을 요청할까요?\n총무 자리의 해임은 다른 임원 1명이 승인하면 확정됩니다.\n\n사유: 회의 불참",
    );
    expect(requestMembershipRemoval).toHaveBeenCalledExactlyOnceWith(4, "회의 불참");
    const list = within(await screen.findByRole("region", { name: "진행 중인 해임 요청" }));
    expect(list.getByText("김총무 · 총무")).toBeInTheDocument();
    expect(list.getByText("회의 불참")).toBeInTheDocument();
    expect(list.getByText("이학회 · 2026-12-23 12:00 요청")).toBeInTheDocument();
    expect(screen.getAllByText("해임 요청 진행 중")).toHaveLength(1);
    expect(button("김총무 총무 해임 요청")).toBeNull();
    expect(button("김총무 서기 해임 요청")).toBeInTheDocument();
  });

  it("긴 사유는 확인 창에서 줄인다", async () => {
    await mount(ctxAs("u2"));
    expect(await write("김총무 총무 해임 요청", "가".repeat(300), "해임 요청하기")).toMatch(new RegExp(`사유: 가{100}…$`));
    expect(requestMembershipRemoval).toHaveBeenCalledWith(4, "가".repeat(300));
  });

  it("진행 중인 요청: 제3자만 승인, 요청자만 철회, 대상자는 다른 자리가 있어도 둘 다 못 한다", async () => {
    setRemovals(removal());
    for (const [who, canApprove, canWithdraw] of [["u2", false, true], ["u3", true, false], ["u4", false, false], ["u77", false, false]] as const) {
      const { unmount } = await mount(ctxAs(who));
      await screen.findByRole("region", { name: "진행 중인 해임 요청" });
      expect(!!button("해임 승인"), who).toBe(canApprove);
      expect(!!button("요청 철회"), who).toBe(canWithdraw);
      unmount();
    }
  });

  it("승인: 누구의 어느 자리인지 확인하고 보낸 뒤 목록과 이력이 바뀐다", async () => {
    setRemovals(removal());
    await mount(ctxAs("u3"));
    await screen.findByRole("button", { name: "해임 승인" });
    await userEvent.click(button("해임 승인")!);
    await answer("취소");
    expect(approveMembershipRemoval).not.toHaveBeenCalled();
    setOfficers(people[0], people[1], people[3], gone(people[2]));
    setRemovals(removal({ status: "approved", approved_by: "u3", approved_at: "2026-12-23T04:00:00Z" }));
    await userEvent.click(button("해임 승인")!);
    expect(await answer("해임 승인")).toBe("김총무님의 해임을 승인할까요?\n승인하면 총무 권한이 즉시 회수되며 되돌릴 수 없습니다.");
    expect(approveMembershipRemoval).toHaveBeenCalledExactlyOnceWith(7);
    const history = within(await screen.findByRole("region", { name: "해임 요청 이력" }));
    expect(history.getByText("해임")).toBeInTheDocument();
    expect(history.getByRole("listitem")).toHaveTextContent("이학회 · 2026-12-23 12:00 요청 · 최부회 · 2026-12-23 13:00 승인");
    expect(screen.queryByRole("region", { name: "진행 중인 해임 요청" })).toBeNull();
  });

  it("묻는 동안 같은 버튼을 또 눌러도 한 번만 묻고 한 번만 승인한다", async () => {
    setRemovals(removal());
    await mount(ctxAs("u3"));
    const approve = await screen.findByRole("button", { name: "해임 승인" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    await answer("해임 승인");
    await waitFor(() => expect(notify).toHaveBeenCalledWith("해임을 승인했습니다."));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(approveMembershipRemoval).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("철회: 확인 뒤 보내고, 취소된 요청은 이력에 남는다", async () => {
    setRemovals(removal());
    await mount(ctxAs("u2"));
    await screen.findByRole("button", { name: "요청 철회" });
    await userEvent.click(button("요청 철회")!);
    expect(await answer("취소")).toBe("해임 요청을 철회할까요?\n김총무님의 총무 자리 해임 요청입니다.");
    expect(cancelMembershipRemoval).not.toHaveBeenCalled();
    setRemovals(removal({ status: "cancelled", cancelled_by: "u2", cancelled_at: "2026-12-23T04:00:00Z" }));
    await userEvent.click(button("요청 철회")!);
    await answer("요청 철회");
    expect(cancelMembershipRemoval).toHaveBeenCalledExactlyOnceWith(7);
    const history = within(await screen.findByRole("region", { name: "해임 요청 이력" }));
    expect(history.getByRole("listitem")).toHaveTextContent("이학회 · 2026-12-23 12:00 요청 · 이학회 · 2026-12-23 13:00 취소");
    expect(button("김총무 총무 해임 요청")).toBeInTheDocument();
  });

  it("요청자가 물러났으면 승인 대신 이유를 보이고, 대상자가 아닌 임원이 철회할 수 있다", async () => {
    setOfficers(gone(people[0]), ...people.slice(1));
    setRemovals(removal());
    await mount(ctxAs("u3"));
    expect(await screen.findByText(/요청한 사람이 물러나 승인할 수 없습니다/)).toBeInTheDocument();
    expect(button("해임 승인")).toBeNull();
    expect(button("요청 철회")).toBeInTheDocument();
  });

  it("두 사람뿐이면 새로 요청할 수 없고, 남은 요청은 승인할 사람이 없다고 알린다", async () => {
    setOfficers(people[0], people[2], people[3]);
    setRemovals(removal());
    await mount(ctxAs("u2"));
    expect(await screen.findByText("승인할 수 있는 다른 임원이 없습니다.")).toBeInTheDocument();
    expect(screen.getByText("해임은 임원이 3명 이상일 때만 요청할 수 있습니다.")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /해임/ })).toHaveLength(0);
    expect(button("요청 철회")).toBeInTheDocument();
    expect(button("학회장 사직")).toBeInTheDocument();
  });

  it("마감 요청 중에는 사직·요청·승인을 막고 이유를 보이며, 철회는 된다", async () => {
    freeze();
    setRemovals(removal());
    const { unmount } = await mount(ctxAs("u3"));
    expect(await screen.findByText(/마감 요청 중에는 사직하거나 해임을 요청·승인할 수 없습니다/)).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /사직|해임/ })).toHaveLength(0);
    expect(screen.getByText("마감 요청 중에는 이 연도의 임원을 초대할 수 없습니다.")).toBeInTheDocument();
    unmount();
    await mount(ctxAs("u2"));
    await screen.findByText(/마감 요청 중에는 사직하거나/);
    await userEvent.click(button("요청 철회")!);
    await answer("요청 철회");
    expect(cancelMembershipRemoval).toHaveBeenCalledWith(7);
  });

  it("쓰던 중에 마감 요청이 보이면 폼도 닫힌다", async () => {
    vi.mocked(resignMembership).mockRejectedValue(new Error("마감 요청 중에는 사직하거나 해임할 수 없습니다"));
    await mount(ctxAs("u4"));
    freeze();
    await write("총무 사직", "휴학", "사직하기");
    expect(await screen.findByRole("alert")).toHaveTextContent("마감 요청 중에는 사직하거나 해임할 수 없습니다");
    await waitFor(() => expect(screen.queryByLabelText("사유")).toBeNull());
  });

  it("마감된 연도: 바꿀 수 없고, 남은 요청의 철회만 된다. 인계 대기 연도는 바꿀 수 있다", async () => {
    setRemovals(removal());
    const closed = year(2, 2026, { status: "closed" });
    const { unmount } = await mount(ctxAs("u2", { year: closed, years: [closed] }));
    expect(await screen.findByRole("button", { name: "요청 철회" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /사직|해임/ })).toHaveLength(0);
    unmount();
    const pending = year(2, 2026, { status: "pending" });
    await mount(ctxAs("u3", { year: pending, years: [pending] }));
    expect(await screen.findByRole("button", { name: "해임 승인" })).toBeInTheDocument();
    expect(button("부학회장 사직")).toBeInTheDocument();
  });

  it("해임 요청을 읽지 못하면 알리고 다시 시도한다. 앞 연도가 대신하는 초대는 무효라고 하지 않는다", async () => {
    // both 학회장-type seats are empty, so 2025's 학회장 u8 stands in
    vi.mocked(listYearOfficers).mockImplementation(async (id) => (id === 2 ? people.slice(2) : [officer(8, president, "전학회"), officer(9, vice, "전부회")]));
    const invite = { id: 1, org_id: 1, fiscal_year_id: 2, role_id: 2, target_email: "a@x.kr", status: "pending", expires_at: "2099-01-01T00:00:00Z", created_by: "u8", created_at: "2026-12-22T00:00:00Z", accepted_by: null, accepted_at: null, cancelled_by: null, cancelled_at: null } as OfficerInvite;
    vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [invite], names });
    vi.mocked(listMembershipRemovals).mockRejectedValue(new Error("x"));
    await mount(ctxAs("u4"));
    const alert = (await screen.findAllByRole("alert")).find((a) => a.textContent!.includes("해임 요청을 불러오지 못했습니다."))!;
    const invites = within(screen.getByRole("region", { name: "2026년도 임원 초대" }));
    expect(await invites.findByText(/해임 기록을 읽지 못해/)).toBeInTheDocument();
    expect(invites.queryByText("무효")).toBeNull();
    expect(button("총무 사직")).toBeInTheDocument(); // resigning does not depend on the list

    setRemovals(removal({ target_user_id: "u8", target_membership_id: 80, status: "approved", approved_by: "u4", approved_at: "2026-12-23T04:00:00Z" }));
    await userEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));
    expect(await invites.findByText("무효")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("사직하면 초대 구역의 권한과 무효 표시도 같이 바뀌고, 이미 만든 링크는 남는다", async () => {
    const at = "2099-01-01T00:00:00Z";
    const invite = { id: 1, org_id: 1, fiscal_year_id: 2, role_id: 6, target_email: "a@x.kr", status: "pending", expires_at: at, created_by: "u2", created_at: at, accepted_by: null, accepted_at: null, cancelled_by: null, cancelled_at: null } as OfficerInvite;
    const audit = role(6, "감사");
    vi.mocked(createOfficerInvite).mockResolvedValue({ id: 1, token: "ab".repeat(32), expires_at: at, target_email: "a@x.kr" });
    await mount(ctxAs("u2", { roles: [...roles, audit] }));
    const invites = within(await screen.findByRole("region", { name: "2026년도 임원 초대" }));
    await userEvent.selectOptions(await invites.findByLabelText("역할"), "감사");
    await userEvent.type(invites.getByLabelText("이메일"), "a@x.kr");
    vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [invite], names });
    await userEvent.click(invites.getByRole("button", { name: "초대 링크 만들기" }));
    expect(await invites.findByText("대기 중")).toBeInTheDocument();
    setOfficers(...people.slice(1), gone(people[0]));
    await write("학회장 사직", "휴학", "사직하기");
    expect(await invites.findByText("무효")).toBeInTheDocument();
    expect(invites.queryByLabelText("이메일")).toBeNull();
    expect(invites.getByText(new RegExp(`/invite/${"ab".repeat(32)}`))).toBeInTheDocument();
  });

  it("처리 중에는 모든 버튼이 꺼진다", async () => {
    vi.mocked(resignMembership).mockReturnValue(new Promise(() => {}));
    setRemovals(removal({ target_membership_id: 3, target_user_id: "u3" }));
    await mount(ctxAs("u4"));
    await write("총무 사직", "휴학", "사직하기");
    expect(button("처리 중…")).toBeDisabled();
    expect(button("해임 승인")).toBeDisabled();
    expect(button("서기 사직")).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "총무 사직" }));
    expect(resignMembership).toHaveBeenCalledTimes(1);
  });

  it("연도를 바꾸면 쓰던 폼과 늦은 결과가 새 연도에 남지 않는다. 내 권한은 그래도 다시 읽는다", async () => {
    for (const fail of [true, false]) {
      vi.mocked(notify).mockClear();
      let settle!: () => void;
      vi.mocked(resignMembership).mockImplementation(() => new Promise<void>((res, rej) => (settle = () => (fail ? rej(new Error("늦은 거부")) : res()))));
      const ctx = ctxAs("u4");
      const { rerender, unmount } = await mount(ctx);
      await write("총무 사직", "휴학", "사직하기");
      rerender(<OfficersPanel ctx={{ ...ctx, year: year(1, 2025) }} />);
      await screen.findByRole("region", { name: "임원" });
      expect(screen.queryByLabelText("사유")).toBeNull();
      await act(async () => settle());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(notify).not.toHaveBeenCalled();
      expect(ctx.reload).toHaveBeenCalledTimes(1);
      expect(button("총무 사직")).toBeEnabled();
      unmount();
    }
  });

  it("다시 읽기에 실패하면 보던 목록을 남기고 알린다", async () => {
    vi.mocked(resignMembership).mockRejectedValue(new Error("거부"));
    await mount(ctxAs("u4"));
    vi.mocked(listYearOfficers).mockRejectedValue(new Error("x"));
    await write("총무 사직", "휴학", "사직하기");
    expect(await screen.findByText(/임원 목록을 불러오지 못했습니다/)).toBeInTheDocument();
    expect(screen.getByText("이학회")).toBeInTheDocument();
    expect(screen.getByLabelText("사유")).toHaveValue("휴학");
  });

  it("임원 목록만 다시 읽지 못하면 해임 요청도 옛 것을 둔다: 옛 임원과 새 요청을 섞지 않는다", async () => {
    setRemovals(removal());
    await mount(ctxAs("u3"));
    await screen.findByRole("button", { name: "해임 승인" });
    vi.mocked(listYearOfficers).mockRejectedValue(new Error("x"));
    setRemovals(removal({ status: "approved", approved_by: "u3", approved_at: "2026-12-23T04:00:00Z" }));
    await userEvent.click(button("해임 승인")!);
    await answer("해임 승인");
    const alert = await screen.findByText(/임원 목록을 불러오지 못했습니다/);
    expect(screen.queryByRole("region", { name: "해임 요청 이력" })).toBeNull();
    expect(screen.getByText("해임 요청 진행 중")).toBeInTheDocument();
    setOfficers(people[0], people[1], people[3], gone(people[2]));
    await userEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("region", { name: "해임 요청 이력" })).toBeInTheDocument();
    expect(screen.queryByText("해임 요청 진행 중")).toBeNull();
  });
});
