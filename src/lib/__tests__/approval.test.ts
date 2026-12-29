import { describe, expect, it } from "vitest";
import { officer, role } from "../../test/orgFixtures";
import type { Signoff, TransactionStatus } from "../../types/ledger";
import { auditable, signBoxes, signedAs, waitOf } from "../approval";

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

// ---- the 결재란: each case is a path of private.first_status, flow_step and after_confirm (Engine supabase/schema.sql)
const at = (hour: number) => `2026-12-20T${String(hour).padStart(2, "0")}:00:00.123456+00:00`;
let nextId = 0;
const sign = (step: Signoff["step"], user_id: string, hour: number, reason = ""): Signoff => ({ id: ++nextId, transaction_id: 7, step, user_id, reason, created_at: at(hour) });
const moved = (from: TransactionStatus, to: TransactionStatus) => ({ old_row: { status: from }, new_row: { status: to } });

describe("signBoxes", () => {
  /** "확인 칸 / 승인 칸", each its state and who stands in it. */
  const boxes = (status: TransactionStatus, signoffs: Signoff[], history: ReturnType<typeof moved>[] = [], submitted_at: string | null = at(1)) => {
    const { confirm, approve } = signBoxes({ status, submitted_at }, signoffs, history);
    return [confirm, approve].map((b) => [b.state, ...b.by.map((s) => s.user_id), ...(b.final ? ["final"] : [])].join(" ")).join(" / ");
  };

  it("보통은 확인한 사람과 승인한 사람이 제 칸에 선다", () => {
    expect(boxes("confirming", [])).toBe("waiting / none");
    expect(boxes("approving", [sign("confirm", "u1", 2)])).toBe("signed u1 / waiting");
    for (const status of ["approved", "replaced", "voided"] as const)
      expect(boxes(status, [sign("confirm", "u1", 2), sign("approve", "u2", 3)])).toBe("signed u1 / signed u2");
  });

  it("작성자가 확인 자리를 맡고 있으면 확인은 건너뛴 것이지 아직인 것이 아니다", () => {
    expect(boxes("approving", [])).toBe("skipped / waiting");
    expect(boxes("approved", [sign("approve", "u2", 2)])).toBe("skipped / signed u2");
  });

  it("따로 승인할 사람이 없으면 확인으로 끝난다. 승인 단계에서 받은 확인은 승인 칸에 선다", () => {
    expect(boxes("approved", [sign("confirm", "u1", 2)], [moved("draft", "confirming"), moved("confirming", "approved")])).toBe("signed u1 / skipped final");
    // the approver left while it waited: another officer's confirmation closed it
    expect(boxes("approved", [sign("confirm", "u1", 2), sign("confirm", "u4", 3)], [moved("draft", "confirming"), moved("confirming", "approving")])).toBe("signed u1 / signed u4 final");
    // the same after a submission that went past 확인: its only confirmation was given at 승인
    const straight = [moved("draft", "approving"), moved("approving", "approved")];
    expect(boxes("approved", [sign("confirm", "u4", 3)], straight)).toBe("skipped / signed u4 final");
    // sent straight on the first time, to 확인 on the second: the last submission counts
    expect(boxes("approved", [sign("confirm", "u4", 3)], [moved("draft", "approving"), moved("approving", "rejected"), moved("rejected", "confirming")])).toBe("signed u4 / skipped final");
  });

  it("기한을 넘긴 거래는 두 사람의 감사 확인이 승인을 대신하고, 한 사람뿐이면 아직 대기다. 그 뒤 승인자가 승인하면 승인이다", () => {
    const [confirm, one, two] = [sign("confirm", "u1", 2), sign("audit", "u3", 3), sign("audit", "u1", 4)];
    expect(boxes("approving", [confirm, one])).toBe("signed u1 / waiting u3");
    expect(boxes("approved", [confirm, one, two])).toBe("signed u1 / audited u3 u1");
    expect(boxes("approved", [confirm, one, sign("approve", "u2", 5)])).toBe("signed u1 / signed u2 u3");
    expect(boxes("rejected", [confirm, one, sign("reject", "u2", 5)], [moved("confirming", "approving"), moved("approving", "rejected")])).toBe("signed u1 / rejected u2 u3");
  });

  it("반려는 반려한 단계의 칸에 선다. 고치기만 하고 다시 내지 않은 거래와 그 뒤 취소한 거래도 같다", () => {
    const refuse = sign("reject", "u1", 2);
    const atConfirm = [moved("draft", "confirming"), moved("confirming", "rejected")];
    expect(boxes("rejected", [refuse], atConfirm)).toBe("rejected u1 / none");
    expect(boxes("rejected", [refuse], [...atConfirm, moved("rejected", "rejected")])).toBe("rejected u1 / none"); // edited, not sent again
    expect(boxes("cancelled", [refuse], [...atConfirm, moved("rejected", "cancelled")])).toBe("rejected u1 / none");
    const later = sign("reject", "u2", 3);
    expect(boxes("rejected", [sign("confirm", "u1", 2), later], [moved("confirming", "approving"), moved("approving", "rejected")])).toBe("signed u1 / rejected u2");
    expect(boxes("rejected", [later], [moved("draft", "approving"), moved("approving", "rejected")])).toBe("skipped / rejected u2");
  });

  it("다시 제출하면 앞 결재의 서명은 세지 않는다", () => {
    const earlier = [sign("confirm", "u1", 2), sign("reject", "u2", 3)];
    const history = [moved("approving", "rejected"), moved("rejected", "confirming")];
    expect(boxes("confirming", earlier, history, at(4))).toBe("waiting / none");
    expect(boxes("approving", earlier, history, at(4))).toBe("skipped / waiting");
    expect(boxes("approved", [...earlier, sign("confirm", "u1", 5), sign("approve", "u3", 6)], history, at(4))).toBe("signed u1 / signed u3");
  });

  it("임시저장과 취소는 그때까지 지난 단계만 보이고, 서명 없이 승인된 옛 기록은 기록이 없다고 한다", () => {
    expect(boxes("draft", [], [], null)).toBe("none / none");
    expect(boxes("cancelled", [], [], null)).toBe("none / none");
    expect(boxes("cancelled", [], [moved("draft", "confirming"), moved("confirming", "cancelled")])).toBe("none / none");
    expect(boxes("cancelled", [sign("confirm", "u1", 2)])).toBe("signed u1 / none");
    expect(boxes("cancelled", [sign("audit", "u3", 6)], [moved("draft", "approving"), moved("approving", "cancelled")])).toBe("skipped / audited u3");
    expect(boxes("approved", [])).toBe("unrecorded / unrecorded");
  });

  it("연도를 열 때 자동으로 넘어온 이월금은 제출과 승인의 시각이 같다", () => {
    expect(boxes("approved", [sign("approve", "u2", 1, "자동 이월")])).toBe("skipped / signed u2");
  });
});

