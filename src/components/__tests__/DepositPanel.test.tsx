import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DepositMatch } from "../../lib/bankMatch";
import { createFromDeposit, PartialDepositError } from "../../lib/db/deposits";
import { UnansweredError } from "../../lib/unanswered";
import { listCategories } from "../../lib/db/ledger";
import { answer, mountConfirm } from "../../test/confirm";
import { makeCtx } from "../../test/orgFixtures";
import type { BankRow } from "../../types/bank";
import type { Category, Student, Transaction } from "../../types/ledger";
import DepositPanel from "../DepositPanel";
import { notify } from "../Toast";

vi.mock("../Toast", () => ({ notify: vi.fn(), default: () => null }));
vi.mock("../../lib/db/ledger");
vi.mock("../../lib/db/deposits", async (orig) => ({ ...(await orig<typeof import("../../lib/db/deposits")>()), createFromDeposit: vi.fn() }));

const stu = (id: number, name: string, no: string) => ({ id, name, student_no: no }) as Student;
const row = (id: number, counterparty: string): BankRow =>
  ({ id, counterparty, remit_memo: "", in_amount: 30000, out_amount: 0, occurred_at: `2026-06-1${id}T01:00:00+00:00` }) as BankRow;
const match = (id: number, counterparty: string, students: Student[], over: Partial<DepositMatch> = {}): DepositMatch => ({
  row: row(id, counterparty), kind: "sure", reason: "", combined: false, candidates: students.map((s) => ({ student: s, due: 30000, existing: [] })), ...over,
});
const A = stu(1, "홍길동", "2024000001");
const B = stu(2, "김철수", "2024000002");
const C = stu(3, "박영희", "2024000003");

const renderPanel = (matches: DepositMatch[]) => {
  const onChanged = vi.fn();
  render(<MemoryRouter><DepositPanel ctx={makeCtx()} matches={matches} onChanged={onChanged} /></MemoryRouter>);
  return onChanged;
};

/** Presses 만들기 and answers the question. */
const make = async (n: number, button = `${n}건 만들기`) => {
  await userEvent.click(screen.getByRole("button", { name: `선택한 ${n}건 만들기` }));
  return answer(button);
};

beforeEach(() => {
  vi.mocked(notify).mockReset();
  vi.mocked(createFromDeposit).mockReset().mockResolvedValue(1);
  vi.mocked(listCategories).mockReset().mockResolvedValue([{ id: 3, student_fee: true, event_fee: false } as Category]);
  mountConfirm();
});

