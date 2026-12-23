import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelRequest, ledgerErrorMessage, listCategories, listEvents, listRequests, rejectRequest,
  requestActions, requestStudentNames, signRequest,
} from "../../lib/db/ledger";
import { notify } from "../Toast";
import { answer, mountConfirm } from "../../test/confirm";
import { makeCtx } from "../../test/orgFixtures";
import type { ChangeRequest, RequestAction } from "../../types/ledger";
import RequestsPanel from "../RequestsPanel";

vi.mock("../../lib/db/ledger");
vi.mock("../Toast");

const req = (id: number, over: Partial<ChangeRequest> = {}): ChangeRequest => ({
  id, org_id: 1, fiscal_year_id: 2, kind: "category_add", payload: { kind: "expense", name: "회의비" },
  status: "approving", author_id: "u1", rejected_reason: "", stage_entered_at: "", decided_at: null,
  created_at: "2026-04-01T01:00:00+00:00", updated_at: "2026-04-02T03:04:05.123456+00:00", ...over,
});

function renderPanel(ctx = makeCtx(), actions: RequestAction[] = [], requests: ChangeRequest[] = []) {
  vi.mocked(listRequests).mockResolvedValue({ requests, names: new Map([["u1", "김철수"]]) });
  vi.mocked(requestActions).mockResolvedValue(actions);
  render(
    <MemoryRouter>
      <RequestsPanel ctx={ctx} />
    </MemoryRouter>,
  );
  return ctx;
}

beforeEach(() => {
  mountConfirm();
  vi.mocked(listCategories).mockResolvedValue([]);
  vi.mocked(listEvents).mockResolvedValue([]);
  vi.mocked(requestStudentNames).mockResolvedValue(new Map());
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(rejectRequest).mockResolvedValue();
  vi.mocked(cancelRequest).mockResolvedValue();
  vi.mocked(signRequest).mockResolvedValue("approving");
});

