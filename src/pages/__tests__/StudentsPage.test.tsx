import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  id, org_id: 1, student_no, name, status, cohort, created_at: "", updated_at: `2026-12-13T00:00:0${id}.123456+00:00`, entry_type: "regular",
});
const data: FeeData = {
  students: [stu(1, "2021000001", "김가나"), stu(2, "2021000002", "이다라", "leave"), stu(3, "2019000003", "박마바", "graduated", 2019)],
  fees: [{ id: 1, org_id: 1, cohort: 2021, amount: 300000, created_at: "", updated_at: "" }],
  payments: [{ id: 1, org_id: 1, student_id: 1, source: "legacy", transaction_id: null, amount: 300000, basis: "excel", request_id: 1, created_at: "" }],
  entries: [], refunds: [], refundEntries: [],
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
      refundEntries: [{ id: 70, org_id: 1, fiscal_year_id: 2, kind: "expense", category_id: 8, occurred_on: "2026-05-01", amount: 300000, summary: "학생회비 환불", counterparty: "", memo: "", prior_year_correction: false, replaces_id: null, action: "record", status: "approved", author_id: "u1", rejected_reason: "", stage_entered_at: null, submitted_at: null, decided_at: null, created_at: "", updated_at: "", event_id: null, evidence_path: "", evidence_hash: "", evidence_fingerprint: "", evidence_total: null, duplicate_suspect: false }],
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
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    await screen.findByText("김가나");
    openImport();
    // 이다라 (휴학) is missing from the file: unknown; 박마바 (졸업) is kept
    paste("학번\t성명\t학적상태\t전화번호\n2021000001\t김가나\t재학\t010-0000-0000\n2026000004\t정자차\t휴학생\t010-1111-1111\n");
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(preview).toHaveTextContent("추가 1명 · 변경 0명 · 상태 확인 필요로 바뀜 1명");
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2026년도 1명");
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
    await waitFor(() => expect(screen.queryByLabelText("엑셀에서 표를 복사해 붙여넣기")).not.toBeInTheDocument()); // folded after 반영
    expect(notify).toHaveBeenCalledWith("명단을 반영했습니다. 추가 1명 · 변경 1명 · 상태 확인 필요 0명");
  });

  it("명단 올리기: 열 이름 없이 2줄만 붙여넣어도 첫 줄이 사라지지 않고 학번 3~4번째 자리로 입학년도를 읽는다", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    await screen.findByText("김가나");
    openImport();
    paste("202312345\t홍길동\n202412345\t김철수");
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(screen.getByLabelText("첫 줄은 열 이름")).not.toBeChecked();
    expect(preview).toHaveTextContent("추가 2명");
    expect(preview).toHaveTextContent("새 학생 회비 기준: 2023년도 1명 · 2024년도 1명");
    fireEvent.click(within(preview).getByRole("button", { name: "반영" }));
    expect(importRoster).toHaveBeenCalledWith(
      1,
      [
        { student_no: "202312345", name: "홍길동", status: "enrolled" },
        { student_no: "202412345", name: "김철수", status: "enrolled" },
      ],
      4,
    );
    confirm.mockRestore();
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
    expect(screen.getByText("전체 3명 · 미납 1명 · 금액 불일치 0명 · 상태 확인 필요 0명")).toBeInTheDocument();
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
    vi.spyOn(window, "confirm").mockReturnValue(true);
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
      entries: [], refunds: [], refundEntries: [],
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
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "반영" }));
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
        entries: [], refunds: [], refundEntries: [],
      })
      .mockRejectedValueOnce(new Error("네트워크 오류"))
      .mockResolvedValueOnce({
        students: [stu(1, "2021000001", "김가나", "enrolled", 2021), stu(2, "2026000002", "정신입", "enrolled", 2026)],
        fees: [],
        payments: [],
        entries: [], refunds: [], refundEntries: [],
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

  it("빈 명단 안내는 올릴 수 있는 연도에서만 '+ 명단 올리기'를 권한다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({ students: [], fees: [], payments: [], entries: [], refunds: [], refundEntries: [] });
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    expect(await screen.findByText("아직 명단이 없습니다.")).toBeInTheDocument();
    expect(screen.queryByText(/명단 올리기/)).not.toBeInTheDocument();
  });
});
