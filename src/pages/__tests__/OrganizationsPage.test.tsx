import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOrganization, listOperatorOrganizations } from "../../lib/db/org";
import { UnansweredError } from "../../lib/unanswered";
import { answer } from "../../test/confirm";
import type { OperatorOrganization } from "../../types/org";
import OrganizationsPage from "../OrganizationsPage";

vi.mock("../../lib/db/org");

const row = (id: number, over: Partial<OperatorOrganization> = {}): OperatorOrganization => ({
  id, name: `가상조직${id}`, slug: `org-${id}`, year: 2026, approver_title: "회장", approver_name: "가상인", ...over,
});
const list = vi.mocked(listOperatorOrganizations);
const create = vi.mocked(createOrganization);
// The page mounts its own dialog: outside the Layout nobody else would show the question
const open = () =>
  render(
    <MemoryRouter>
      <OrganizationsPage email="op@x.kr" />
    </MemoryRouter>,
  );
const submit = () => userEvent.click(screen.getByRole("button", { name: "조직 추가" }));
async function fill(over: Record<string, string> = {}) {
  await screen.findByLabelText("조직 이름");
  const values = {
    "조직 이름": " 가상자치회 ", "영문 식별자": "gasang-1", "승인 자리": " 회장", "대행 자리": "부회장 ", "확인 자리": "회계 ", 이메일: " head@x.kr", 실명: " 가상인 ",
    ...over,
  };
  for (const [label, value] of Object.entries(values)) {
    const input = screen.getByLabelText(label);
    await userEvent.clear(input);
    if (value) await userEvent.type(input, value);
  }
  await userEvent.selectOptions(screen.getByLabelText("연도"), "2027");
  await userEvent.selectOptions(screen.getByLabelText("시작 월"), "3");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T03:00:00Z") });
  list.mockReset().mockResolvedValue([]);
  create.mockReset().mockResolvedValue("가상인");
});
afterEach(() => void vi.useRealTimers());

