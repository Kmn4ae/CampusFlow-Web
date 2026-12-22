import { describe, expect, it } from "vitest";
import { officer, role, year } from "../../test/orgFixtures";
import type { OfficerInvite } from "../../types/officers";
import { invitableRoles, inviteManager, inviteReturnPath, inviteState, inviteUrl, nextInviteYearId } from "../officers";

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
  const seats = [officer(2, president, "학"), officer(3, vice, "부")];
  const prior = [officer(8, president, "전학"), officer(9, vice, "전부")];
  it("열린 연도는 자기 학회장 자리, 비었으면 부학회장, 둘 다 비면 앞 연도", () => {
    expect(inviteManager("open", seats, prior)).toBe("u2");
    expect(inviteManager("open", [seats[1]], prior)).toBe("u3");
    expect(inviteManager("open", [], prior)).toBe("u8");
    expect(inviteManager("open", [], [])).toBeNull();
  });
  it("인계 대기 연도는 앞 연도, 마감된 연도는 없음", () => {
    expect(inviteManager("pending", seats, prior)).toBe("u8");
    expect(inviteManager("closed", seats, prior)).toBeNull();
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
