import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listSnapshots, publishSnapshot, revokeSnapshot } from "../../lib/db/publicSettlement";
import { answer, mountConfirm } from "../../test/confirm";
import { OWN_TITLES, makeCtx, role, year } from "../../test/orgFixtures";
import type { OrgContextValue } from "../../types/org";
import type { SnapshotMeta } from "../../types/publicSettlement";
import PublicSnapshotsPanel from "../PublicSnapshotsPanel";
import { notify } from "../Toast";

vi.mock("../../lib/db/publicSettlement");
vi.mock("../Toast");

const snap = (id: string, over: Partial<SnapshotMeta> = {}): SnapshotMeta => ({
  id, org_id: 1, fiscal_year_id: 2, share_slug: `slug${id}`, title: `결산 ${id}`, period_starts_on: "2026-03-01", period_ends_on: "2026-12-31",
  published_by: "u1", published_at: "2026-12-20T01:00:00+00:00", expires_at: null, revoked_at: null, revoked_by: null, ...over,
});
const names = new Map([["u1", "홍총무"], ["u2", "김학회장"]]);
const period = { from: "2026-03-01", to: "2026-12-31" };
const mount = (ctx: OrgContextValue = makeCtx(), problem: string | null = null) =>
  render(<PublicSnapshotsPanel ctx={ctx} period={period} periodProblem={problem} />);

beforeEach(() => {
  vi.mocked(listSnapshots).mockReset().mockResolvedValue({ snapshots: [], names });
  vi.mocked(publishSnapshot).mockReset().mockResolvedValue({ id: "n", share_slug: "newslug", published_at: "", expires_at: null });
  vi.mocked(revokeSnapshot).mockReset().mockResolvedValue();
  vi.mocked(notify).mockReset();
  mountConfirm();
});

