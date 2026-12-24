import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import Alert from "../Alert";
import Badge from "../Badge";
import Button from "../Button";
import Card from "../Card";
import EmptyState from "../EmptyState";
import FileDropzone from "../FileDropzone";
import FormField from "../FormField";
import Input from "../Input";
import PageHeader from "../PageHeader";
import Select from "../Select";
import { Table, Td, Th } from "../Table";
import Tabs from "../Tabs";
import Textarea from "../Textarea";

describe("Button", () => {
  it("폼 안에서도 기본은 제출하지 않고, type=submit이면 제출한다", async () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button>취소</Button>
        <Button type="submit">저장</Button>
      </form>,
    );
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(submit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(submit).toHaveBeenCalledOnce();
  });

  it("loading이면 이름은 그대로 두고 눌리지 않는다(disabled={false}를 함께 줘도)", async () => {
    const click = vi.fn();
    render(<Button loading disabled={false} onClick={click}>저장</Button>);
    const button = screen.getByRole("button", { name: "저장" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    await userEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });
});

describe("FormField", () => {
  it.each([
    ["Input", <Input key="i" />, "INPUT"],
    ["Select", <Select key="s"><option>가</option></Select>, "SELECT"],
    ["Textarea", <Textarea key="t" />, "TEXTAREA"],
  ])("%s: 라벨·id·name·도움말·오류가 저절로 이어지고, 이름은 라벨뿐이다", (_n, control, tag) => {
    render(<FormField label="금액" required help="원 단위" error="숫자만">{control}</FormField>);
    const field = screen.getByLabelText("금액"); // the exact text: the * is not part of the name
    expect(field.tagName).toBe(tag);
    expect(field.id).not.toBe("");
    expect(field).toHaveAttribute("name", field.id);
    expect(field).toBeRequired();
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription("숫자만 원 단위");
    expect(screen.getByRole("alert")).toHaveTextContent("숫자만");
    expect(screen.getByText("*")).toHaveAttribute("aria-hidden", "true");
  });

  it("같은 라벨이 둘이어도 id가 겹치지 않고, id와 name은 정해 줄 수 있다", () => {
    render(
      <>
        <FormField label="메모"><Input /></FormField>
        <FormField label="메모"><Input /></FormField>
        <FormField label="이메일" id="email"><Input name="mail" aria-describedby="more" /></FormField>
      </>,
    );
    const [a, b] = screen.getAllByLabelText("메모");
    expect(a.id).not.toBe(b.id);
    expect(a).not.toBeRequired();
    expect(a).not.toHaveAttribute("aria-invalid");
    expect(a).not.toHaveAttribute("aria-describedby");
    const email = screen.getByLabelText("이메일");
    expect(email).toHaveAttribute("id", "email");
    expect(email).toHaveAttribute("name", "mail");
    expect(email).toHaveAttribute("aria-describedby", "more");
  });

  it("FormField 없이 써도 id와 name이 있다", () => {
    render(<Input aria-label="검색" />);
    expect(screen.getByLabelText("검색").id).not.toBe("");
    expect(screen.getByLabelText("검색")).toHaveAttribute("name");
  });
});

describe("Tabs", () => {
  const tabs = [{ id: "a", label: "가" }, { id: "b", label: "나" }, { id: "c", label: "다" }] as const;
  function Demo() {
    const [value, setValue] = useState<"a" | "b" | "c">("a");
    return <Tabs label="종류" tabs={tabs} value={value} onChange={setValue} idPrefix="x-" panelId="panel" />;
  }
  it("←/→는 끝에서 돌고 Home·End로 처음·끝을 고르며, Tab 순서에는 고른 탭만 있다", async () => {
    render(<Demo />);
    const list = screen.getByRole("tablist", { name: "종류" });
    const tab = (name: string) => within(list).getByRole("tab", { name });
    expect(tab("가")).toHaveAttribute("id", "x-a");
    expect(tab("가")).toHaveAttribute("aria-controls", "panel");
    await userEvent.tab();
    expect(tab("가")).toHaveFocus();
    for (const [key, name] of [["{ArrowLeft}", "다"], ["{ArrowRight}", "가"], ["{ArrowRight}", "나"], ["{End}", "다"], ["{Home}", "가"]] as const) {
      await userEvent.keyboard(key);
      expect(tab(name)).toHaveFocus();
      expect(within(list).getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true")).toEqual([tab(name)]);
      expect(within(list).getAllByRole("tab").filter((t) => t.tabIndex === 0)).toEqual([tab(name)]);
    }
    await userEvent.click(tab("나"));
    expect(tab("나")).toHaveAttribute("aria-selected", "true");
  });

  it.each(["altKey", "ctrlKey", "metaKey", "shiftKey"])("%s와 함께 누르면 브라우저 단축키(뒤로 가기 등)에 맡긴다", (modifier) => {
    render(<Demo />);
    const first = screen.getByRole("tab", { name: "가" });
    expect(fireEvent.keyDown(first, { key: "ArrowRight", [modifier]: true })).toBe(true); // true: not prevented
    expect(first).toHaveAttribute("aria-selected", "true");
  });
});

describe("FileDropzone", () => {
  const file = (name: string) => new File(["x"], name, { type: "application/pdf" });
  const zone = () => screen.getByLabelText<HTMLInputElement>("거래내역 PDF");
  it("고르거나 떨어뜨린 파일을 같은 콜백에 넘기고, 같은 파일을 다시 고를 수 있다", async () => {
    const pick = vi.fn();
    render(<FileDropzone label="거래내역 PDF" hint="10MB 이하" accept=".pdf" onPick={pick} />);
    expect(zone()).toHaveAccessibleDescription("10MB 이하");
    const f = file("a.pdf");
    await userEvent.upload(zone(), f);
    expect(zone().value).toBe("");
    await userEvent.upload(zone(), f);
    fireEvent.drop(zone().closest("label")!, { dataTransfer: { files: [file("b.exe")] } });
    expect(pick.mock.calls.map(([x]) => x.name)).toEqual(["a.pdf", "a.pdf", "b.exe"]); // a drop is not filtered: the caller checks
  });

  it("꺼져 있으면 떨어뜨린 파일을 받지 않지만, 브라우저가 그 파일을 열게 두지도 않는다", () => {
    const pick = vi.fn();
    render(<FileDropzone label="거래내역 PDF" disabled fileName="a.pdf" onPick={pick} />);
    expect(zone()).toBeDisabled();
    expect(screen.getByText("a.pdf")).toBeInTheDocument();
    const drop = createEvent.drop(zone().closest("label")!, { dataTransfer: { files: [file("b.pdf")] } });
    fireEvent(zone().closest("label")!, drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(pick).not.toHaveBeenCalled();
  });
});

describe("표시용", () => {
  it("Table: 표의 바로 위 상자가 가로로 스크롤되고 숫자 칸은 오른쪽 정렬·같은 너비 숫자다", () => {
    render(
      <Table aria-label="표" wrapperClassName="print:overflow-visible">
        <thead><tr><Th>날짜</Th><Th numeric>금액</Th></tr></thead>
        <tbody><tr><Td>3월</Td><Td numeric>1,000원</Td></tr></tbody>
      </Table>,
    );
    expect(screen.getByRole("table", { name: "표" }).parentElement).toHaveClass("overflow-x-auto", "print:overflow-visible");
    expect(screen.getByRole("columnheader", { name: "금액" })).toHaveAttribute("scope", "col");
    for (const el of [screen.getByRole("columnheader", { name: "금액" }), screen.getByRole("cell", { name: "1,000원" })]) {
      expect(el).toHaveClass("text-right", "tabular-nums");
    }
    expect(screen.getByRole("cell", { name: "3월" })).not.toHaveClass("text-right");
  });

  it("Alert: reveal은 나타날 때 한 번만 화면 안으로 옮긴다. 다시 그릴 때나 reveal이 없을 때는 옮기지 않는다", () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const { rerender } = render(<Alert role="alert">실패</Alert>);
    expect(scrolled).not.toHaveBeenCalled();
    rerender(<Alert key="new" role="alert" reveal>실패</Alert>);
    rerender(<Alert key="new" role="alert" reveal>또 실패</Alert>); // the reader may have scrolled on by now
    expect(scrolled.mock.contexts).toEqual([screen.getByRole("alert")]);
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" }); // no jump when it is in view already
    expect(screen.getByRole("alert")).toHaveClass("scroll-mt-20"); // not under the bar at the top of the screen
  });

  it("Alert: role은 준 것만 붙는다", () => {
    render(
      <>
        <Alert>안내</Alert>
        <Alert tone="danger" role="alert" action={<button type="button">다시</button>}>실패</Alert>
      </>,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("실패");
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "다시" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("PageHeader·EmptyState·Card·Badge", () => {
    render(
      <MemoryRouter>
        <PageHeader title="예산" back={{ to: "/ledger", label: "장부" }} subtitle="2026년도" badge={<Badge tone="income">수입</Badge>} actions={<button type="button">추가</button>} />
        <Card as="section" aria-label="상자">
          <EmptyState title="거래가 없습니다" description="먼저 작성해 주세요." action={<a href="/x">작성</a>} />
        </Card>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "예산" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← 장부" })).toHaveAttribute("href", "/ledger");
    expect(screen.getByText("수입")).toHaveClass("text-income");
    expect(screen.getByRole("button", { name: "추가" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "상자" })).getByRole("link", { name: "작성" })).toBeInTheDocument();
  });
});
