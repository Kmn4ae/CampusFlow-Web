import { describe, expect, it } from "vitest";
import { officer, role, year } from "../../test/orgFixtures";
import type { MembershipRemoval, OfficerInvite } from "../../types/officers";
import {
  approvalBlock, canApproveRemoval, canChangeOfficers, canRequestRemoval, canResign, canWithdrawRemoval, invitableRoles, inviteManager,
  inviteReturnPath, inviteState, inviteUrl, isValidReason, nextInviteYearId, officerCount, reasonLength, removedUsers,
} from "../officers";

const token = "0123456789abcdef".repeat(4);
const president = role(2, "학회장", { can_approve: true });
const vice = role(3, "부학회장", { can_proxy_approve: true });
const NOW = Date.parse("2026-12-23T00:00:00Z");
const invite = (over: Partial<OfficerInvite> = {}): OfficerInvite => ({
  id: 1, org_id: 1, fiscal_year_id: 2, role_id: 1, target_email: "a@x.kr", status: "pending", expires_at: "2026-12-24T00:00:00Z",
  created_by: "u2", created_at: "", accepted_by: null, accepted_at: null, cancelled_by: null, cancelled_at: null, ...over,
});

describe("초대 주소", () => {
  it("만들기", () => expect(inviteUrl("https://a.kr", token)).toBe(`https://a.kr/invite/${token}`));
  it("Google 로그인 뒤 돌아올 곳은 정확한 초대 주소뿐이다", () => {
    expect(inviteReturnPath(`/invite/${token}`)).toBe(`/invite/${token}`);
    for (const bad of [
      `/invite/${token.toUpperCase()}`,
      `/invite/${token.slice(1)}`,
      `/invite/${token}a`,
      "//evil.com",
      `//evil.com/invite/${token}`,
      "/invite/x/../..",
      `/invite/${token}/..`,
      `/invite/${token}?next=//evil.com`,
      `/x/invite/${token}`,
      "/",
    ])
      expect(inviteReturnPath(bad), bad).toBe("");
  });
});

describe("inviteManager", () => {
  const nobody = new Set<string>();
  const seats = [officer(2, president, "학"), officer(3, vice, "부")];
  const prior = [officer(8, president, "전학"), officer(9, vice, "전부")];
  it("열린 연도는 자기 학회장 자리, 비었으면 부학회장, 둘 다 비면 앞 연도", () => {
    expect(inviteManager("open", seats, prior, nobody)).toBe("u2");
    expect(inviteManager("open", [seats[1]], prior, nobody)).toBe("u3");
    expect(inviteManager("open", [], prior, nobody)).toBe("u8");
    expect(inviteManager("open", [], [], nobody)).toBeNull();
  });
  it("인계 대기 연도는 앞 연도, 마감된 연도는 없음", () => {
    expect(inviteManager("pending", seats, prior, nobody)).toBe("u8");
    expect(inviteManager("closed", seats, prior, nobody)).toBeNull();
  });
  it("앞 연도가 대신할 때만 이 연도에서 해임된 사람을 건너뛴다", () => {
    expect(inviteManager("open", [], prior, new Set(["u8"]))).toBe("u9");
    expect(inviteManager("pending", [], prior, new Set(["u8"]))).toBe("u9");
    expect(inviteManager("open", [], prior, new Set(["u8", "u9"]))).toBeNull();
    expect(inviteManager("open", [], prior, new Set(["u3"]))).toBe("u8");
    // removed from one seat and invited back: this year's own seat counts as it is
    expect(inviteManager("open", seats, prior, new Set(["u2"]))).toBe("u2");
    expect(inviteManager("open", [seats[1]], prior, new Set(["u3"]))).toBe("u3");
  });
  it("앞 연도의 자리마다 한 사람: 회수된 사람은 없고, 학회장형 역할의 둘째 사람이 해임된 사람을 대신하지 않는다", () => {
    const second = officer(7, role(6, "공동 학회장", { can_approve: true }), "둘");
    expect(inviteManager("open", [], [prior[0], second, prior[1]], new Set(["u8"]))).toBe("u9");
    expect(inviteManager("open", [], [officer(8, president, "전학", { status: "revoked" }), prior[1]], nobody)).toBe("u9");
  });
});

