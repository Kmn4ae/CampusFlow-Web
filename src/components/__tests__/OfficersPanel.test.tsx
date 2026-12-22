import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listClosings } from "../../lib/db/closing";
import { loadWarningCounts } from "../../lib/db/ledger";
import { listOfficerInvites } from "../../lib/db/officers";
import { listYearOfficers } from "../../lib/db/org";
import { makeCtx, officer, role, year } from "../../test/orgFixtures";
import OfficersPanel from "../OfficersPanel";

vi.mock("../../lib/db/org");
vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/closing");
vi.mock("../../lib/db/officers");

const r = role(1, "총무");
beforeEach(() => {
  vi.mocked(listYearOfficers).mockReset();
  vi.mocked(listClosings).mockResolvedValue({ closings: [], names: new Map() });
  vi.mocked(listOfficerInvites).mockResolvedValue({ invites: [], names: new Map() });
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
