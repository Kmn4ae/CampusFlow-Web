import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { importRoster, ledgerErrorMessage, loadFeeData, requestChange, updateStudent } from "../../lib/db/ledger";
import { notify } from "../../components/Toast";
import { makeCtx } from "../../test/orgFixtures";
import type { FeeData, Student, StudentStatus } from "../../types/ledger";
import StudentsPage from "../StudentsPage";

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
      <StudentsPage ctx={ctx} />
    </MemoryRouter>,
  );
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const paste = (text: string) => fireEvent.change(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기"), { target: { value: text } });

beforeEach(() => {
  vi.mocked(loadFeeData).mockResolvedValue(data);
  vi.mocked(ledgerErrorMessage).mockImplementation((e) => e?.message ?? "");
  vi.mocked(importRoster).mockResolvedValue({ added: 1, updated: 1, unknown: 0 });
  vi.mocked(requestChange).mockResolvedValue(9);
  vi.mocked(updateStudent).mockResolvedValue();
});

describe("StudentsPage", () => {
  it("명단을 읽을 수 없는 임원에게는 안내만 보이고 명단을 부르지 않는다", () => {
    renderPage(makeCtx({ canReadRoster: false }));
    expect(screen.getByText(/임원만 볼 수 있습니다/)).toBeInTheDocument();
    expect(loadFeeData).not.toHaveBeenCalled();
  });

  it("명단: 납부 상태를 보여주고 학번·이름으로 찾는다", async () => {
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText("김가나")).closest("tr")!;
    expect(within(row).getByText("완납")).toBeInTheDocument();
    expect(within(screen.getByText("박마바").closest("tr")!).getByText("회비 기준 없음")).toBeInTheDocument();
    await user.type(screen.getByLabelText("학번·이름 검색"), "이다");
    expect(screen.queryByText("김가나")).not.toBeInTheDocument();
    expect(screen.getByText("이다라")).toBeInTheDocument();
  });

  it("학생 수정: 이름·학적은 불러온 updated_at 그대로 고치고, 회비 기준 연도는 변경 요청으로 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText("이다라")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "수정" }));
    await user.selectOptions(screen.getByLabelText("학적"), "enrolled");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(updateStudent).toHaveBeenCalledWith(data.students[1], "이다라", "enrolled");
    expect(notify).toHaveBeenCalledWith("학생 정보를 고쳤습니다.");
    await user.click(within((await screen.findByText("이다라")).closest("tr")!).getByRole("button", { name: "수정" }));
    await user.clear(screen.getByLabelText("회비 기준 연도"));
    await user.type(screen.getByLabelText("회비 기준 연도"), "2020");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "student_cohort", { student_id: 2, cohort: 2020 });
  });

  it("명단 올리기: 고른 세 열만 보내고, 미리보기 뒤 상태 확인 필요가 생기면 확인을 받는다", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    await screen.findByText("김가나");
    openTab("명단 올리기");
    // 이다라 (휴학) is missing from the file: unknown; 박마바 (졸업) is kept
    paste("학번\t성명\t학적상태\t전화번호\n2021000001\t김가나\t재학\t010-0000-0000\n2026000004\t정자차\t휴학생\t010-1111-1111\n");
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(preview).toHaveTextContent("추가 1명 · 변경 0명 · 상태 확인 필요로 바뀜 1명");
    expect(screen.getByRole("radio", { name: /앞 4자리/ })).toBeChecked();
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2026 1명");
    fireEvent.click(screen.getByRole("radio", { name: /앞 2자리/ })); // a wrong choice shows at once
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2020 1명");
    fireEvent.click(screen.getByRole("radio", { name: /앞 4자리/ }));
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    expect(confirm).toHaveBeenCalled();
    expect(importRoster).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    expect(importRoster).toHaveBeenCalledWith(
      1,
      [
        { student_no: "2021000001", name: "김가나", status: "enrolled" },
        { student_no: "2026000004", name: "정자차", status: "leave" },
      ],
      4,
    );
    expect(await screen.findByText(/^명단은|^학과 명단 전체를/)).toBeInTheDocument();
    expect(notify).toHaveBeenCalledWith("명단을 반영했습니다. 추가 1명 · 변경 1명 · 상태 확인 필요 0명");
  });

  it("명단 올리기: 오류가 있으면 줄 번호를 보여주고 반영할 수 없다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openTab("명단 올리기");
    paste("학번,이름\n2021000001,김가나\n2021000001,김가나\n");
    expect(screen.getByRole("alert")).toHaveTextContent("2번째 줄: 학번이 앞줄과 겹칩니다.");
    expect(screen.getByRole("button", { name: "반영" })).toBeDisabled();
  });

  it("회비 기준: 기준 없는 학번을 보여주고 cohort_fee 요청을 보낸다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("김가나");
    openTab("회비 기준");
    expect(screen.getByText("기준 없음").closest("tr")).toHaveTextContent("2019");
    await user.type(screen.getByLabelText("학번(입학년도)"), "2026");
    await user.type(screen.getByLabelText("회비"), "300000");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "cohort_fee", { cohort: 2026, amount: 300000 });
  });

  it("과거 납부: 요청 내용은 rows와 (적었을 때만) note뿐이다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("김가나");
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

  it("읽기 전용 연도에서는 명단을 보여주되 쓰기 컨트롤은 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByText("김가나");
    expect(screen.queryByRole("button", { name: "수정" })).not.toBeInTheDocument();
    openTab("명단 올리기");
    expect(screen.getByText("명단은 진행 중인 연도의 임원만 올릴 수 있습니다.")).toBeInTheDocument();
    openTab("회비 기준");
    expect(screen.queryByRole("button", { name: "변경 요청" })).not.toBeInTheDocument();
  });
});