describe("inviteState", () => {
  it("다섯 가지", () => {
    expect(inviteState(invite(), "u2", NOW)).toBe("waiting");
    expect(inviteState(invite(), "u9", NOW)).toBe("void");
    expect(inviteState(invite(), null, NOW)).toBe("void");
    expect(inviteState(invite({ expires_at: "2026-12-22T00:00:00Z" }), "u2", NOW)).toBe("expired");
    expect(inviteState(invite({ status: "accepted", expires_at: "2000-01-01T00:00:00Z" }), "u9", NOW)).toBe("accepted");
    expect(inviteState(invite({ status: "cancelled" }), "u2", NOW)).toBe("cancelled");
  });
  it("만료 시각 그 순간부터 만료", () => {
    const at = invite({ expires_at: "2026-12-23T00:00:00Z" });
    expect(inviteState(at, "u2", NOW)).toBe("expired");
    expect(inviteState(at, "u2", NOW - 1)).toBe("waiting");
  });
});

describe("invitableRoles", () => {
  const roles = [role(1, "총무"), president, vice, role(4, "서기"), role(5, "감사")];
  it("임원이 있는 역할과 만료 전 대기 초대가 있는 역할만 뺀다", () => {
    const invites = [
      invite({ role_id: 1 }),
      invite({ role_id: 3, expires_at: "2026-12-23T00:00:00Z" }),
      invite({ role_id: 4, status: "cancelled" }),
      invite({ role_id: 5, status: "accepted" }),
    ];
    expect(invitableRoles(roles, new Set([2]), invites, NOW).map((r) => r.id)).toEqual([3, 4, 5]);
  });
});

describe("nextInviteYearId", () => {
  const current = year(2, 2026);
  const invites = [invite({ fiscal_year_id: 2 }), invite({ fiscal_year_id: 7 })];
  it("읽을 수 있는 다음 연도가 먼저", () => expect(nextInviteYearId(invites, [year(9, 2027), current], current)).toBe(9));
  it("없으면 읽을 수 없는 연도의 초대에서", () => expect(nextInviteYearId(invites, [current, year(1, 2025)], current)).toBe(7));
  it("둘 다 없으면 null", () => expect(nextInviteYearId([invites[0]], [current], current)).toBeNull());
});

