import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowMotion } from "../../../test/motion";
import ConfirmDialog, { confirmDialog } from "../ConfirmDialog";

type Question = Parameters<typeof confirmDialog>[0];
const publish: Question = { title: "공개할까요?", message: "누구나 볼 수 있습니다.", confirmLabel: "발행하기" };
const resign: Question = { title: "사직할까요?", message: "되돌릴 수 없습니다.", confirmLabel: "사직하기", tone: "danger" };

let clock: number;
beforeEach(() => {
  clock = 10_000;
  const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
  return () => now.mockRestore();
});

/** Asks, and by default lets the first half second pass, in which a press does not count. */
const ask = (question: Question, wait = 500) => {
  const answered = vi.fn();
  act(() => void confirmDialog(question).then(answered));
  clock += wait;
  return answered;
};
const dialog = () => screen.queryByRole("alertdialog");
const button = (name: string) => within(dialog()!).getByRole("button", { name });
const page = (
  <>
    <button>앞 버튼</button>
    <button>뒤 버튼</button>
    <ConfirmDialog scope="a" />
  </>
);

describe("ConfirmDialog", () => {
  it("제목과 설명이 이름과 설명으로 읽히고, 줄바꿈은 그대로 둔다", () => {
    render(page);
    expect(dialog()).toBeNull();
    ask({ ...resign, message: "권한이 회수됩니다.\n\n사유: 휴학" });
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(dialog()).toHaveAccessibleName("사직할까요?");
    expect(dialog()).toHaveAccessibleDescription("권한이 회수됩니다. 사유: 휴학");
    const message = screen.getByText(/권한이 회수됩니다/);
    expect(message.textContent).toBe("권한이 회수됩니다.\n\n사유: 휴학");
    expect(message).toHaveClass("whitespace-pre-line");
  });

  it("확인은 true, 취소는 false로 답하고 창을 닫는다. 버튼 이름의 기본값은 확인과 취소", async () => {
    render(page);
    for (const [name, ok] of [["확인", true], ["취소", false]] as const) {
      const answered = ask({ title: "계속할까요?", message: "설명" });
      expect(answered).not.toHaveBeenCalled();
      await userEvent.click(button(name));
      expect(answered).toHaveBeenCalledExactlyOnceWith(ok);
      expect(dialog()).toBeNull();
    }
    ask({ ...resign, cancelLabel: "닫기" });
    expect(within(dialog()!).getAllByRole("button").map((b) => b.textContent)).toEqual(["닫기", "사직하기"]);
  });

  it("danger는 빨간 버튼에 취소부터, primary는 파란 버튼에 확인부터 초점을 둔다", async () => {
    render(page);
    ask(resign);
    expect(button("취소")).toHaveFocus();
    expect(button("사직하기")).toHaveClass("bg-danger");
    await userEvent.click(button("취소"));
    ask(publish);
    expect(button("발행하기")).toHaveFocus();
    expect(button("발행하기")).toHaveClass("bg-brand-strong");
  });

  it("Tab과 Shift+Tab은 두 버튼 사이만 돈다", async () => {
    render(page);
    ask(resign);
    for (const shift of [false, true]) {
      for (const name of ["사직하기", "취소", "사직하기", "취소"]) {
        await userEvent.tab({ shift });
        expect(button(name)).toHaveFocus();
      }
    }
  });

  it("Tab이 아닌 길로 초점이 뒤 화면에 닿아도 창으로 되돌린다", () => {
    render(page);
    const answered = ask(resign);
    act(() => screen.getByRole("button", { name: "앞 버튼" }).focus());
    expect(button("취소")).toHaveFocus();
    expect(answered).not.toHaveBeenCalled();
  });

  it("Esc는 바로 false이고, 창 밑에 깔린 화면의 Esc까지 닫지 않는다", async () => {
    render(page);
    const below = vi.fn();
    window.addEventListener("keydown", below);
    const answered = ask(publish, 0);
    await userEvent.keyboard("{Escape}");
    expect(answered).toHaveBeenCalledExactlyOnceWith(false);
    expect(dialog()).toBeNull();
    expect(below).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}"); // closed: the key is the page's again
    expect(below).toHaveBeenCalledOnce();
    window.removeEventListener("keydown", below);
  });

  it("뒤 배경을 누르면 false, 카드 안을 누르면 그대로다", async () => {
    render(page);
    const answered = ask(publish);
    await userEvent.click(screen.getByText("누구나 볼 수 있습니다."));
    await userEvent.click(dialog()!);
    expect(answered).not.toHaveBeenCalled();
    expect(button("발행하기")).toHaveFocus(); // a click on the card does not take the keyboard away
    await userEvent.click(dialog()!.parentElement!);
    expect(answered).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("닫히면 묻게 한 버튼으로 초점을 돌려주고, 그다음에 답한다(답을 받아 그 버튼이 꺼져도 된다)", async () => {
    render(page);
    const opener = screen.getByRole("button", { name: "뒤 버튼" });
    for (const close of [() => userEvent.click(button("발행하기")), () => userEvent.click(button("취소")), () => userEvent.keyboard("{Escape}")]) {
      opener.focus();
      let focused: Element | null = null;
      act(() => void confirmDialog(publish).then(() => (focused = document.activeElement)));
      clock += 500;
      expect(opener).not.toHaveFocus();
      await close();
      expect(focused).toBe(opener);
    }
  });

  it("이미 묻고 있으면 새 질문은 바로 false이고, 먼저 연 질문은 그대로 답을 기다린다", async () => {
    render(page);
    const first = ask(publish);
    const second = vi.fn();
    await act(async () => void confirmDialog(resign).then(second));
    expect(second).toHaveBeenCalledExactlyOnceWith(false);
    expect(dialog()).toHaveAccessibleName("공개할까요?");
    expect(first).not.toHaveBeenCalled();
    await userEvent.click(button("발행하기"));
    expect(first).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("물을 곳이 없으면(Layout 밖) 바로 false", async () => {
    await expect(confirmDialog(publish)).resolves.toBe(false);
  });

  it("있던 자리(scope)가 바뀌거나 호스트가 사라지면 false, 같은 자리에서 다시 그려지면 그대로다", async () => {
    const view = render(<ConfirmDialog scope="a" />);
    const moved = ask(publish);
    view.rerender(<ConfirmDialog scope="a" />);
    expect(dialog()).toBeInTheDocument();
    view.rerender(<ConfirmDialog scope="b" />);
    expect(dialog()).toBeNull();
    await waitFor(() => expect(moved).toHaveBeenCalledExactlyOnceWith(false));
    const left = ask(resign); // the next question works as usual
    expect(dialog()).toHaveAccessibleName("사직할까요?");
    view.unmount();
    await waitFor(() => expect(left).toHaveBeenCalledExactlyOnceWith(false));
  });

  it("창이 뜨고 0.5초 안의 Enter·Space·클릭은 앞서 누른 것의 나머지로 보고 무시한다", async () => {
    render(page);
    const answered = ask(publish, 499);
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    await userEvent.click(button("발행하기"));
    await userEvent.click(button("취소"));
    await userEvent.click(dialog()!.parentElement!);
    expect(answered).not.toHaveBeenCalled();
    clock += 1;
    await userEvent.keyboard("{Enter}");
    expect(answered).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("계속 누르고 있는 Enter는 0.5초가 지나도 답이 아니다", () => {
    render(page);
    ask(publish, 3000);
    expect(fireEvent.keyDown(button("발행하기"), { key: "Enter", repeat: true })).toBe(false); // prevented
    expect(fireEvent.keyDown(button("발행하기"), { key: "Enter" })).toBe(true);
  });

  describe("모션이 켜져 있으면", () => {
    it("흐려지는 동안 눌러도 답이 바뀌지 않고, 끝나면 사라진다", async () => {
      allowMotion();
      render(page);
      const answered = ask(publish);
      const card = dialog()!;
      const backdrop = card.parentElement!;
      await userEvent.click(button("취소"));
      expect(card).toHaveAttribute("inert"); // closed at once for the keyboard and screen readers
      expect(backdrop).toHaveClass("opacity-0");
      expect(backdrop).not.toHaveClass("pointer-events-none"); // the second half of a double click must not reach the page
      fireEvent.click(within(card).getByText("발행하기"));
      fireEvent.click(backdrop);
      expect(answered).toHaveBeenCalledExactlyOnceWith(false);
      await waitFor(() => expect(card).not.toBeInTheDocument());
    });

    it("흐려지는 동안 온 새 질문은 같은 창에서 바로 묻고, 답은 새 질문에만 간다", async () => {
      allowMotion();
      render(page);
      const opener = screen.getByRole("button", { name: "앞 버튼" });
      opener.focus();
      const first = ask(publish);
      expect(button("발행하기")).toHaveFocus(); // there from the first frame of the fade
      await userEvent.click(button("발행하기"));
      const second = ask(resign);
      expect(dialog()).toHaveAccessibleName("사직할까요?");
      expect(dialog()).not.toHaveAttribute("inert");
      expect(button("취소")).toHaveFocus();
      await userEvent.click(button("사직하기"));
      expect(second).toHaveBeenCalledExactlyOnceWith(true);
      expect(first).toHaveBeenCalledExactlyOnceWith(true);
      expect(opener).toHaveFocus();
    });
  });
});