describe("DepositPanel", () => {
  it("아무것도 없으면(또는 아직 모르면) 그리지 않는다", () => {
    const { container } = render(<MemoryRouter><DepositPanel ctx={makeCtx()} matches={null} onChanged={vi.fn()} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
    renderPanel([]);
    expect(screen.queryByRole("region", { name: "입금 정리" })).not.toBeInTheDocument();
  });

  it("확실한 입금은 체크돼 있고 확인 필요는 비어 있다; 확인한 뒤 확실한 건만 만든다", async () => {
    const onChanged = renderPanel([match(1, "홍길동001", [A]), match(2, "김철수", [B], { kind: "review", reason: "학번 숫자 없이 이름만 같습니다." })]);
    expect(screen.getByText("입금 정리 · 확실 1건 · 확인 필요 1건")).toBeInTheDocument();
    expect(screen.getByLabelText("홍길동001 입금 선택")).toBeChecked();
    expect(screen.getByLabelText("김철수 입금 선택")).not.toBeChecked();
    expect(screen.getByText(/학번 숫자 없이 이름만 같습니다/)).toBeInTheDocument();
    expect(await make(1)).toBe("학생회비 거래 1건을 만들까요?\n선택한 입금마다 거래를 만들어 제출하고 은행 입금과 연결합니다.");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(createFromDeposit).toHaveBeenCalledTimes(1);
    expect(createFromDeposit).toHaveBeenCalledWith(expect.objectContaining({ yearId: 2, feeCategoryId: 3, student: A }));
    expect(notify).toHaveBeenCalledWith("1건의 학생회비 거래를 만들어 제출했습니다.");
  });

  it("확인을 취소하면 아무것도 만들지 않는다", async () => {
    const onChanged = renderPanel([match(1, "홍길동001", [A])]);
    await make(1, "취소");
    expect(createFromDeposit).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("확인 필요 입금은 체크해야 만들어지고, 학생이 여럿이면 학생을 골라야 체크할 수 있다", async () => {
    renderPanel([match(1, "홍길동001", [A, B], { kind: "review", reason: "이름과 학번 뒤 3자리가 같은 학생이 여럿입니다." })]);
    const box = screen.getByLabelText("홍길동001 입금 선택");
    expect(box).toBeDisabled();
    expect(screen.getByRole("button", { name: "선택한 0건 만들기" })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("홍길동001 학생 선택"), "2");
    expect(box).toBeEnabled();
    expect(box).not.toBeChecked(); // still the officer's decision
    await userEvent.click(box);
    await make(1);
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledWith(expect.objectContaining({ student: B })));
  });

  it("이미 제출된 같은 거래가 있으면 체크할 수 없고 거래 링크와 안내를 보인다", () => {
    renderPanel([match(1, "홍길동001", [A], { candidates: [{ student: A, due: 30000, existing: [{ id: 77 } as Transaction] }] })]);
    expect(screen.getByLabelText("홍길동001 입금 선택")).toBeDisabled();
    expect(screen.getByRole("link", { name: "거래 #77" })).toHaveAttribute("href", "/ledger/77");
    expect(screen.getByText(/거래 찾기/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "선택한 0건 만들기" })).toBeDisabled();
  });

  describe("여러 학생의 합산 입금", () => {
    const together = (over: Partial<DepositMatch> = {}) => match(1, "홍길동001 김철수002", [A, B], { kind: "review", combined: true, reason: "여러 학생의 합산 입금으로 보입니다.", ...over });

    it("이름만 보여 주고 체크도 학생 선택도 못 하며, 거래 작성으로 가는 길을 준다", async () => {
      renderPanel([together(), match(2, "박영희003", [C])]);
      expect(screen.getByText("홍길동(2024000001)")).toBeInTheDocument();
      expect(screen.getByText("김철수(2024000002)")).toBeInTheDocument();
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(screen.getByLabelText("홍길동001 김철수002 입금 선택")).toBeDisabled();
      expect(screen.getByLabelText("홍길동001 김철수002 입금 선택")).not.toBeChecked();
      expect(screen.getByRole("link", { name: "거래 작성 열기" })).toHaveAttribute("href", "/ledger/new");
      await make(1); // the other deposit alone
      await waitFor(() => expect(createFromDeposit).toHaveBeenCalledTimes(1));
      expect(createFromDeposit).toHaveBeenCalledWith(expect.objectContaining({ student: C }));
    });

    it("새로 읽은 목록에서 합산으로 바뀌면, 앞서 체크하고 고른 것이 남아 있어도 만들지 않는다", async () => {
      const show = (m: DepositMatch) => <MemoryRouter><DepositPanel ctx={makeCtx()} matches={[m]} onChanged={vi.fn()} /></MemoryRouter>;
      const { rerender } = render(show(together({ combined: false })));
      await userEvent.selectOptions(screen.getByLabelText("홍길동001 김철수002 학생 선택"), "2");
      await userEvent.click(screen.getByLabelText("홍길동001 김철수002 입금 선택"));
      expect(screen.getByRole("button", { name: "선택한 1건 만들기" })).toBeEnabled();
      rerender(show(together()));
      expect(screen.getByRole("button", { name: "선택한 0건 만들기" })).toBeDisabled();
      expect(screen.getByLabelText("홍길동001 김철수002 입금 선택")).not.toBeChecked();
    });

    it("이미 나눠 만든 거래가 있으면 새로 쓰라고 하지 않고 그 거래와 연결하라고 한다", () => {
      const existing = [{ id: 77 } as Transaction];
      renderPanel([together({ candidates: [A, B].map((student) => ({ student, due: 30000, existing })) })]);
      expect(screen.getAllByRole("link", { name: "거래 #77" })).toHaveLength(1); // one transaction, though it hangs on both
      expect(screen.getByText(/이 학생들의 같은 금액 거래가 이미 제출되어 있습니다/)).toHaveTextContent("아래 목록의 '거래 찾기'로 연결해 주세요.");
      expect(screen.queryByRole("link", { name: "거래 작성 열기" })).toBeNull();
    });
  });

  it("첫 실패에서 멈추고(뒤 건은 만들지 않음) 어디서 멈췄는지 알리고, 목록은 다시 읽는다", async () => {
    vi.mocked(createFromDeposit).mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("제출할 수 없습니다"));
    const onChanged = renderPanel([match(1, "홍길동001", [A]), match(2, "김철수002", [B]), match(3, "박영희003", [C])]);
    await make(3);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("1건을 처리했습니다.");
    expect(alert).toHaveTextContent("김철수002 입금에서 멈췄습니다.");
    expect(alert).toHaveTextContent("제출할 수 없습니다");
    expect(createFromDeposit).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("제출 뒤 은행 연결만 실패하면 거래 번호를 보이고 목록을 다시 읽어 연결 후보로 뜨게 한다", async () => {
    vi.mocked(createFromDeposit).mockRejectedValue(new PartialDepositError(77, new Error("연결할 수 없습니다")));
    const onChanged = renderPanel([match(1, "홍길동001", [A])]);
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await make(1);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("거래(#77)는 제출되었으나 은행 연결에 실패했습니다. '거래 찾기'에서 연결해 주세요.");
    expect(within(alert).queryByRole("link")).toBeNull(); // paired in the list below, not on the transaction's own screen
    expect(scrolled.mock.contexts).toEqual([alert]); // the button is under the list, the message above it
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("그 사이 다른 거래와 연결된 입금이면 방금 제출한 거래의 취소를 안내하고, 나머지를 이어서 만들어도 그 안내와 링크는 남는다", async () => {
    vi.mocked(createFromDeposit).mockRejectedValueOnce(new PartialDepositError(77, new Error("이미 다른 거래와 연결된 은행 내역입니다")));
    const ui = (matches: DepositMatch[]) => (
      <MemoryRouter><DepositPanel ctx={makeCtx()} matches={matches} onChanged={vi.fn()} /></MemoryRouter>
    );
    const { rerender } = render(ui([match(1, "홍길동001", [A]), match(2, "김철수002", [B]), match(3, "박영희003", [C])]));
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await make(3);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "0건을 처리했습니다. 2026-06-11 10:00 홍길동001 입금에서 멈췄습니다. 이 입금은 이미 다른 거래와 연결되어 있어, 방금 제출한 거래(#77)는 중복입니다. 승인되기 전에 거래를 열어 '작성 취소'를 눌러 주세요.",
    );
    const link = within(alert).getByRole("link", { name: "거래 #77 새 탭에서 열기" });
    expect(link).toHaveAttribute("href", "/ledger/77");
    expect(link).toHaveAttribute("target", "_blank"); // this screen keeps the notices and the ticks: it must not be left
    expect(scrolled.mock.contexts).toEqual([alert]);

    vi.mocked(createFromDeposit).mockResolvedValueOnce(78).mockRejectedValueOnce(new Error("제출할 수 없습니다"));
    rerender(ui([match(2, "김철수002", [B]), match(3, "박영희003", [C])])); // the reload
    await make(2);
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(screen.getAllByRole("alert")[0]).toBe(alert);
    expect(screen.getAllByRole("alert")[1]).toHaveTextContent("1건을 처리했습니다. 2026-06-13 10:00 박영희003 입금에서 멈췄습니다. 제출할 수 없습니다");

    vi.mocked(createFromDeposit).mockRejectedValueOnce(new PartialDepositError(90, new Error("이미 다른 거래와 연결된 은행 내역입니다")));
    rerender(ui([match(3, "박영희003", [C])]));
    await make(1);
    await screen.findByRole("link", { name: "거래 #90 새 탭에서 열기" });
    rerender(ui([]));
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/ledger/77", "/ledger/90"]); // both still have to go
    expect(screen.getAllByRole("alert")).toHaveLength(2); // the other failure is history
  });

  it("학생회비 항목이 없으면 아무것도 만들지 않고 알린다", async () => {
    vi.mocked(listCategories).mockResolvedValue([]);
    renderPanel([match(1, "홍길동001", [A])]);
    await make(1);
    expect(await screen.findByRole("alert")).toHaveTextContent("학생회비 항목을 찾지 못했습니다.");
    expect(createFromDeposit).not.toHaveBeenCalled();
  });

  it("후보 학생마다 따로 막는다: 이미 제출된 거래가 있는 학생을 고르면 막히고, 다른 학생을 고르면 만들 수 있다", async () => {
    const m = match(1, "홍길동001", [A, B], {
      kind: "review",
      reason: "여럿",
      candidates: [{ student: A, due: 30000, existing: [{ id: 77 } as Transaction] }, { student: B, due: 30000, existing: [] }],
    });
    renderPanel([m]);
    const select = screen.getByLabelText("홍길동001 학생 선택");
    await userEvent.selectOptions(select, "1");
    expect(select).toBeEnabled();
    expect(screen.getByLabelText("홍길동001 입금 선택")).toBeDisabled();
    expect(screen.getByRole("link", { name: "거래 #77" })).toBeInTheDocument();
    await userEvent.selectOptions(select, "2");
    expect(screen.getByLabelText("홍길동001 입금 선택")).toBeEnabled();
    await userEvent.click(screen.getByLabelText("홍길동001 입금 선택"));
    await make(1);
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledWith(expect.objectContaining({ student: B })));
  });

  it("만든 뒤 새 목록이 올 때까지 잠겨 있어 같은 입금을 한 번 더 만들 수 없다", async () => {
    const list = [match(1, "홍길동001", [A])];
    const onChanged = vi.fn();
    const ui = (matches: DepositMatch[]) => (
      <MemoryRouter><DepositPanel ctx={makeCtx()} matches={matches} onChanged={onChanged} /></MemoryRouter>
    );
    const { rerender } = render(ui(list));
    await make(1);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "선택한 1건 만들기" })).toBeDisabled();
    expect(screen.getByLabelText("홍길동001 입금 선택")).toBeDisabled();
    expect(createFromDeposit).toHaveBeenCalledTimes(1);
    rerender(ui([match(2, "김철수002", [B])])); // the reload arrived
    expect(screen.getByRole("button", { name: "선택한 1건 만들기" })).toBeEnabled();
  });

  it("묻는 동안 목록이 새로 읽히면 만들지 않고 다시 확인하게 한다", async () => {
    const onChanged = vi.fn();
    const ui = () => <MemoryRouter><DepositPanel ctx={makeCtx()} matches={[match(1, "홍길동001", [A])]} onChanged={onChanged} /></MemoryRouter>;
    const { rerender } = render(ui());
    await userEvent.click(screen.getByRole("button", { name: "선택한 1건 만들기" }));
    await screen.findByRole("alertdialog");
    rerender(ui()); // a pairing that was still running ended: the list was read again
    await answer("1건 만들기");
    expect(await screen.findByRole("alert")).toHaveTextContent("묻는 동안 입금 목록이 새로 읽혀 만들지 않았습니다.");
    expect(createFromDeposit).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    await make(1); // the new list is not locked
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledTimes(1));
  });

  it("만드는 동안 목록이 새로 읽혀도, 끝난 뒤 다시 읽을 때까지 잠겨 있다", async () => {
    let release: (id: number) => void = () => {};
    vi.mocked(createFromDeposit).mockImplementationOnce(() => new Promise((r) => (release = r)));
    const onChanged = vi.fn();
    const ui = () => <MemoryRouter><DepositPanel ctx={makeCtx()} matches={[match(1, "홍길동001", [A])]} onChanged={onChanged} /></MemoryRouter>;
    const { rerender } = render(ui());
    await make(1);
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledTimes(1));
    rerender(ui()); // read before the transaction was made: the deposit is still on it
    release(1);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "선택한 1건 만들기" })).toBeDisabled();
    rerender(ui());
    expect(screen.getByRole("button", { name: "선택한 1건 만들기" })).toBeEnabled();
  });

  it("부분 실패 뒤 목록이 비거나 null이 되어도 어디서 멈췄는지 알리는 문구는 남는다", async () => {
    vi.mocked(createFromDeposit).mockRejectedValue(new PartialDepositError(77, new Error("연결할 수 없습니다")));
    const ui = (matches: DepositMatch[] | null) => (
      <MemoryRouter><DepositPanel ctx={makeCtx()} matches={matches} onChanged={vi.fn()} /></MemoryRouter>
    );
    const { rerender } = render(ui([match(1, "홍길동001", [A])]));
    await make(1);
    expect(await screen.findByRole("alert")).toHaveTextContent("거래(#77)");
    rerender(ui([])); // the reload: the submitted transaction left the list
    expect(screen.getByRole("alert")).toHaveTextContent("거래(#77)");
    expect(screen.queryByRole("button", { name: /만들기/ })).not.toBeInTheDocument();
    rerender(ui(null));
    expect(screen.getByRole("alert")).toHaveTextContent("거래(#77)");
  });

  it("화면을 벗어나면 다음 입금은 만들지 않는다", async () => {
    let release: (id: number) => void = () => {};
    vi.mocked(createFromDeposit).mockImplementationOnce(() => new Promise((r) => (release = r)));
    const view = render(
      <MemoryRouter><DepositPanel ctx={makeCtx()} matches={[match(1, "홍길동001", [A]), match(2, "김철수002", [B])]} onChanged={vi.fn()} /></MemoryRouter>,
    );
    await make(2);
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledTimes(1));
    view.unmount();
    release(1);
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect(createFromDeposit).toHaveBeenCalledTimes(1); // the first finished, the second was never started
  });

  it("답을 받지 못했으면 다시 누르기 전에 장부에서 확인하라고 하고, 내 거래를 새 탭으로 여는 링크를 준다", async () => {
    vi.mocked(createFromDeposit).mockRejectedValue(new UnansweredError("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    renderPanel([match(1, "홍길동001", [A])]);
    await make(1);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("홍길동001 입금에서 멈췄습니다. 서버의 응답을 받지 못했습니다. 이미 처리됐을 수 있으니 다시 누르기 전에 장부에서 확인해 주세요.");
    const link = within(alert).getByRole("link", { name: "내 거래 새 탭에서 열기" });
    expect(link).toHaveAttribute("href", "/ledger?mine=1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(notify).not.toHaveBeenCalled(); // it is said on the page
  });

  it.each([
    ["거절", new Error("금액이 맞지 않습니다"), "금액이 맞지 않습니다", "은행 대조 열기", "/ledger/bank"],
    ["은행 연결만 실패", new PartialDepositError(41, new Error("이미 다른 은행 내역과 연결된 거래입니다")), "거래(#41)는 제출되었으나 은행 연결에 실패했습니다.", "거래 #41 열기", "/ledger/41"],
    ["응답 없음", new UnansweredError("x"), "서버의 응답을 받지 못했습니다. 이미 처리됐을 수 있으니", "내 거래 열기", "/ledger?mine=1"],
  ])("만드는 중에 화면을 떠난 뒤 실패해도 알린다: %s", async (_, error, reason, label, address) => {
    let refuse: (e: Error) => void = () => {};
    vi.mocked(createFromDeposit).mockImplementationOnce(() => new Promise((_, r) => (refuse = r)));
    const Address = () => {
      const at = useLocation();
      return <p>주소 {at.pathname + at.search}</p>;
    };
    render(
      <MemoryRouter initialEntries={["/ledger/bank"]}>
        <Link to="/fees">회비 설정</Link>
        <Address />
        <Routes>
          <Route path="/ledger/bank" element={<DepositPanel ctx={makeCtx()} matches={[match(1, "홍길동001", [A]), match(2, "김철수002", [B])]} onChanged={vi.fn()} />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>,
    );
    await make(2);
    await waitFor(() => expect(createFromDeposit).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("link", { name: "회비 설정" }));
    await act(async () => refuse(error));
    expect(notify).toHaveBeenCalledTimes(1);
    const [text, options] = vi.mocked(notify).mock.calls[0];
    expect(text).toMatch(/^입금 정리: 0건을 처리했습니다\. 2026-06-11 10:00 홍길동001 입금에서 멈췄습니다\. /);
    expect(text).toContain(reason);
    expect(options?.action?.label).toBe(label);
    act(() => options!.action!.onClick()); // the panel is gone, and its way there still works
    expect(screen.getByText(`주소 ${address}`)).toBeInTheDocument();
    expect(createFromDeposit).toHaveBeenCalledTimes(1);
  });
});