describe("사직과 해임", () => {
  const clerk = role(4, "서기");
  const treasurer = role(1, "총무", { can_confirm: true });
  // u4 is 총무 and 서기: two seats, one person
  const trio = [officer(2, president, "학"), officer(3, vice, "부"), officer(4, treasurer, "총"), officer(5, clerk, "총", { user_id: "u4" })];
  const without = (...ids: number[]) => trio.map((o) => (ids.includes(o.membership.id) ? { ...o, membership: { ...o.membership, status: "revoked" as const } } : o));
  const removal = (over: Partial<MembershipRemoval> = {}): MembershipRemoval => ({
    id: 1, org_id: 1, fiscal_year_id: 1, target_membership_id: 4, target_user_id: "u4", reason: "사유", status: "requested",
    requested_by: "u2", requested_at: "", approved_by: null, approved_at: null, cancelled_by: null, cancelled_at: null, ...over,
  });
  const people = ["u2", "u3", "u4", "u9"];

  it("열린·인계 대기 연도에서 동결이 아닐 때만 바꿀 수 있다", () => {
    expect([canChangeOfficers("open", false), canChangeOfficers("pending", false)]).toEqual([true, true]);
    expect([canChangeOfficers("closed", false), canChangeOfficers("open", true)]).toEqual([false, false]);
  });

  it("사직은 본인의 활성 자리만", () => {
    expect(trio.map((o) => canResign(o, "u4"))).toEqual([false, false, true, true]);
    expect(canResign(without(4)[2], "u4")).toBe(false);
  });

  it("해임 요청: 다른 사람의 활성 자리, 진행 중인 요청이 없는 자리, 요청하는 사람은 현직", () => {
    const can = (seat: number, who: string, list = trio, removals: MembershipRemoval[] = []) => canRequestRemoval(list[seat], who, list, removals);
    expect(trio.map((_, i) => can(i, "u4"))).toEqual([true, true, false, false]);
    expect(can(2, "u9")).toBe(false);
    expect(can(2, "u2", without(2))).toBe(false);
    expect(can(3, "u2", without(5))).toBe(false);
    expect(can(2, "u2", trio, [removal()])).toBe(false);
    expect(can(3, "u2", trio, [removal()])).toBe(true); // the other seat of the same person
    expect(can(2, "u2", trio, [removal({ status: "cancelled" }), removal({ status: "approved" })])).toBe(true);
  });

  it("해임 요청은 세 사람부터: 겸직은 한 명으로 센다", () => {
    expect(officerCount(trio)).toBe(3);
    const two = without(3); // three seats, two people
    expect(officerCount(two)).toBe(2);
    expect(canRequestRemoval(two[2], "u2", two, [])).toBe(false);
  });

  it("승인은 요청자도 대상자도 아닌 현직만. 대상자는 다른 자리로도 못 한다", () => {
    expect(people.filter((u) => canApproveRemoval(removal(), u, trio))).toEqual(["u3"]);
    expect(people.filter((u) => canApproveRemoval(removal({ status: "approved" }), u, trio))).toEqual([]);
    const byTwoSeats = removal({ target_membership_id: 2, target_user_id: "u2", requested_by: "u4" });
    expect(people.filter((u) => canApproveRemoval(byTwoSeats, u, trio))).toEqual(["u3"]);
  });

  it("아무도 승인할 수 없는 이유", () => {
    expect(approvalBlock(removal(), trio)).toBeNull();
    expect(approvalBlock(removal(), without(3))).toBe("승인할 수 있는 다른 임원이 없습니다.");
    expect(approvalBlock(removal(), without(2))).toContain("요청한 사람이 물러나");
    expect(approvalBlock(removal(), without(4))).toContain("대상자가 이미 그 자리에서 물러나");
    expect(canApproveRemoval(removal(), "u3", without(2))).toBe(false);
    expect(canApproveRemoval(removal(), "u3", without(4))).toBe(false);
  });

  it("철회는 요청자만, 요청자가 물러났으면 대상자를 뺀 현직", () => {
    expect(people.filter((u) => canWithdrawRemoval(removal(), u, trio))).toEqual(["u2"]);
    expect(people.filter((u) => canWithdrawRemoval(removal(), u, without(2)))).toEqual(["u3"]);
    expect(people.filter((u) => canWithdrawRemoval(removal({ status: "cancelled" }), u, trio))).toEqual([]);
  });

  it("해임된 사람은 승인된 요청의 대상뿐", () => {
    const list = [removal({ status: "approved" }), removal({ target_user_id: "u3" }), removal({ target_user_id: "u2", status: "cancelled" })];
    expect([...removedUsers(list)]).toEqual(["u4"]);
  });

  it("사유는 앞뒤 공백을 빼고 1~500자, DB처럼 이모지는 한 글자", () => {
    expect(["", "   ", " \n\t "].map(isValidReason)).toEqual([false, false, false]);
    expect([" 가 ", "가".repeat(500), ` ${"가".repeat(500)} `, "😀".repeat(500)].map(isValidReason)).toEqual([true, true, true, true]);
    expect(["가".repeat(501), "😀".repeat(501)].map(isValidReason)).toEqual([false, false]);
    expect(reasonLength(" 😀가 ")).toBe(2);
  });
});
