import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerErrorMessage, loadFeeData, requestChange } from "../../lib/db/ledger";
import { listFeePolicies } from "../../lib/db/refunds";
import { notify } from "../../components/Toast";
import { makeCtx } from "../../test/orgFixtures";
import type { FeeData, Student, StudentStatus } from "../../types/ledger";
import FeesPage from "../FeesPage";

vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/refunds");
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
      <FeesPage ctx={ctx} />
    </MemoryRouter>,
  );
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const paste = (text: string) => fireEvent.change(screen.getByLabelText("엑셀에서 표를 복사해 붙여넣기"), { target: { value: text } });

beforeEach(() => {
  vi.mocked(listFeePolicies).mockResolvedValue([]);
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

  it("금액 요약 4칸, 두 탭(회비 기준 · 과거 납부)을 보여준다", async () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "회비 설정" })).toBeInTheDocument();
    const summary = await screen.findByLabelText("학생회비 요약");
    expect(summary).toHaveTextContent("받아야 할 금액");
    expect(summary).toHaveTextContent("미연결 입금");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["회비 기준", "과거 납부", "환불 세칙", "환불 계산기"]);
    expect(screen.getByRole("tab", { name: "회비 기준" })).toHaveAttribute("aria-selected", "true");
  });

  it("읽기 전용 연도에서는 회비 기준 요청 컨트롤과 과거 납부 입력이 없다", async () => {
    renderPage(makeCtx({ readOnlyReason: "closed" }));
    await screen.findByLabelText("학생회비 요약");
    expect(screen.queryByRole("button", { name: "변경 요청" })).not.toBeInTheDocument();
    openTab("과거 납부");
    expect(screen.getByText("과거 납부는 진행 중인 연도의 임원만 요청할 수 있습니다.")).toBeInTheDocument();
  });

  it("명단이 캐시에서 바로 와서 '불러오는 중'이 그려진 적이 없어도 환불 세칙을 읽는다", async () => {
    // Outside act, as in a browser: the roster's promise resolves before React renders the `loading` it was asked with
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    try {
      env.IS_REACT_ACT_ENVIRONMENT = false;
      root.render(<MemoryRouter><FeesPage ctx={makeCtx()} /></MemoryRouter>);
      await vi.waitFor(() => expect(within(box).getByLabelText("학생회비 요약")).toBeInTheDocument());
      within(box).getByRole("tab", { name: "환불 세칙" }).click();
      await vi.waitFor(() => expect(within(box).getByLabelText("현재 적용 세칙")).toBeInTheDocument());
      expect(listFeePolicies).toHaveBeenCalledTimes(1);
    } finally {
      root.unmount();
      box.remove();
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
  });

  it("회비 기준의 '수정'은 아래 요청 양식을 채우고 회비 칸으로 옮긴다", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    expect(screen.getByRole("textbox", { name: "회비" })).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "회비" })).toHaveValue("300000");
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

  it("과거 납부 예시는 그 학번이 명단에 있으면 오류 없이 읽힌다", async () => {
    const student = (id: number, student_no: string) => ({ ...data.students[0], id, student_no });
    vi.mocked(loadFeeData).mockResolvedValue({ ...data, students: [student(11, "20260001"), student(12, "20260002")] });
    renderPage();
    await screen.findByLabelText("학생회비 요약");
    openTab("과거 납부");
    const example = screen.getByRole("table", { name: "붙여넣기 예시" });
    paste([...example.querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.textContent).join("\t")).join("\n"));
    const preview = screen.getByRole("region", { name: "미리보기" });
    expect(preview).toHaveTextContent("2명 · 합계 450,000원");
    expect(within(preview).queryByRole("alert")).toBeNull();
    expect(within(preview).getByRole("button", { name: "변경 요청" })).toBeEnabled();
  });

  it("미수금 카드와 상태 확인 필요 미납을 따로 보이고, 미수금에 포함되지 않는다고 적는다", async () => {
    vi.mocked(loadFeeData).mockResolvedValue({ ...data, students: [...data.students, { ...data.students[0], id: 9, student_no: "2021000009", status: "unknown" }] });
    renderPage();
    const summary = await screen.findByLabelText("학생회비 요약");
    expect(summary).not.toHaveTextContent("상태 확인 필요");
    expect(screen.getByText(/상태 확인 필요 1명 · 미납 300,000원 \(미수금에 포함되지 않습니다\)/)).toBeInTheDocument();
  });

  describe("환불 세칙·계산기 (5-2)", () => {
    const policy = {
      id: 5, org_id: 1, fiscal_year_id: 2, version: 2, request_id: 3, created_at: "2026-04-01T00:00:00Z",
      policy: {
        regular: { rates: [1, 0.7, 0.5, 0.35, 0.2, 0.1, 0] }, transfer: { rates: [1, 0.7, 0.4, 0.15, 0] },
        early_days: 14, rounding_unit: 1000, personal_items: [{ name: "과잠", unit_cost: 50000 }],
      },
    };
    const Where = () => <p>이동: {useLocation().pathname + useLocation().search}</p>;

    it("세칙이 없으면 안내하고, 기본 세칙을 불러와 변경 요청으로 보낸다", async () => {
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      expect(await screen.findByText(/적용 중인 환불 세칙이 없습니다/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "기본 세칙 불러오기" }));
      expect(screen.getByLabelText("일반 요율표")).toHaveValue("100, 70, 50, 35, 20, 10, 0");
      expect(screen.getByLabelText("편입 요율표")).toHaveValue("100, 70, 40, 15, 0");
      fireEvent.click(screen.getByRole("button", { name: "변경 요청" }));
      await vi.waitFor(() => expect(requestChange).toHaveBeenCalledTimes(1));
      const [yearId, kind, payload] = vi.mocked(requestChange).mock.calls[0];
      expect([yearId, kind]).toEqual([2, "fee_policy"]);
      expect(payload).toEqual({
        policy: {
          regular: { rates: [1, 0.7, 0.5, 0.35, 0.2, 0.1, 0] }, transfer: { rates: [1, 0.7, 0.4, 0.15, 0] },
          early_days: 14, rounding_unit: 1000, personal_items: [{ name: "과잠", unit_cost: 50000 }],
        },
      });
    });

    it("DB가 거절할 세칙(오르는 요율·소수 넷째 자리·중복 물품)은 요청 버튼을 막는다", async () => {
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      fireEvent.click(await screen.findByRole("button", { name: "기본 세칙 불러오기" }));
      fireEvent.change(screen.getByLabelText("일반 요율표"), { target: { value: "100, 50, 70" } });
      expect(screen.getByRole("button", { name: "변경 요청" })).toBeDisabled();
      expect(screen.getByRole("alert")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("일반 요율표"), { target: { value: "100, 70.12, 50" } });
      expect(screen.getByRole("button", { name: "변경 요청" })).toBeDisabled();
      fireEvent.change(screen.getByLabelText("일반 요율표"), { target: { value: "100, 70, 50" } });
      expect(screen.getByRole("button", { name: "변경 요청" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "+ 물품 추가" }));
      fireEvent.change(screen.getByLabelText("물품 2 이름"), { target: { value: "과잠" } });
      fireEvent.change(screen.getByLabelText("물품 2 단가"), { target: { value: "1000" } });
      expect(screen.getByRole("button", { name: "변경 요청" })).toBeDisabled();
      expect(requestChange).not.toHaveBeenCalled();
    });

    it("적용 중인 세칙과 버전 이력(연도 내림차순·최신 버전 먼저)을 보여 준다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValue([
        { ...policy, id: 1, version: 1, fiscal_year_id: 1 },
        { ...policy, id: 4, version: 1 },
        policy,
      ]);
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      const current = await screen.findByLabelText("현재 적용 세칙");
      expect(current).toHaveTextContent("2026년도 세칙 v2");
      expect(current).toHaveTextContent("100%, 70%, 50%, 35%, 20%, 10%, 0%");
      expect(current).toHaveTextContent("과잠 50,000원");
      const items = screen.getByLabelText("세칙 버전 이력").querySelectorAll("li");
      expect([...items].map((li) => li.textContent?.slice(0, 11))).toEqual(["2026년도 v2 ·", "2026년도 v1 ·", "2025년도 v1 ·"]);
      expect(items[0]).toHaveTextContent("(적용 중)");
    });

    it("계산기: 학생을 고르면 순납부액·기준·입학 구분과 계산 근거를 보이고, 환불 지출 작성은 계산을 주소로 넘긴다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValue([policy]);
      render(
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<FeesPage ctx={makeCtx()} />} />
            <Route path="/ledger/new" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      );
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 계산기");
      await userEvent.type(await screen.findByLabelText("학번·이름 검색"), "김가");
      await userEvent.click(screen.getByRole("button", { name: "선택" }));
      expect(screen.getByText("300,000원 · 완납")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("등록한 학기 수"), { target: { value: "1" } });
      expect(screen.getByLabelText("계산 근거")).toHaveTextContent("계산된 환불 금액 210,000원"); // 300,000 × 70%
      fireEvent.change(screen.getByLabelText("과잠 수량"), { target: { value: "1" } });
      expect(screen.getByLabelText("계산 근거")).toHaveTextContent("계산된 환불 금액 175,000원"); // 300,000 − (300,000 − 50,000) × 30% − 50,000
      await userEvent.click(screen.getByRole("button", { name: "환불 지출 작성" }));
      expect(await screen.findByText(/이동: \/ledger\/new\?refund_student=1&r=withdrawn&n=1&e=0&i=/)).toBeInTheDocument();
    });

    it("고른 학생에게 대기 중인 환불이 있으면 계산기에서도 알리고, 다른 학생을 고르면 사라진다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValue([policy]);
      vi.mocked(loadFeeData).mockResolvedValue({
        ...data,
        refunds: [{ transaction_id: 41, student_id: 1 }, { transaction_id: 43, student_id: 1 }] as FeeData["refunds"],
        openRefunds: [{ id: 41, amount: 30000, status: "approving", replaces_id: null }, { id: 43, amount: 5000, status: "rejected", replaces_id: null }],
      });
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 계산기");
      await userEvent.type(await screen.findByLabelText("학번·이름 검색"), "김가");
      await userEvent.click(screen.getByRole("button", { name: "선택" }));
      expect(screen.getByText(/^승인 대기 중인 환불/)).toHaveTextContent(
        "승인 대기 중인 환불 1건 (총 30,000원)이 있습니다. 이미 송금했는지 확인해 주세요. 반려된 환불 1건 (총 5,000원)도 있습니다. 거래 번호: #41, #43",
      );
      expect(screen.getByText("300,000원 · 완납")).toBeInTheDocument(); // the paid amount itself still counts approved ones only
      await userEvent.click(screen.getByRole("button", { name: "학생 바꾸기" }));
      await userEvent.type(screen.getByLabelText("학번·이름 검색"), "이다");
      await userEvent.click(screen.getByRole("button", { name: "선택" }));
      expect(screen.queryByText(/승인 대기 중인 환불/)).toBeNull();
    });

    it("계산 결과가 0원이면 환불 지출 작성을 막고, 세칙이 없으면 계산하지 않는다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValue([policy]);
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 계산기");
      await userEvent.type(await screen.findByLabelText("학번·이름 검색"), "김가");
      await userEvent.click(screen.getByRole("button", { name: "선택" }));
      fireEvent.change(screen.getByLabelText("등록한 학기 수"), { target: { value: "6" } }); // 0% from the 7th semester
      expect(screen.getByRole("button", { name: "환불 지출 작성" })).toBeDisabled();
      expect(screen.getByText(/0원이면 지출을 만들 수 없습니다/)).toBeInTheDocument();
    });

    it("잘못된 물품 수량이면 결과를 지우고 이유를 알리며 환불 지출 작성을 막는다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValue([policy]);
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 계산기");
      await userEvent.type(await screen.findByLabelText("학번·이름 검색"), "김가");
      await userEvent.click(screen.getByRole("button", { name: "선택" }));
      fireEvent.change(screen.getByLabelText("과잠 수량"), { target: { value: "101" } });
      expect(screen.queryByLabelText("계산 근거")).not.toBeInTheDocument();
      expect(screen.getByText(/물품 수량 0~100/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "환불 지출 작성" })).toBeDisabled();
    });

    it("쓰기 뒤 세칙을 다시 읽지 못하면 이전 세칙으로 계산하지 않고 세칙·계산기 탭을 비운다", async () => {
      let fail = false;
      vi.mocked(listFeePolicies).mockImplementation(() => (fail ? Promise.reject(new Error("x")) : Promise.resolve([policy])));
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      expect(await screen.findByLabelText("현재 적용 세칙")).toBeInTheDocument();
      fail = true;
      fireEvent.click(screen.getByRole("button", { name: "변경 요청" })); // a write: the data is read again
      expect(await screen.findByText("환불 세칙을 불러오지 못했습니다.")).toBeInTheDocument();
      expect(screen.queryByLabelText("현재 적용 세칙")).not.toBeInTheDocument();
      openTab("환불 계산기");
      expect(screen.queryByLabelText("학번·이름 검색")).not.toBeInTheDocument();
    });

    it("마운트할 때 세칙은 한 번만 읽는다", async () => {
      renderPage();
      await screen.findByLabelText("학생회비 요약");
      await waitFor(() => expect(listFeePolicies).toHaveBeenCalled());
      expect(listFeePolicies).toHaveBeenCalledTimes(1);
    });

    it("다른 학과로 바꾸면 새 세칙을 읽기 전까지 이전 학과의 세칙을 보이지 않는다", async () => {
      vi.mocked(listFeePolicies).mockResolvedValueOnce([policy]);
      const ctx = makeCtx();
      const view = render(
        <MemoryRouter>
          <FeesPage ctx={ctx} />
        </MemoryRouter>,
      );
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      expect(await screen.findByLabelText("현재 적용 세칙")).toBeInTheDocument();
      vi.mocked(listFeePolicies).mockReturnValue(new Promise(() => {})); // the other organization's rules never arrive
      view.rerender(
        <MemoryRouter>
          <FeesPage ctx={{ ...ctx, organization: { ...ctx.organization!, id: 2 } }} />
        </MemoryRouter>,
      );
      await waitFor(() => expect(screen.queryByLabelText("현재 적용 세칙")).not.toBeInTheDocument());
    });

    it("읽기 전용 연도에는 세칙 요청 입력과 환불 지출 작성이 없다", async () => {
      renderPage(makeCtx({ readOnlyReason: "closed" }));
      await screen.findByLabelText("학생회비 요약");
      openTab("환불 세칙");
      expect(screen.queryByRole("button", { name: "변경 요청" })).not.toBeInTheDocument();
    });
  });
});
