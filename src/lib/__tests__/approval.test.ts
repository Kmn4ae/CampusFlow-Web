import { describe, expect, it } from "vitest";
import { officer, role } from "../../test/orgFixtures";
import type { TransactionStatus } from "../../types/ledger";
import { auditable, waitOf } from "../approval";

const HOUR = 60 * 60 * 1000;
const since = "2026-12-20T14:00:00.123456+00:00";
const after = (hours: number) => Date.parse(since) + hours * HOUR;
const wait = (status: TransactionStatus, hours: number) => waitOf({ status, stage_entered_at: since }, 3, after(hours));

describe("waitOf", () => {
  it("DB와 같이 24시간 단위로 세고, 기한은 정확히 N일이 된 순간 지난다", () => {
    expect(wait("approving", 23.9)).toEqual({ elapsed: "1일 미만 경과", deadline: "2026-12-23T14:00:00.123Z", late: false });
    expect(wait("approving", 24)?.elapsed).toBe("1일 경과");
    expect(wait("approving", 71.9)).toMatchObject({ elapsed: "2일 경과", late: false });
    expect(wait("approving", 72)).toMatchObject({ elapsed: "3일 경과", late: true });
  });

  it("확인 대기에는 기한이 없다: 며칠이 지나도 늦지 않다", () => {
    expect(wait("confirming", 24 * 30)).toEqual({ elapsed: "30일 경과", deadline: null, late: false });
  });

  it("아무도 기다리지 않는 상태이거나 시각이 없으면 없다. 이 컴퓨터 시계가 늦어도 음수가 되지 않는다", () => {
    for (const status of ["draft", "approved", "rejected", "cancelled", "replaced", "voided"] as const) expect(wait(status, 99)).toBeNull();
    expect(waitOf({ status: "approving", stage_entered_at: null }, 3)).toBeNull();
    expect(wait("approving", -5)).toMatchObject({ elapsed: "1일 미만 경과", late: false });
  });
});

describe("auditable", () => {
  const treasurer = role(1, "총무", { can_confirm: true });
  const president = role(2, "학회장", { can_approve: true });
  const vice = role(3, "부학회장", { can_proxy_approve: true });
  const all = [officer(1, treasurer, "김총무"), officer(2, president, "이학회장"), officer(3, vice, "박부학회장")];

  it("총무·학회장·부학회장이 서로 다른 세 사람이고 학회장이 작성자가 아닐 때만 감사할 수 있다", () => {
    expect(auditable({ author_id: "u9" }, all)).toBe(true);
    expect(auditable({ author_id: "u1" }, all)).toBe(true); // an auditor may have written it
    expect(auditable({ author_id: "u2" }, all)).toBe(false);
  });

  it("한 자리라도 비었거나(사직·해임 포함) 한 사람이 두 자리를 맡으면 감사할 수 없다", () => {
    for (const i of [0, 1, 2]) {
      expect(auditable({ author_id: "u9" }, all.filter((_, j) => j !== i))).toBe(false);
      expect(auditable({ author_id: "u9" }, all.map((o, j) => (j === i ? { ...o, membership: { ...o.membership, status: "revoked" as const } } : o)))).toBe(false);
    }
    expect(auditable({ author_id: "u9" }, [all[0], all[1], officer(1, vice, "김총무")])).toBe(false);
  });
});