describe("조직 목록", () => {
  it("이름·식별자·연도·승인 자리의 사람을 받은 순서대로 보이고, 비었으면 비었다고 한다", async () => {
    list.mockResolvedValue([row(9), row(5, { approver_name: null }), row(2, { year: null, approver_title: null, approver_name: null })]);
    open();
    expect((await screen.findAllByRole("listitem")).map((li) => li.textContent)).toEqual([
      "가상조직9 org-92026년도 · 회장 가상인", "가상조직5 org-52026년도 · 회장 공석", "가상조직2 org-2회계연도 없음 · 승인 자리 공석",
    ]);
  });

  it("조직이 없는 운영자에게도 추가 양식이 있고, 처음 화면으로 돌아갈 수 있다", async () => {
    open();
    expect(await screen.findByText("아직 조직이 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "조직 추가" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "처음 화면으로" })).toHaveAttribute("href", "/");
  });

  it("운영자가 아니면 목록도 양식도 없고, 어느 계정인지 알려 준다", async () => {
    list.mockResolvedValue(null);
    open();
    expect(await screen.findByText("운영자만 볼 수 있는 화면입니다")).toBeInTheDocument();
    expect(screen.getByText("로그인 계정: op@x.kr")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("등록된 조직")).toBeNull();
    expect(screen.getByRole("link", { name: "처음 화면으로" })).toBeInTheDocument();
  });

  it("읽지 못하면 오류와 다시 시도만 있다", async () => {
    list.mockRejectedValueOnce(new Error("조직 목록을 불러오지 못했습니다."));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("조직 목록을 불러오지 못했습니다.");
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByLabelText("조직 이름")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("조직 추가", () => {
  it("무엇을 만들고 무엇을 못 바꾸는지 묻고, 앞뒤 공백을 뺀 값을 넘긴 뒤 결과를 알리고 비운다", async () => {
    list.mockResolvedValueOnce([]).mockResolvedValue([row(1, { name: "가상자치회" })]);
    open();
    await fill();
    await submit();
    expect(await answer("조직 추가")).toBe(
      "이 조직을 추가할까요?\n가상자치회 (gasang-1)\n2027년도 · 2027-03-01 ~ 2028-02-29\n회장 가상인 (head@x.kr)\n부회장·회계 자리는 비어 있음\n\n" +
        "영문 식별자, 회계연도 시작 월, 역할 이름은 앱에서 바꿀 수 없고, 추가한 조직은 지울 수 없습니다.",
    );
    const status = await screen.findByRole("status");
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: "가상자치회", slug: "gasang-1", year: 2027, startMonth: 3, approverTitle: "회장", deputyTitle: "부회장", confirmerTitle: "회계",
      email: "head@x.kr", fullName: "가상인",
    });
    expect(status).toHaveTextContent("조직을 추가했습니다: 가상자치회회장 자리에 가상인님을 등록했습니다.부회장·회계 자리는 이 사람이 로그인해 ‘설정 › 임원·역할’에서 초대합니다.");
    expect(await screen.findByRole("listitem")).toHaveTextContent("가상자치회");
    for (const [label, value] of [["조직 이름", ""], ["영문 식별자", ""], ["승인 자리", "학회장"], ["이메일", ""], ["실명", ""]]) expect(screen.getByLabelText(label)).toHaveValue(value);
    expect(screen.getByLabelText("시작 월")).toHaveValue("1");
  });

  it("이미 이름이 있는 계정이면 저장된 이름과 그 까닭을 알린다", async () => {
    create.mockResolvedValue("원래이름");
    open();
    await fill();
    await submit();
    await answer("조직 추가");
    expect(await screen.findByRole("status")).toHaveTextContent("회장 자리에 원래이름님을 등록했습니다. 이미 등록된 이름이 있어 그 이름을 그대로 씁니다.");
  });

  it("묻는 창에서 취소하면 아무것도 하지 않고 적은 값이 남는다", async () => {
    open();
    await fill();
    await submit();
    await answer("취소");
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByLabelText("영문 식별자")).toHaveValue("gasang-1");
  });

  it("거절되면 DB 문구를 보이고 적은 값은 남는다. 새로 보낼 때 앞의 안내와 오류는 지운다", async () => {
    open();
    await fill();
    await submit();
    await answer("조직 추가");
    await screen.findByRole("status");
    create.mockRejectedValue(new Error("이미 쓰고 있는 영문 식별자입니다"));
    await fill();
    await submit();
    await answer("조직 추가");
    expect(await screen.findByRole("alert")).toHaveTextContent("이미 쓰고 있는 영문 식별자입니다");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByLabelText("이메일")).toHaveValue("head@x.kr");
    create.mockResolvedValue("가상인");
    await submit();
    await answer("조직 추가");
    await screen.findByRole("status");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("답을 받지 못하면 목록에서 확인하라고 하고, 목록까지 못 읽어도 적은 값을 잃지 않는다", async () => {
    list.mockResolvedValueOnce([row(1)]).mockRejectedValue(new Error("조직 목록을 불러오지 못했습니다."));
    create.mockRejectedValue(new UnansweredError("x"));
    open();
    await fill();
    await submit();
    await answer("조직 추가");
    expect(await screen.findByText(/이미 추가됐을 수 있으니 다시 누르기 전에 아래 목록에서 확인해 주세요/)).toBeInTheDocument();
    expect(await screen.findByText("조직 목록을 불러오지 못했습니다.")).toBeInTheDocument();
    expect(screen.getByLabelText("조직 이름")).toHaveValue(" 가상자치회 ");
    expect(screen.getByRole("listitem")).toHaveTextContent("가상조직1");
    list.mockResolvedValue([row(2, { name: "가상자치회" }), row(1)]);
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.queryByText("조직 목록을 불러오지 못했습니다.")).toBeNull();
  });

  it("보내는 동안에는 양식이 잠겨 한 번만 보낸다", async () => {
    create.mockReturnValue(new Promise(() => {}));
    open();
    await fill();
    await submit();
    await answer("조직 추가");
    expect(screen.getByRole("button", { name: "조직 추가" })).toBeDisabled();
    for (const field of [...screen.getAllByRole("textbox"), ...screen.getAllByRole("combobox")]) expect(field).toBeDisabled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["조직 이름", ""], ["영문 식별자", ""], ["영문 식별자", "Gasang"], ["영문 식별자", "가상"], ["영문 식별자", "gasang-"], ["확인 자리", ""], ["이메일", ""], ["이메일", "head"], ["실명", ""],
  ])("%s 칸이 '%s'이면 묻기 전에 브라우저가 막는다", async (label, value) => {
    open();
    await fill({ [label]: value });
    await submit();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByLabelText(label)).toBeInvalid();
  });
});

it("고를 수 있는 연도는 한국 시각으로 작년·올해·내년이고, 고른 연도와 월의 기간을 보여 준다", async () => {
  vi.setSystemTime(new Date("2026-12-31T15:30:00Z")); // 2027-01-01 00:30 in Korea
  open();
  const years = within(await screen.findByLabelText("연도")).getAllByRole("option");
  expect(years.map((o) => o.textContent)).toEqual(["2026년도", "2027년도", "2028년도"]);
  expect(screen.getByLabelText("연도")).toHaveValue("2027");
  expect(screen.getByText("2027-01-01 ~ 2027-12-31")).toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText("시작 월"), "9");
  expect(screen.getByText("2027-09-01 ~ 2028-08-31")).toBeInTheDocument();
});
