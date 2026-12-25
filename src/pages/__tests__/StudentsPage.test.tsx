import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { importRoster, ledgerErrorMessage, loadFeeData, requestChange, updateStudent } from "../../lib/db/ledger";
import { notify } from "../../components/Toast";
import { answer, mountConfirm } from "../../test/confirm";
import { makeCtx } from "../../test/orgFixtures";
import type { FeeData, Student, StudentStatus } from "../../types/ledger";
import StudentsPage from "../StudentsPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../components/Toast");

const stu = (id: number, student_no: string, name: string, status: StudentStatus = "enrolled", cohort = 2021): Student => ({
  id, org_id: 1, student_no, name, status, cohort, created_at: "", updated_at: `2026-12-13T00:00:0${id}.123456+00:00`, entry_type: "regular",
});
const data: FeeData = {
  students: [stu(1, "2021000001", "김가나"), stu(2, "2021000002", "이다라", "leave"), stu(3, "2019000003", "박마바", "graduated", 2019)],
  fees: [{ id: 1, org_id: 1, cohort: 2021, amount: 300000, created_at: "", updated_at: "" }],
  payments: [{ id: 1, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" }],
  entries: [], refunds: [], refundEntries: [], openRefunds: [],
};

const renderPage = (ctx = makeCtx()) =>
  render(
    <MemoryRouter>
      <StudentsPage ctx={ctx} />
    </MemoryRouter>,
  );
const openImport = () => fireEvent.click(screen.getByRole("button", { name: "+ 명단 올리기" }));
const paste = (text: string) => fireEvent.change(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기"), { target: { value: text } });

beforeEach(() => {
  mountConfirm();
  vi.mocked(notify).mockClear();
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

  it("명단이 100명을 넘으면 100명씩 보여 주고, 검색·필터를 바꾸면 처음 100명으로 돌아간다", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 250 }, (_, i) => stu(i + 1, `2021${String(i + 1).padStart(6, "0")}`, `학생${i + 1}`));
    vi.mocked(loadFeeData).mockResolvedValue({ ...data, students: many });
    renderPage();
    await screen.findByText("학생1");
    expect(screen.getAllByRole("row")).toHaveLength(101); // header + 100
    expect(screen.queryByText("학생101")).toBeNull();
    await user.click(screen.getByRole("button", { name: /100명 더 보기 \(100 \/ 250명 표시 중\)/ }));
    expect(screen.getAllByRole("row")).toHaveLength(201);
    await user.click(screen.getByRole("button", { name: /50명 더 보기 \(200 \/ 250명 표시 중\)/ }));
    expect(screen.getAllByRole("row")).toHaveLength(251);
    expect(screen.queryByRole("button", { name: /더 보기/ })).toBeNull();
    await user.type(screen.getByLabelText("학번·이름 검색"), "학생"); // searching starts over
    expect(screen.getAllByRole("row")).toHaveLength(101);
    expect(screen.getByRole("button", { name: /100명 더 보기 \(100 \/ 250명 표시 중\)/ })).toBeInTheDocument();
  });

  it("명단 올리기: 큰 명단도 미리보기는 200줄만 그리고 전체 인원은 그대로 센다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    const lines = Array.from({ length: 450 }, (_, i) => `2024${String(i + 1).padStart(6, "0")}\t신입${i + 1}`).join("\n");
    paste(`학번\t이름\n${lines}`);
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(within(preview).getByText("추가 450명")).toBeInTheDocument();
    const added = within(preview).getByText("추가 450명").closest("details")!;
    expect(within(added).getAllByRole("listitem")).toHaveLength(201); // 200 lines + "외 250명"
    expect(within(preview).getByText("외 250명")).toBeInTheDocument();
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

  it("입학 구분(일반·편입)을 보여 주고, 바꾸려면 student_entry_type 변경 요청으로 보낸다(같은 값이면 막는다)", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValue({ ...data, students: [{ ...data.students[0], entry_type: "transfer" }, ...data.students.slice(1)] });
    renderPage();
    const row = (await screen.findByText("김가나")).closest("tr")!;
    expect(within(row).getByText("편입")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "수정" }));
    expect(screen.getByRole("button", { name: "입학 구분 변경 요청" })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("입학 구분"), "regular");
    await user.click(screen.getByRole("button", { name: "입학 구분 변경 요청" }));
    expect(requestChange).toHaveBeenCalledWith(2, "student_entry_type", { student_id: 1, entry_type: "regular" });
    expect(updateStudent).not.toHaveBeenCalled(); // entry type never goes through update_student
  });

  it("전출·전과 학적: 목록에 라벨이 보이고 학적 필터로 찾으며, 환불 뒤 0원이 된 학생은 금액 불일치로 세지 않는다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValue({
      ...data,
      students: [...data.students, stu(4, "2021000004", "최전출", "transferred_out")],
      payments: [
        ...data.payments,
        { id: 8, org_id: 1, student_id: 4, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" },
      ],
      refunds: [{ id: 1, org_id: 1, fiscal_year_id: 2, student_id: 4, transaction_id: 70, policy_id: null, reason: "transferred_out", consumed_semesters: 0, deducted_items: [], applied_rate: 1, calculated_amount: 300000, applied_rule_snapshot: {}, created_at: "" }],
      refundEntries: [{ id: 70, amount: 300000 }],
    });
    renderPage();
    const row = (await screen.findByText("최전출")).closest("tr")!;
    expect(within(row).getByText("전출·전과")).toBeInTheDocument();
    expect(within(row).getByText(/환불 300,000원/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("학적 상태"), "transferred_out");
    expect(screen.queryByText("김가나")).not.toBeInTheDocument();
    expect(screen.getByText("최전출")).toBeInTheDocument();
  });

  it("명단 올리기: 고른 세 열만 보내고, 미리보기 뒤 상태 확인 필요가 생기면 확인을 받는다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    // 이다라 (휴학) is missing from the file: unknown; 박마바 (졸업) is kept
    paste("학번\t성명\t학적상태\t전화번호\n2021000001\t김가나\t재학\t010-0000-0000\n2026000004\t정자차\t휴학생\t010-1111-1111\n");
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(preview).toHaveTextContent("추가 1명 · 변경 0명 · 상태 확인 필요로 바뀜 1명");
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2026년도 1명");
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    expect(await answer("취소")).toBe("학생 1명의 상태가 바뀝니다\n파일에 없는 재학·휴학 학생이 '상태 확인 필요'로 바뀝니다. 학과 전체 명단인지 확인해 주세요.");
    expect(importRoster).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    await answer("명단 반영");
    expect(importRoster).toHaveBeenCalledWith(
      1,
      [
        { student_no: "2021000001", name: "김가나", status: "enrolled" },
        { student_no: "2026000004", name: "정자차", status: "leave" },
      ],
      4,
    );
    await waitFor(() => expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument()); // folded after 반영
    expect(notify).toHaveBeenCalledWith("명단을 반영했습니다. 추가 1명 · 변경 1명 · 상태 확인 필요 0명");
  });

  it("명단 올리기: 열 이름 없이 2줄만 붙여넣어도 첫 줄이 사라지지 않고 학번 3~4번째 자리로 입학년도를 읽는다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    paste("202312345\t홍길동\n202412345\t김철수");
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(screen.getByLabelText("첫 줄은 열 이름")).not.toBeChecked();
    expect(preview).toHaveTextContent("추가 2명");
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2023년도 1명 · 2024년도 1명");
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    await answer("명단 반영");
    expect(importRoster).toHaveBeenCalledWith(
      1,
      [
        { student_no: "202312345", name: "홍길동", status: "enrolled" },
        { student_no: "202412345", name: "김철수", status: "enrolled" },
      ],
      4,
    );
  });

  it("명단 올리기: 오류가 있으면 줄 번호를 보여주고 반영할 수 없다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    paste("학번,이름\n2021000001,김가나\n2021000001,김가나\n");
    expect(screen.getByRole("alert")).toHaveTextContent("2번째 줄: 학번이 앞줄과 겹칩니다.");
    expect(screen.getByRole("button", { name: "반영" })).toBeDisabled();
  });

  it("읽기 전용 연도에서는 명단을 보여주되 쓰기 컨트롤은 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByText("김가나");
    expect(screen.queryByRole("button", { name: "수정" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ 명단 올리기" })).not.toBeInTheDocument();
  });

  it("탭 없이 한 화면이다: 제목, 특이사항 한 줄, 명단. 금액 요약·회비 기준·과거 납부는 없다", async () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "학생 명단" })).toBeInTheDocument();
    expect(await screen.findByText("김가나")).toBeInTheDocument();
    // the summary sentence became four filter cards
    for (const name of ["전체 3명", "미납 1명", "금액 불일치 0명", "상태 확인 필요 0명"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByText("받아야 할 금액")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "기준 설정" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("근거")).not.toBeInTheDocument();
  });

  it("명단 올리기는 토글이고, 반영에 성공하면 접힌다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("김가나");
    expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "+ 명단 올리기" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "명단 올리기 닫기" }));
    expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "+ 명단 올리기" }));
    paste("학번,이름\n2021000001,김가나\n2026000002,정신입\n2019000003,박마바\n2021000002,이다라\n");
    await user.click(screen.getByRole("button", { name: "반영" }));
    await waitFor(() => expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "+ 명단 올리기" })).toBeInTheDocument();
  });

  it("명단 탭: 학번 필터와 금액 불일치 필터, 부족/초과 차액을 보여준다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValue({
      students: [
        stu(1, "2023000001", "김이삼", "enrolled", 2023),
        stu(2, "2024000002", "이이사", "enrolled", 2024),
        stu(3, "2024000003", "박완납", "enrolled", 2024),
      ],
      fees: [
        { id: 1, org_id: 1, cohort: 2023, amount: 100000, created_at: "", updated_at: "" },
        { id: 2, org_id: 1, cohort: 2024, amount: 150000, created_at: "", updated_at: "" },
      ],
      payments: [
        { id: 1, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 80000, basis: "excel", request_id: 1, created_at: "" },
        { id: 2, org_id: 1, student_id: 2, source: "legacy", transaction_id: null, amount: 170000, basis: "excel", request_id: 1, created_at: "" },
        { id: 3, org_id: 1, student_id: 3, source: "legacy", transaction_id: null, amount: 150000, basis: "excel", request_id: 1, created_at: "" },
      ],
      entries: [], refunds: [], refundEntries: [], openRefunds: [],
    });
    renderPage();
    await screen.findByText("김이삼");
    expect(screen.getByText("부분 납부 (−20,000원)")).toBeInTheDocument();
    expect(screen.getByText("초과 납부 (+20,000원)")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("납부 상태"), "mismatch");
    expect(screen.getByText("김이삼")).toBeInTheDocument();
    expect(screen.getByText("이이사")).toBeInTheDocument();
    expect(screen.queryByText("박완납")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("입학년도 필터"), "2023");
    expect(screen.getByText("김이삼")).toBeInTheDocument();
    expect(screen.queryByText("이이사")).not.toBeInTheDocument();
  });

  it("반영이 끝나 접힌 뒤에도, 재조회 중에는 + 명단 올리기가 잠겨 있다", async () => {
    const user = userEvent.setup();
    let finish!: (d: FeeData) => void;
    vi.mocked(loadFeeData)
      .mockResolvedValueOnce(data)
      .mockReturnValueOnce(new Promise<FeeData>((r) => (finish = r)));
    renderPage();
    await screen.findByText("김가나");
    openImport();
    paste("학번,이름\n2021000001,김가나\n");
    await user.click(screen.getByRole("button", { name: "반영" }));
    await answer("명단 반영");
    await waitFor(() => expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "+ 명단 올리기" })).toBeDisabled();
    await act(async () => finish(data));
    expect(screen.getByRole("button", { name: "+ 명단 올리기" })).toBeEnabled();
  });

  it("명단 반영 후 재조회가 실패하면 + 명단 올리기를 잠그고 다시 불러오기 버튼을 제공한다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData)
      .mockResolvedValueOnce({
        students: [stu(1, "2021000001", "김가나", "enrolled", 2021)],
        fees: [],
        payments: [],
        entries: [], refunds: [], refundEntries: [], openRefunds: [],
      })
      .mockRejectedValueOnce(new Error("네트워크 오류"))
      .mockResolvedValueOnce({
        students: [stu(1, "2021000001", "김가나", "enrolled", 2021), stu(2, "2026000002", "정신입", "enrolled", 2026)],
        fees: [],
        payments: [],
        entries: [], refunds: [], refundEntries: [], openRefunds: [],
      });
    renderPage();
    await screen.findByText("김가나");
    openImport();
    paste("학번,이름\n2021000001,김가나\n2026000002,정신입\n");
    await user.click(screen.getByRole("button", { name: "반영" }));
    expect(await screen.findByText("학생 명단을 불러오지 못했습니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ 명단 올리기" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "명단 다시 불러오기" }));
    expect(await screen.findByText("정신입")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ 명단 올리기" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "명단 다시 불러오기" })).not.toBeInTheDocument();
    expect(importRoster).toHaveBeenCalledTimes(1); // retry refreshes without re-running importRoster
  });

  it("학생의 회비 기준 연도 변경 요청은 승인 요청 안내를 알린다", async () => {
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText("이다라")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "수정" }));
    await user.clear(screen.getByLabelText("회비 기준 연도"));
    await user.type(screen.getByLabelText("회비 기준 연도"), "2020");
    await user.click(screen.getByRole("button", { name: "변경 요청" }));
    expect(notify).toHaveBeenCalledWith("변경 요청을 등록했습니다. 승인되면 반영됩니다(승인 요청).");
  });

  it("재조회가 실패해 옛 명단이 남아 있는 동안에는 행 수정도 잠겨 있다", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValueOnce(data).mockRejectedValueOnce(new Error("x")).mockResolvedValue(data);
    renderPage();
    const row = (await screen.findByText("이다라")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "수정" }));
    await user.selectOptions(screen.getByLabelText("학적"), "enrolled");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("학생 명단을 불러오지 못했습니다.")).toBeInTheDocument();
    expect(within(screen.getByText("김가나").closest("tr")!).getByRole("button", { name: "수정" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "명단 다시 불러오기" }));
    await waitFor(() => expect(within(screen.getByText("김가나").closest("tr")!).getByRole("button", { name: "수정" })).toBeEnabled());
  });

  it("요약 카드: 누르면 다른 필터를 비우고, 카드 숫자와 목록 수가 같다(졸업생 미납은 미납에 세지 않는다)", async () => {
    const user = userEvent.setup();
    vi.mocked(loadFeeData).mockResolvedValue({
      ...data,
      students: [...data.students, stu(4, "2021000004", "졸업미납", "graduated"), stu(5, "2021000005", "확인필요", "unknown")],
    });
    renderPage();
    await screen.findByText("김가나");
    const card = (name: string) => screen.getByRole("button", { name });
    const listed = () => screen.getAllByRole("row").length - 1;
    expect(card("전체 5명")).toHaveAttribute("aria-pressed", "true");
    await user.type(screen.getByLabelText("학번·이름 검색"), "김");
    await user.selectOptions(screen.getByLabelText("입학년도 필터"), "2019");
    expect(card("전체 5명")).toHaveAttribute("aria-pressed", "false");
    await user.click(card("미납 1명"));
    expect(card("미납 1명")).toHaveAttribute("aria-pressed", "true");
    expect(listed()).toBe(1);
    expect(screen.getByText("이다라")).toBeInTheDocument();
    expect(screen.getByLabelText("학번·이름 검색")).toHaveValue("");
    expect(screen.getByLabelText("납부 상태")).toHaveValue("unpaid_owing");
    // the old 미납 value keeps its meaning: every 학적
    await user.selectOptions(screen.getByLabelText("납부 상태"), "unpaid");
    expect(listed()).toBe(3);
    expect(card("미납 1명")).toHaveAttribute("aria-pressed", "false");
    await user.click(card("상태 확인 필요 1명"));
    expect(listed()).toBe(1);
    await user.click(card("상태 확인 필요 1명")); // pressed again: cleared
    expect(listed()).toBe(5);
    expect(card("전체 5명")).toHaveAttribute("aria-pressed", "true");
    // a filter added on top of a card: the list no longer is what the card counts
    await user.click(card("미납 1명"));
    await user.selectOptions(screen.getByLabelText("입학년도 필터"), "2021");
    expect(card("미납 1명")).toHaveAttribute("aria-pressed", "false");
    await user.click(card("전체 5명"));
    expect(listed()).toBe(5);
  });

  it("떠난 학생의 행은 톤다운하고, 상태 확인 필요 행은 하지 않는다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({ ...data, students: [...data.students, stu(5, "2021000005", "확인필요", "unknown")] });
    renderPage();
    const row = (name: string) => screen.getByText(name).closest("tr")!;
    await screen.findByText("김가나");
    expect(row("박마바")).toHaveClass("text-ink-muted");
    expect(row("김가나")).not.toHaveClass("text-ink-muted");
    expect(row("확인필요")).not.toHaveClass("text-ink-muted");
    expect(within(row("확인필요")).getByText("상태 확인 필요")).toHaveClass("text-warning");
  });

  it("명단 올리기 예시는 그대로 붙여넣으면 오류 없이 읽히고, 양식 복사는 머리글 줄만 복사한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("김가나");
    openImport();
    const example = within(screen.getByRole("table", { name: "붙여넣기 예시" }));
    const [head, ...lines] = example.getAllByRole("row").map((r) => [...r.children].map((c) => c.textContent).join("\t"));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole("button", { name: "양식 복사" })); // userEvent provides the clipboard
    expect(await navigator.clipboard.readText()).toBe(head);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("머리글 줄을 복사했습니다"));
    paste([head, ...lines].join("\n"));
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(preview).toHaveTextContent(`추가 ${lines.length}명`);
    expect(within(preview).queryByRole("alert")).toBeNull();
    expect(within(preview).getByRole("button", { name: "반영" })).toBeEnabled();
  });

  it("양식 복사가 안 되면 직접 복사하라고 안내한다", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("김가나");
    openImport();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await user.click(screen.getByRole("button", { name: "양식 복사" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("직접 선택해 복사해 주세요");
    expect(notify).not.toHaveBeenCalled();
  });

  it("CSV가 아닌 파일은 끌어다 놓아도 읽지 않고, CSV는 읽는다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    const zone = screen.getByText("또는 CSV 파일").closest("label")!;
    fireEvent.drop(zone, { dataTransfer: { files: [new File(["학번,이름"], "명단.xlsx")] } });
    expect(screen.getByRole("alert")).toHaveTextContent("CSV 파일(.csv)만");
    expect(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기")).toHaveValue("");
    fireEvent.drop(zone, { dataTransfer: { files: [new File(["학번,이름\n2026000001,홍길동"], "명단.CSV")] } });
    await waitFor(() => expect(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기")).toHaveValue("학번,이름\n2026000001,홍길동"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("명단.CSV")).toBeInTheDocument();
  });

  it("읽는 중에 다른 형식의 파일을 놓으면 먼저 읽던 파일도 들어오지 않는다", async () => {
    renderPage();
    await screen.findByText("김가나");
    openImport();
    const box = screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기");
    const zone = screen.getByText("또는 CSV 파일").closest("label")!;
    let finish!: (b: ArrayBuffer) => void;
    const slow = new File(["x"], "명단.csv");
    slow.arrayBuffer = () => new Promise((r) => (finish = r));
    fireEvent.drop(zone, { dataTransfer: { files: [slow] } });
    fireEvent.drop(zone, { dataTransfer: { files: [new File(["x"], "명단.xlsx")] } });
    await act(async () => finish(new TextEncoder().encode("학번,이름").buffer as ArrayBuffer));
    expect(box).toHaveValue("");
    expect(screen.getByRole("alert")).toHaveTextContent("CSV 파일(.csv)만");
  });

  it("빈 명단 안내는 올릴 수 있는 연도에서만 '+ 명단 올리기'를 권한다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({ students: [], fees: [], payments: [], entries: [], refunds: [], refundEntries: [], openRefunds: [] });
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    expect(await screen.findByText("아직 명단이 없습니다.")).toBeInTheDocument();
    expect(screen.queryByText(/명단 올리기/)).not.toBeInTheDocument();
  });
});
