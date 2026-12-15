import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerErrorMessage, loadFeeData, requestChange } from "../../lib/db/ledger";
import { notify } from "../../components/Toast";
import { makeCtx } from "../../test/orgFixtures";
import type { FeeData, Student, StudentStatus } from "../../types/ledger";
import FeesPage from "../FeesPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../components/Toast");

const stu = (id: number, student_no: string, name: string, status: StudentStatus = "enrolled", cohort = 2021): Student => ({
  id, org_id: 1, student_no, name, status, cohort, created_at: "", updated_at: `2026-12-13T00:00:0${id}.123456+00:00`,
});
const data: FeeData = {
  students: [stu(1, "2021000001", "김가나"), stu(2, "2021000002", "이다라", "leave"), stu(3, "2019000003", "박마바", "graduated", 2019)],
  fees: [{ id: 1, org_id: 1, cohort: 2021, amount: 300000, created_at: "", updated_at: "" }],
  payments: [{ id: 1, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" }],
  entries: [],
};

const renderPage = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <FeesPage ctx={ctx} />
    </MemoryRouter>,
  );
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const paste = (text: string) => fireEvent.change(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기"), { target: { value: text } });

beforeEach(() => {
  vi.mocked(loadFeeData).mockResolvedValue(data);
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(requestChange).mockResolvedValue(9);
});

describe("FeesPage", () => {
  it("명단을 읽을 수 없는 임원에게는 안내만 보이고 명단을 부르지 않는다", () => {
    renderPage(makeCtx({ canReadRoster: false }));
    expect(screen.getByText(/임원만 볼 수 있습니다/)).toBeInTheDocument();
    expect(loadFeeData).not.toHaveBeenCalled();
  });

  it("장부로 돌아가는 링크, 금액 요약 4칸, 두 탭(회비 기준 · 과거 납부)을 보여준다", async () => {
    renderPage();
    expect(screen.getByRole("link", { name: "← 장부" })).toHaveAttribute("href", "/ledger");
    expect(screen.getByRole("heading", { name: "회비 설정" })).toBeInTheDocument();
    const summary = await screen.findByLabelText("학생회비 요약");
    expect(summary).toHaveTextContent("받아야 할 금액");
    expect(summary).toHaveTextContent("미연결 입금");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["회비 기준", "과거 납부"]);
    expect(screen.getByRole("tab", { name: "회비 기준" })).toHaveAttribute("aria-selected", "true");
  });

  it("읽기 전용 연도에서는 회비 기준 요청 컨트롤과 과거 납부 입력이 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByLabelText("학생회비 요약");
    expect(screen.queryByRole("button", { name: "변경 요청" })).not.toBeInTheDocument();
    openTab("과거 납부");
    expect(screen.getByText("과거 납부는 진행 중인 연도의 임원만 요청할 수 있습니다.")).toBeInTheDocument();
  });

  it("명단 조회가 실패하면 오류와 다시 불러오기 버튼을 보이고, 누르면 다시 읽는다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockRejectedValueOnce(new Error("x"));
    renderPage();
    expect(await screen.findByText("학생 명단을 불러오지 못했습니다.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "명단 다시 불러오기" }));
    expect(await screen.findByLabelText("학생회비 요약")).toBeInTheDocument();
  });

  it("회비 기준 요청이 끝나면 승인 요청 안내를 알린다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    await user.type(screen.getByLabelText("입학년도"), "2026");
    await user.type(screen.getByLabelText("회비"), "300000");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(notify).toHaveBeenCalledWith("변경 요청을 등록했습니다. 승인되면 반영됩니다(승인 요청).");
  });

  it("회비 기준: 기준 없는 학번을 보여주고 cohort_fee 요청을 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    openTab("회비 기준");
    expect(screen.getByText("기준 없음").closest("tr")).toHaveTextContent("2019년도");
    await user.type(screen.getByLabelText("입학년도"), "2026");
    await user.type(screen.getByLabelText("회비"), "300000");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "cohort_fee", { cohort: 2026, amount: 300000 });
  });


  it("과거 납부: 요청 내용은 rows와 (적었을 때만) note뿐이다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    openTab("과거 납부");
    paste("학번\t금액\n2021000002\t\n");
    expect(screen.getByRole("region", { name: "미리보기" })).toHaveTextContent("1명 · 합계 300,000원");
    await user.selectOptions(screen.getByLabelText("근거"), "bank");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenLastCalledWith(2, "legacy_payments", { rows: [{ student_id: 2, amount: 300000, basis: "bank" }] });
    paste("학번\t금액\n2021000002\t-1000\n");
    await user.type(screen.getByLabelText(/메모/), " 2025 정산 ");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenLastCalledWith(2, "legacy_payments", {
      rows: [{ student_id: 2, amount: -1000, basis: "bank" }], // the basis choice stays for the next list
      note: "2025 정산",
    });
  });


  it("회비 기준: 2자리 연도(24)도 2024년도로 변환해 요청하고, 기준 설정 버튼으로 바로 채운다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    openTab("회비 기준");
    await user.click(screen.getByRole("button", { name: "기준 설정" }));
    expect(screen.getByLabelText("입학년도")).toHaveValue("2019");
    await user.clear(screen.getByLabelText("입학년도"));
    await user.type(screen.getByLabelText("입학년도"), "24");
    expect(screen.getByText("→ 2024년도로 저장")).toBeInTheDocument();
    await user.type(screen.getByLabelText("회비"), "250000");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "cohort_fee", { cohort: 2024, amount: 250000 });
  });


  it("과거 납부: 학번 기준 회비와 다른 금액이 있으면 불일치 경고를 보여준다", async () => {
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    openTab("과거 납부");
    paste("학번\t금액\n2021000002\t250000\n");
    expect(screen.getByRole("status")).toHaveTextContent("학번 기준 회비와 다른 금액이 1건 있습니다");
    expect(screen.getByText(/2021000002 이다라 \(2021년도\) · 입력 250,000원 \/ 기준 300,000원 \(−50,000원\)/)).toBeInTheDocument();
  });

  it("회비 기준 요청 뒤 재조회가 실패해 옛 명단이 남아 있는 동안에는 요청 버튼이 잠겨 있다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValueOnce(data).mockRejectedValueOnce(new Error("x"));
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    await user.type(screen.getByLabelText("입학년도"), "2026");
    await user.type(screen.getByLabelText("회비"), "300000");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(await screen.findByText("학생 명단을 불러오지 못했습니다.")).toBeInTheDocument();
    // The form was emptied by the success: filled in again, only the lock keeps the button off
    await user.type(screen.getByLabelText("입학년도"), "2027");
    await user.type(screen.getByLabelText("회비"), "310000");
    expect(screen.getByRole("button", { name: "변경 요청" })).toBeDisabled();
  });
});