describe("signedAs", () => {
  const [treasurer, president, vice, planner] = [
    role(1, "회계", { can_confirm: true }), role(2, "회장", { can_approve: true }), role(3, "부회장", { can_proxy_approve: true }), role(4, "기획부장"),
  ];
  const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T00:00:00+00:00`;
  const officers = [
    officer(1, treasurer, "", { created_at: day(1) }),
    officer(2, president, "", { created_at: day(20) }), // took the seat later
    officer(3, vice, "", { created_at: day(1) }),
    officer(4, planner, "", { created_at: day(1) }),
    officer(5, president, "", { created_at: day(1), status: "revoked", revoked_at: day(10) }), // and held it before
  ];
  const by = (step: Signoff["step"], user_id: string, d: number): Signoff => ({ id: 1, transaction_id: 7, step, user_id, reason: "", created_at: day(d) });

  it("비어 있는 자리를 대신한 서명에만 대행을 붙인다", () => {
    expect(signedAs(officers, by("approve", "u3", 15), "can_approve")).toBe("부회장 대행");
    expect(signedAs(officers, by("reject", "u3", 15), "can_approve")).toBe("부회장 대행");
    expect(signedAs(officers, by("reject", "u3", 5), "can_approve")).toBe("부회장"); // an auditor sent it back: the approver was there
    expect(signedAs(officers, by("confirm", "u3", 15), "can_confirm")).toBe("부회장"); // its holder is the author: signed as another officer
    expect(signedAs(officers, by("confirm", "u4", 15), "can_confirm")).toBe("기획부장");
    expect(signedAs(officers, by("confirm", "u1", 15), "can_approve")).toBe("회계"); // a confirmation closed it at 승인
  });

  it("서명한 때에 그 자리를 맡고 있었으면(물러난 사람도) 그 자리의 이름이다", () => {
    expect(signedAs(officers, by("approve", "u2", 21), "can_approve")).toBe("회장");
    expect(signedAs(officers, by("approve", "u5", 5), "can_approve")).toBe("회장");
    expect(signedAs([...officers, officer(3, president, "", { created_at: day(1) })], by("approve", "u3", 15), "can_approve")).toBe("회장"); // two seats, one person
  });

  it("자리를 옮긴 사람은 서명한 때의 자리로 적는다: 승인 자리를 나중에 맡았거나 이미 물러났으면 그때는 대행이다", () => {
    const [later, before] = [{ created_at: day(20) }, { created_at: day(1), status: "revoked" as const, revoked_at: day(10) }];
    for (const seat of [later, before]) expect(signedAs([...officers, officer(3, president, "", seat)], by("approve", "u3", 15), "can_approve")).toBe("부회장 대행");
  });

  it("그때 어떤 자리에 있었는지 알 수 없으면 지어내지 않는다", () => {
    expect(signedAs(officers, by("approve", "u9", 15), "can_approve")).toBe("직책 확인 불가");
    expect(signedAs(officers, by("approve", "u2", 15), "can_approve")).toBe("직책 확인 불가"); // signed before the recorded appointment
    // 자동 이월: last year's 회장, who is this year's 회계, opened the year
    expect(signedAs(officers, { ...by("approve", "u1", 15), reason: "자동 이월" }, "can_approve")).toBeNull();
  });
});
