import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addEventParticipants, loadEventData, removeEventParticipant } from "../../lib/db/events";
import { ledgerErrorMessage, listEvents, loadFeeData, requestChange } from "../../lib/db/ledger";
import { notify } from "../../components/Toast";
import { answer, mountConfirm } from "../../test/confirm";
import { makeCtx } from "../../test/orgFixtures";
import type { EventFee, EventParticipant, EventPayment, FeeData, LedgerEvent, Student } from "../../types/ledger";
import EventsPage from "../EventsPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/events");
vi.mock("../../components/Toast");

const ev = (id: number, name: string, hidden = false): LedgerEvent => ({ id, org_id: 1, fiscal_year_id: 2, name, hidden, created_at: "" });
const stu = (id: number, student_no: string, name: string): Student => ({
  id, org_id: 1, student_no, name, status: "enrolled", cohort: 2026, created_at: "", updated_at: "", entry_type: "regular",
});
const feeData: FeeData = {
  students: [stu(1, "2026000001", "김가나"), stu(2, "2026000002", "이다라"), stu(3, "2026000003", "박마바")],
  fees: [{ id: 1, org_id: 1, cohort: 2026, amount: 300000, created_at: "", updated_at: "" }],
  payments: [{ id: 9, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" }],
  entries: [], refunds: [], refundEntries: [], openRefunds: [],
};
const efee = (participant_kind: EventFee["participant_kind"], amount: number): EventFee => ({
  id: amount + 1, org_id: 1, fiscal_year_id: 2, event_id: 5, participant_kind, amount, created_at: "", updated_at: "",
});
const part = (id: number, over: Partial<EventParticipant>): EventParticipant => ({
  id, org_id: 1, fiscal_year_id: 2, event_id: 5, kind: "student", student_id: null, name: null, created_at: "", ...over,
});
const link = (participant_id: number, transaction_id: number, amount: number): EventPayment => ({
  id: participant_id * 100 + transaction_id, org_id: 1, participant_id, transaction_id, amount, created_at: "",
});
const eventData = {
  fees: [efee("student_paid", 10000), efee("student_unpaid", 15000), efee("faculty", 0)],
  participants: [
    part(10, { student_id: 1 }), // 학생회비 완납 → 10,000
    part(11, { student_id: 2 }), // 미납 → 15,000
    part(12, { kind: "faculty", name: "김교수" }),
    part(13, { kind: "external", name: "이외부" }), // no standard
  ],
  payments: [link(10, 7, 15000), link(11, 7, 5000), link(11, 8, 99999)], // tx 8 is not approved
  approvedIds: new Set([7]),
};

const renderPage = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <EventsPage ctx={ctx} />
    </MemoryRouter>,
  );

beforeEach(() => {
  mountConfirm();
  vi.mocked(listEvents).mockResolvedValue([ev(5, "MT"), ev(6, "옛 행사", true)]);
  vi.mocked(loadFeeData).mockResolvedValue(feeData);
  vi.mocked(loadEventData).mockResolvedValue(eventData);
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(requestChange).mockResolvedValue(9);
  vi.mocked(addEventParticipants).mockReset().mockResolvedValue(1);
  vi.mocked(removeEventParticipant).mockReset().mockResolvedValue();
});

describe("EventsPage", () => {
  it("참가비 기준 4종을 보이고, 없는 기준은 '기준 없음', 0원은 '면제'로 보인다", async () => {
    renderPage();
    const table = await screen.findByRole("table", { name: "참가비 기준" });
    const row = (name: string) => within(table).getByText(name).closest("tr")!;
    expect(row("학생(학생회비 납부)")).toHaveTextContent("10,000원");
    expect(row("교수")).toHaveTextContent("면제(0원)");
    expect(row("외부")).toHaveTextContent("기준 없음");
  });

  it("참가자별 적용 참가비·납부·상태를 보이고, 미승인 거래의 연결은 납부로 세지 않는다", async () => {
    renderPage();
    const table = await screen.findByRole("table", { name: "참가자 목록" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    expect(row("2026000001 김가나")).toHaveTextContent("완납(차액 발생)학생(학생회비 납부)10,000원15,000원");
    expect(row("2026000002 이다라")).toHaveTextContent("부분 납부학생(학생회비 미납)15,000원5,000원");
    expect(row("김교수")).toHaveTextContent("면제");
    expect(row("이외부")).toHaveTextContent("참가비 기준 없음");
    expect(screen.getByText(/받을 금액 25,000원 · 낸 금액 20,000원 · 미납액 10,000원 · 미납·부분 납부 1명/)).toBeInTheDocument();
    expect(screen.queryByText(/돌려/)).toBeNull(); // event fees are not refunded
  });

  it("회비 기준이 없는 학번의 학생은 미납 단가에 '회비 기준 없음' 배지를 단다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({ ...feeData, fees: [] });
    renderPage();
    const table = await screen.findByRole("table", { name: "참가자 목록" });
    const row = within(table).getByText("2026000001 김가나").closest("tr")!;
    expect(row).toHaveTextContent("학생(학생회비 미납)");
    expect(row).toHaveTextContent("회비 기준 없음");
  });

  it("명단을 읽을 수 없으면 참가비 기준만 보이고 참가자·납부는 조회도 표시도 하지 않는다", async () => {
    renderPage(makeCtx({ canReadRoster: false }));
    await screen.findByRole("table", { name: "참가비 기준" });
    expect(loadEventData).toHaveBeenCalledWith(1, 2, false);
    expect(loadFeeData).not.toHaveBeenCalled();
    expect(screen.queryByRole("table", { name: "참가자 목록" })).toBeNull();
    expect(screen.queryByText("참가자 등록")).toBeNull();
    expect(screen.getByText(/참가자와 납부 현황은/)).toBeInTheDocument();
  });

  it("기준 변경은 event_fee 요청으로 보낸다(0원 면제 포함)", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("table", { name: "참가비 기준" });
    await user.type(screen.getByLabelText("외부 새 금액"), "20,000");
    await user.click(within(screen.getByLabelText("외부 새 금액").closest("tr")!).getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "event_fee", { event_id: 5, kind: "external", amount: 20000 });
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("변경 요청을 등록했습니다"));
    await waitFor(() => expect(screen.getByLabelText("교수 새 금액")).toBeEnabled());
    await user.type(screen.getByLabelText("교수 새 금액"), "0");
    await user.click(within(screen.getByLabelText("교수 새 금액").closest("tr")!).getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenLastCalledWith(2, "event_fee", { event_id: 5, kind: "faculty", amount: 0 });
  });

  it("잘못된 금액은 오류를 보이고 요청 버튼을 막는다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("table", { name: "참가비 기준" });
    await user.type(screen.getByLabelText("외부 새 금액"), "1.5");
    expect(screen.getByRole("alert")).toHaveTextContent("정수");
    expect(within(screen.getByLabelText("외부 새 금액").closest("tr")!).getByRole("button", { name: "변경 요청" })).toBeDisabled();
  });

  it("학생·교수·외부를 모아 등록하고, 이미 등록되어 건너뛴 수를 알린다", async () => {
    vi.mocked(addEventParticipants).mockResolvedValue(2);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("table", { name: "참가자 목록" });
    await user.type(screen.getByLabelText("학생 검색 (학번·이름)"), "박마");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.type(screen.getByLabelText("이름"), "최교수");
    await user.click(screen.getByRole("button", { name: "이름으로 추가" }));
    await user.type(screen.getByLabelText("학생 검색 (학번·이름)"), "김가");
    expect(screen.queryByRole("button", { name: "추가" })).toBeNull(); // 김가나 is registered already
    await user.click(screen.getByRole("button", { name: "2명 등록" }));
    await waitFor(() => expect(addEventParticipants).toHaveBeenCalledWith(5, [{ kind: "student", student_id: 3 }, { kind: "faculty", name: "최교수" }]));
    expect(notify).toHaveBeenCalledWith("참가자 2명을 등록했습니다.");
    vi.mocked(addEventParticipants).mockResolvedValue(1);
    await user.type(await screen.findByLabelText("이름"), "최교수");
    await user.click(screen.getByRole("button", { name: "이름으로 추가" }));
    await user.clear(screen.getByLabelText("학생 검색 (학번·이름)"));
    await user.type(screen.getByLabelText("학생 검색 (학번·이름)"), "박마");
    await user.click(screen.getByRole("button", { name: "추가" }));
    await user.click(screen.getByRole("button", { name: "2명 등록" }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith("참가자 1명을 등록했습니다. 1명은 이미 등록되어 건너뛰었습니다."));
  });

  it("참가자 빼기는 확인을 묻고, 거절하면 호출하지 않는다. DB가 거부하면 그 문구를 보인다", async () => {
    vi.mocked(removeEventParticipant).mockRejectedValueOnce(new Error("납부가 연결된 참가자는 뺄 수 없습니다"));
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByRole("table", { name: "참가자 목록" });
    const button = () => within(within(table).getByText("김교수").closest("tr")!).getByRole("button", { name: "빼기" });
    await user.click(button());
    expect(await answer("취소")).toBe("참가자에서 뺄까요?\n김교수");
    expect(removeEventParticipant).not.toHaveBeenCalled();
    await user.click(button());
    await answer("참가자 빼기");
    expect(removeEventParticipant).toHaveBeenCalledWith(12);
    expect(await screen.findByRole("alert")).toHaveTextContent("납부가 연결된 참가자는 뺄 수 없습니다");
  });

  it.each([
    ["숨긴 행사", makeCtx(), [ev(6, "옛 행사", true)]],
    ["읽기 전용 연도", makeCtx({ readOnlyReason: "closed" }), [ev(5, "MT")]],
  ] as const)("%s에서는 요청·등록·빼기 컨트롤이 없다", async (_name, ctx, events) => {
    vi.mocked(listEvents).mockResolvedValue([...events]);
    vi.mocked(loadEventData).mockResolvedValue({ ...eventData, participants: eventData.participants.map((p) => ({ ...p, event_id: events[0].id })) });
    renderPage(ctx);
    await screen.findByRole("table", { name: "참가자 목록" });
    expect(screen.queryByLabelText("외부 새 금액")).toBeNull();
    expect(screen.queryByText("참가자 등록")).toBeNull();
    expect(screen.queryByRole("button", { name: "빼기" })).toBeNull();
  });

  it("행사가 없으면 안내만 보인다", async () => {
    vi.mocked(listEvents).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/이 연도에 행사가 없습니다/)).toBeInTheDocument();
  });

  it("행사를 바꾸면 그 행사의 기준·참가자만 보인다", async () => {
    vi.mocked(listEvents).mockResolvedValue([ev(5, "MT"), ev(7, "총회")]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("table", { name: "참가자 목록" });
    await user.selectOptions(screen.getByLabelText("행사"), "7");
    expect(screen.queryByRole("table", { name: "참가자 목록" })).toBeNull();
    expect(screen.getByText("등록된 참가자가 없습니다.")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "참가비 기준" })).getAllByText("기준 없음")).toHaveLength(4);
  });

  it("불러오기에 실패하면 다시 불러오기 버튼을 보인다", async () => {
    vi.mocked(loadEventData).mockRejectedValueOnce(new Error("x"));
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("불러오지 못했습니다");
    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("table", { name: "참가비 기준" })).toBeInTheDocument();
  });
});