describe("RequestsPanel", () => {
  it("대기 중 요청 행은 requestActions의 버튼만 보여준다", async () => {
    renderPanel(makeCtx(), ["approve", "cancel"], [req(1), req(2, { status: "approved" })]);
    expect(await screen.findByRole("button", { name: "승인" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "요청 취소" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "반려" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "확인" })).not.toBeInTheDocument();
    expect(requestActions).toHaveBeenCalledTimes(1);
    expect(requestActions).toHaveBeenCalledWith(1);
  });

  it("기본은 대기 중인 요청만, 전체 이력 버튼으로 완료·반려·취소된 요청까지 본다", async () => {
    const user = userEvent.setup();
    renderPanel(makeCtx(), [], [
      req(1),
      req(2, { status: "approved", payload: { kind: "income", name: "후원" } }),
      req(3, { status: "rejected", rejected_reason: "중복", payload: { kind: "income", name: "기타" } }),
    ]);
    expect(await screen.findByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
    expect(screen.queryByText("항목 추가: 수입 · 후원")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "전체 이력 보기" }));
    expect(screen.getByText("항목 추가: 수입 · 후원")).toBeInTheDocument();
    expect(screen.getByText("반려 사유: 중복")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "대기 중만 보기" }));
    expect(screen.queryByText("항목 추가: 수입 · 후원")).not.toBeInTheDocument();
  });

  it("대기 중인 요청이 없어도 전체 이력 버튼이 보이고, 눌러 지난 요청을 연다", async () => {
    const user = userEvent.setup();
    renderPanel(makeCtx(), [], [req(2, { status: "approved" })]);
    expect(await screen.findByText("대기 중인 변경 요청이 없습니다.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "전체 이력 보기" }));
    expect(screen.getByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
    expect(requestActions).not.toHaveBeenCalled(); // nothing waiting: no action lookups
  });

  it("요청이 하나도 없으면 안내만 보인다", async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByText("대기 중인 변경 요청이 없습니다.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "전체 이력 보기" }));
    expect(screen.getByText("변경 요청이 없습니다.")).toBeInTheDocument();
  });

  it("읽기 전용 연도는 요청 버튼을 숨기고 내용은 보여준다", async () => {
    renderPanel(makeCtx({ readOnlyReason: "closed" }), ["approve", "reject"], [req(1)]);
    expect(await screen.findByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "승인" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("반려 사유")).not.toBeInTheDocument();
  });

  it("반려는 공백 사유면 비활성이고, 불러온 요청 원본으로 호출한다", async () => {
    const user = userEvent.setup();
    const r = req(1);
    renderPanel(makeCtx(), ["reject"], [r]);
    const reject = await screen.findByRole("button", { name: "반려" });
    const reason = screen.getByLabelText("반려 사유");
    await user.type(reason, "   ");
    expect(reject).toBeDisabled();
    await user.type(reason, "중복");
    await user.click(reject);
    expect(rejectRequest).toHaveBeenCalledWith(r, "   중복");
    expect(vi.mocked(rejectRequest).mock.calls[0][0].updated_at).toBe("2026-04-02T03:04:05.123456+00:00");
  });

  it("승인되어 반영되면 ctx.reload를 부른다", async () => {
    const user = userEvent.setup();
    vi.mocked(signRequest).mockResolvedValue("approved");
    const ctx = renderPanel(makeCtx(), ["approve"], [req(1)]);
    await user.click(await screen.findByRole("button", { name: "승인" }));
    expect(signRequest).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(ctx.reload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("승인했습니다. 변경이 반영되었습니다.");
  });

  it("아직 승인 대기면 ctx.reload를 부르지 않는다", async () => {
    const user = userEvent.setup();
    const ctx = renderPanel(makeCtx(), ["confirm"], [req(1, { status: "confirming" })]);
    await user.click(await screen.findByRole("button", { name: "확인" }));
    expect(signRequest).toHaveBeenCalled();
    expect(ctx.reload).not.toHaveBeenCalled();
  });

  it("요청 취소는 어떤 요청인지 묻고, 닫으면 호출하지 않는다", async () => {
    const user = userEvent.setup();
    renderPanel(makeCtx(), ["cancel"], [req(1)]);
    const cancel = await screen.findByRole("button", { name: "요청 취소" });
    await user.click(cancel);
    expect(await answer("닫기")).toBe("변경 요청을 취소할까요?\n항목 추가: 지출 · 회의비");
    expect(cancelRequest).not.toHaveBeenCalled();
    await user.click(cancel);
    await answer("요청 취소");
    expect(cancelRequest).toHaveBeenCalledWith(1);
  });

  it("처리가 실패하면 한국어 오류를 보여주고 목록은 그대로다", async () => {
    const user = userEvent.setup();
    vi.mocked(signRequest).mockRejectedValue(new Error("화면이 오래되었습니다. 새로고침해 주세요."));
    renderPanel(makeCtx(), ["approve"], [req(1)]);
    await user.click(await screen.findByRole("button", { name: "승인" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("화면이 오래되었습니다");
    expect(notify).not.toHaveBeenCalled();
  });

  it("학생 요청은 명단을 읽을 수 있을 때 이름(학번)으로 보여준다", async () => {
    vi.mocked(requestStudentNames).mockResolvedValue(new Map([[9, "김가나(2026000009)"]]));
    renderPanel(makeCtx(), [], [req(1, { kind: "student_cohort", payload: { student_id: 9, cohort: 2025 } })]);
    expect(await screen.findByText("회비 기준 연도 변경: 김가나(2026000009) → 2025년도")).toBeInTheDocument();
  });

  it("입학 구분 변경 요청은 이름(학번)과 구분으로 보여 주고, 명단을 읽을 수 없으면 목록에서 뺀다", async () => {
    vi.mocked(requestStudentNames).mockResolvedValue(new Map([[9, "김가나(2026000009)"]]));
    const list = [req(1, { kind: "student_entry_type", payload: { student_id: 9, entry_type: "transfer" } }), req(2)];
    renderPanel(makeCtx(), [], list);
    expect(await screen.findByText("입학 구분 변경: 김가나(2026000009) → 편입")).toBeInTheDocument();
    cleanup();
    vi.mocked(requestStudentNames).mockClear();
    renderPanel(makeCtx({ canReadRoster: false }), [], list);
    expect(await screen.findByText(/회의비/)).toBeInTheDocument();
    expect(screen.queryByText(/입학 구분 변경/)).not.toBeInTheDocument();
    expect(requestStudentNames).not.toHaveBeenCalled();
  });

  it("환불 세칙 요청은 요율·기한·단위·개인 물품을 보여 준다", async () => {
    const policy = {
      regular: { rates: [1, 0.7, 0] }, transfer: { rates: [1, 0.4] }, early_days: 14, rounding_unit: 1000,
      personal_items: [{ name: "과잠", unit_cost: 50000 }],
    };
    renderPanel(makeCtx(), [], [req(1, { kind: "fee_policy", payload: { policy } })]);
    const text = (await screen.findByText(/환불 세칙/)).textContent ?? "";
    expect(text).toContain("100%, 70%, 0%");
    expect(text).toContain("14일");
    expect(text).toContain("과잠");
  });

  it("과거 납부 요청은 명단 열람 가능 임원에게만 펼쳐 보는 상세 목록(이름·학번·금액·근거·메모)을 보여준다", async () => {
    vi.mocked(requestStudentNames).mockResolvedValue(new Map([[9, "김가나(2023000009)"]]));
    const legacyReq = req(1, {
      kind: "legacy_payments",
      payload: {
        rows: [
          { student_id: 9, amount: 100000, basis: "excel" },
          { student_id: 10, amount: -10000, basis: "none" },
        ],
        note: "초기 정산",
      },
    });
    renderPanel(makeCtx({ canReadRoster: true }), [], [legacyReq]);
    expect(await screen.findByText("명단 상세 보기 (2명)")).toBeInTheDocument();
    expect(await screen.findByText("김가나(2023000009)")).toBeInTheDocument(); // names arrive just after the rows
    expect(screen.getByText("학생 #10")).toBeInTheDocument();
    expect(screen.getByText("100,000원 · 기존 엑셀")).toBeInTheDocument();
    expect(screen.getByText("-10,000원 · 근거 없음(초기 조정)")).toBeInTheDocument();
    expect(screen.getByText("메모: 초기 정산")).toBeInTheDocument();
    cleanup();
    renderPanel(makeCtx({ canReadRoster: false }), [], [legacyReq]);
    await screen.findByText("과거 납부: 2명 · 합계 90,000원");
    expect(screen.queryByText(/명단 상세 보기/)).not.toBeInTheDocument();
  });

  it("연도가 바뀌면 그 연도의 요청을 다시 불러온다", async () => {
    renderPanel(makeCtx(), [], [req(1)]);
    await screen.findByText("항목 추가: 지출 · 회의비");
    expect(within(screen.getByRole("table", { name: "변경 요청 목록" })).getAllByRole("row")).toHaveLength(2);
    expect(listRequests).toHaveBeenCalledWith(2);
  });

  it("한 요청의 처리 가능 조회가 실패해도 나머지 요청은 그대로 보이고, 그 요청만 버튼이 없다", async () => {
    vi.mocked(listRequests).mockResolvedValue({
      requests: [req(1), req(2, { payload: { kind: "income", name: "후원" } })],
      names: new Map([["u1", "김철수"]]),
    });
    vi.mocked(requestActions).mockImplementation((id) => (id === 1 ? Promise.reject(new Error("x")) : Promise.resolve(["approve"])));
    render(<MemoryRouter><RequestsPanel ctx={makeCtx()} /></MemoryRouter>);
    expect(await screen.findByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
    expect(screen.getByText("항목 추가: 수입 · 후원")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "승인" })).toHaveLength(1);
  });

  it("목록을 읽지 못하면 오류와 다시 불러오기 버튼을 보이고, 누르면 다시 읽는다", async () => {
    const user = userEvent.setup();
    vi.mocked(listRequests).mockRejectedValueOnce(new Error("x")).mockResolvedValue({ requests: [req(1)], names: new Map() });
    vi.mocked(requestActions).mockResolvedValue([]);
    render(<MemoryRouter><RequestsPanel ctx={makeCtx()} /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("변경 요청을 불러오지 못했습니다.");
    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByText("항목 추가: 지출 · 회의비")).toBeInTheDocument();
  });

  it("대기 중인 학생 요청이 없으면 그 요청의 이름 조회를 하지 않고, 전체 이력을 열면 그때 가져온다", async () => {
    const user = userEvent.setup();
    vi.mocked(requestStudentNames).mockImplementation(async (rs) =>
      rs.some((r) => r.kind === "student_cohort") ? new Map([[9, "김가나(2026000009)"]]) : new Map(),
    );
    const done = req(1, { kind: "student_cohort", status: "approved", payload: { student_id: 9, cohort: 2025 } });
    renderPanel(makeCtx(), [], [done, req(2)]);
    await screen.findByText(/회의비/);
    await waitFor(() => expect(requestStudentNames).toHaveBeenCalled());
    // only what is on screen was looked up: the pending request, which names no student
    expect(vi.mocked(requestStudentNames).mock.calls.every(([rs]) => rs.every((r) => r.kind !== "student_cohort"))).toBe(true);
    await user.click(screen.getByRole("button", { name: "전체 이력 보기" }));
    expect(await screen.findByText("회비 기준 연도 변경: 김가나(2026000009) → 2025년도")).toBeInTheDocument();
  });

  it("처리한 뒤 목록을 다시 읽는 동안은 버튼을 잠근다(같은 요청을 한 번 더 누를 수 없다)", async () => {
    const user = userEvent.setup();
    renderPanel(makeCtx(), ["approve"], [req(1)]);
    const button = await screen.findByRole("button", { name: "승인" });
    vi.mocked(listRequests).mockReturnValue(new Promise(() => {})); // the reload never arrives
    await user.click(button);
    await waitFor(() => expect(listRequests).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "승인" })).toBeDisabled();
    expect(signRequest).toHaveBeenCalledTimes(1);
  });
});