describe("PublicSnapshotsPanel", () => {
  it("발행: 고른 기간·제목·기한으로 부르고, 확인 창에 내용을 보이며, 끝나면 주소를 알리고 목록을 다시 읽는다", async () => {
    mount();
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.getByLabelText("제목")).toHaveValue("2026년도 결산 (2026-03-01 ~ 2026-12-31)");
    await userEvent.clear(screen.getByLabelText("제목"));
    await userEvent.type(screen.getByLabelText("제목"), "  상반기 결산 ");
    await userEvent.type(screen.getByLabelText(/공개 기한/), "2099-01-31");
    await userEvent.click(screen.getByRole("button", { name: "발행" }));
    const msg = await answer("발행하기");
    expect(msg).toContain("「상반기 결산」");
    expect(msg).toContain("2026-03-01 ~ 2026-12-31");
    expect(msg).toContain("2099-01-31 23:59");
    expect(msg).toContain("회수할 수 없습니다");
    await waitFor(() =>
      expect(publishSnapshot).toHaveBeenCalledWith({ yearId: 2, from: "2026-03-01", to: "2026-12-31", title: "상반기 결산", expiresAt: "2099-01-31T23:59:59+09:00" }),
    );
    expect(await screen.findByText(`${window.location.origin}/public/settlement/newslug`)).toBeInTheDocument();
    expect(notify).toHaveBeenCalledWith("학우 공개 결산을 발행했습니다.");
    await waitFor(() => expect(listSnapshots).toHaveBeenCalledTimes(2));
  });

  it("확인 창에서 취소하면 발행하지 않는다", async () => {
    mount();
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.click(screen.getByRole("button", { name: "발행" }));
    await answer("취소");
    expect(publishSnapshot).not.toHaveBeenCalled();
  });

  it("제목이 비었거나 기한이 지난 날짜면 발행 버튼이 꺼지고, 고른 기간이 잘못돼도 꺼진다", async () => {
    const { unmount } = mount();
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.clear(screen.getByLabelText("제목"));
    expect(screen.getByRole("button", { name: "발행" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("제목을 입력");
    unmount();
    mount(makeCtx(), "시작일이 종료일보다 뒤입니다.");
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.getByRole("button", { name: "발행" })).toBeDisabled();
  });

  it("제목이 비었을 때 Enter로 제출해도 발행하지 않는다", async () => {
    mount();
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.clear(screen.getByLabelText("제목"));
    await userEvent.type(screen.getByLabelText("제목"), "{Enter}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(publishSnapshot).not.toHaveBeenCalled();
  });

  it("발행 실패는 DB 문구를 보이고 주소는 보이지 않는다", async () => {
    vi.mocked(publishSnapshot).mockRejectedValue(new Error("열려 있거나 마감된 연도만 결산을 공개할 수 있습니다"));
    mount();
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.click(screen.getByRole("button", { name: "발행" }));
    await answer("발행하기");
    expect(await screen.findByRole("alert")).toHaveTextContent("열려 있거나 마감된 연도만");
    expect(screen.queryByText(/\/public\/settlement\//)).toBeNull();
  });

  it("역할 플래그가 없는 임원이나 열리지 않은 연도에는 폼이 없고 안내만 있다", async () => {
    mount(makeCtx({ myRoles: [role(9, "서기")] }));
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.queryByRole("button", { name: "발행" })).toBeNull();
    expect(screen.getByText(/총무·학회장·부학회장만/)).toBeInTheDocument();
  });
  it("발행할 수 있는 사람은 조직이 정한 역할 이름으로 부른다", async () => {
    mount(makeCtx({ roles: OWN_TITLES, myRoles: [role(9, "서기")] }));
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.getByText(/회계·회장·부회장만 할 수 있습니다/)).toBeInTheDocument();
  });
  it("pending 연도는 설명만", async () => {
    mount(makeCtx({ year: year(3, 2027, { status: "pending" }) }));
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.queryByRole("button", { name: "발행" })).toBeNull();
    expect(screen.getByText(/아직 열리지 않은 연도/)).toBeInTheDocument();
  });
  it("마감된 연도는 발행할 수 있다(읽기 전용이어도)", async () => {
    mount(makeCtx({ year: year(2, 2026, { status: "closed" }), readOnlyReason: "closed" }));
    await screen.findByText("발행한 공개 결산이 없습니다.");
    expect(screen.getByRole("button", { name: "발행" })).toBeEnabled();
  });

  it("목록: 공개 중·만료·폐기 배지, 발행자·폐기자 이름, 공개 중만 링크와 버튼", async () => {
    vi.mocked(listSnapshots).mockResolvedValue({
      names,
      snapshots: [
        snap("1"),
        snap("2", { expires_at: "2020-01-01T00:00:00+00:00" }),
        snap("3", { revoked_at: "2026-12-21T00:00:00+00:00", revoked_by: "u2" }),
      ],
    });
    mount();
    const items = await screen.findAllByRole("listitem");
    expect(within(items[0]).getByText("공개 중")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent("홍총무");
    expect(within(items[0]).getByRole("link", { name: "새 탭에서 열기" })).toHaveAttribute("href", `${window.location.origin}/public/settlement/slug1`);
    expect(within(items[0]).getByRole("link", { name: "새 탭에서 열기" })).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(within(items[1]).getByText("만료")).toBeInTheDocument();
    expect(within(items[1]).queryByRole("link")).toBeNull();
    expect(within(items[2]).getByText("폐기")).toBeInTheDocument();
    expect(items[2]).toHaveTextContent("김학회장");
    expect(within(items[2]).queryByRole("button")).toBeNull();
  });

  it("폐기: 확인 뒤 부르고 목록을 다시 읽으며, 취소하면 부르지 않는다", async () => {
    vi.mocked(listSnapshots).mockResolvedValue({ names, snapshots: [snap("1")] });
    mount();
    await screen.findByText("결산 1");
    await userEvent.click(screen.getByRole("button", { name: "폐기" }));
    expect(await answer("취소")).toBe("공개 링크를 폐기할까요?\n「결산 1」\n\n폐기하면 즉시 열리지 않으며 되돌릴 수 없습니다.");
    expect(revokeSnapshot).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "폐기" }));
    await answer("링크 폐기");
    await waitFor(() => expect(revokeSnapshot).toHaveBeenCalledWith("1"));
    await waitFor(() => expect(listSnapshots).toHaveBeenCalledTimes(2));
  });

  it("폐기 버튼은 권한 있는 역할이거나 발행자 본인에게만(다른 임원에게는 없음)", async () => {
    vi.mocked(listSnapshots).mockResolvedValue({ names, snapshots: [snap("1", { published_by: "u2" })] });
    mount(makeCtx({ myRoles: [role(9, "서기")], userId: "u1" }));
    await screen.findByText("결산 1");
    expect(screen.queryByRole("button", { name: "폐기" })).toBeNull();
  });

  it("이미 폐기됐다는 DB 오류도 그대로 보이고 목록을 다시 읽는다", async () => {
    vi.mocked(listSnapshots).mockResolvedValue({ names, snapshots: [snap("1")] });
    vi.mocked(revokeSnapshot).mockRejectedValue(new Error("이미 폐기된 공개 결산입니다"));
    mount();
    await screen.findByText("결산 1");
    await userEvent.click(screen.getByRole("button", { name: "폐기" }));
    await answer("링크 폐기");
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 폐기된 공개 결산입니다");
    await waitFor(() => expect(listSnapshots).toHaveBeenCalledTimes(2));
  });

  it("목록 읽기 실패는 오류와 다시 시도 버튼", async () => {
    vi.mocked(listSnapshots).mockRejectedValueOnce(new Error("공개 결산 목록을 불러오지 못했습니다.")).mockResolvedValue({ names, snapshots: [snap("1")] });
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("불러오지 못했습니다");
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("결산 1")).toBeInTheDocument();
  });

  it("연도가 바뀌면 이전 연도의 목록·주소·오류·입력을 지우고 새 연도를 읽는다", async () => {
    let resolveB!: (v: Awaited<ReturnType<typeof listSnapshots>>) => void;
    vi.mocked(listSnapshots).mockImplementation((id) =>
      id === 2 ? Promise.resolve({ names, snapshots: [snap("A")] }) : new Promise((r) => (resolveB = r)),
    );
    vi.mocked(publishSnapshot).mockResolvedValue({ id: "n", share_slug: "oldyearslug", published_at: "", expires_at: null });
    const ctxA = makeCtx();
    const { rerender } = render(<PublicSnapshotsPanel ctx={ctxA} period={period} periodProblem={null} />);
    await screen.findByText("결산 A");
    await userEvent.type(screen.getByLabelText(/공개 기한/), "2099-01-31");
    await userEvent.click(screen.getByRole("button", { name: "발행" }));
    await answer("발행하기");
    await screen.findByText(/oldyearslug/);
    const ctxB = makeCtx({ year: year(1, 2025) });
    rerender(<PublicSnapshotsPanel ctx={ctxB} period={{ from: "2025-03-01", to: "2026-02-28" }} periodProblem={null} />);
    expect(screen.queryByText("결산 A")).toBeNull();
    expect(screen.queryByText(/oldyearslug/)).toBeNull();
    expect(screen.getByText("불러오는 중…")).toBeInTheDocument();
    expect(screen.getByLabelText(/공개 기한/)).toHaveValue("");
    expect(screen.getByLabelText("제목")).toHaveValue("2025년도 결산 (2025-03-01 ~ 2026-02-28)");
    resolveB({ names, snapshots: [snap("B")] });
    expect(await screen.findByText("결산 B")).toBeInTheDocument();
  });

  it("늦게 도착한 이전 연도의 목록은 새 연도 화면에 끼어들지 않는다", async () => {
    let resolveA!: (v: Awaited<ReturnType<typeof listSnapshots>>) => void;
    vi.mocked(listSnapshots).mockImplementation((id) =>
      id === 2 ? new Promise((r) => (resolveA = r)) : Promise.resolve({ names, snapshots: [snap("B")] }),
    );
    const { rerender } = render(<PublicSnapshotsPanel ctx={makeCtx()} period={period} periodProblem={null} />);
    rerender(<PublicSnapshotsPanel ctx={makeCtx({ year: year(1, 2025) })} period={period} periodProblem={null} />);
    await screen.findByText("결산 B");
    resolveA({ names, snapshots: [snap("A")] });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("결산 A")).toBeNull();
    expect(screen.getByText("결산 B")).toBeInTheDocument();
  });

  it("이전 연도에서 시작한 발행이 연도를 바꾼 뒤 끝나도 새 연도 화면에 주소·입력 초기화가 끼어들지 않는다", async () => {
    let finish!: (v: { id: string; share_slug: string; published_at: string; expires_at: null }) => void;
    vi.mocked(publishSnapshot).mockReturnValue(new Promise((r) => (finish = r)));
    const { rerender } = render(<PublicSnapshotsPanel ctx={makeCtx()} period={period} periodProblem={null} />);
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.click(screen.getByRole("button", { name: "발행" }));
    await answer("발행하기");
    rerender(<PublicSnapshotsPanel ctx={makeCtx({ year: year(1, 2025) })} period={{ from: "2025-03-01", to: "2026-02-28" }} periodProblem={null} />);
    await screen.findByText("발행한 공개 결산이 없습니다.");
    await userEvent.type(screen.getByLabelText(/공개 기한/), "2099-01-31");
    finish({ id: "n", share_slug: "lateslug", published_at: "", expires_at: null });
    await waitFor(() => expect(notify).toHaveBeenCalledWith("학우 공개 결산을 발행했습니다."));
    expect(screen.queryByText(/lateslug/)).toBeNull();
    expect(screen.getByLabelText(/공개 기한/)).toHaveValue("2099-01-31"); // the new year's input was not cleared
    expect(screen.getByRole("button", { name: "발행" })).toBeEnabled(); // busy of the old action does not lock the new year
  });
});
