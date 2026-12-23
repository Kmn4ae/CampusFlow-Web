import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Toast, { notify } from "../Toast";

afterEach(() => {
  vi.useRealTimers();
});

describe("Toast", () => {
  it("알림을 상태 영역에 보여주고 3.5초 뒤 사라지며, 새 알림은 시간을 다시 잰다", () => {
    vi.useFakeTimers();
    render(<Toast />);
    act(() => notify("제출했습니다."));
    expect(screen.getByRole("status")).toHaveTextContent("제출했습니다.");
    act(() => vi.advanceTimersByTime(3000));
    act(() => notify("승인했습니다."));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByRole("status")).toHaveTextContent("승인했습니다.");
    act(() => vi.advanceTimersByTime(600));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("같은 문구가 연달아 와도 새로 그린다(스크린리더가 다시 읽게)", () => {
    render(<Toast />);
    act(() => notify("항목 순서가 저장되었습니다."));
    const first = screen.getByText("항목 순서가 저장되었습니다.");
    act(() => notify("항목 순서가 저장되었습니다."));
    expect(screen.getByText("항목 순서가 저장되었습니다.")).not.toBe(first);
  });

  it("닫기 버튼으로 바로 닫는다", async () => {
    const user = userEvent.setup();
    render(<Toast />);
    act(() => notify("영수증이 저장되었습니다."));
    await user.click(screen.getByRole("button", { name: "알림 닫기" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("되돌리기 같은 버튼이 있으면 더 오래 남고, 누르면 실행하고 닫힌다", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    render(<Toast />);
    act(() => void notify("1번 줄을 지웠습니다.", { action: { label: "되돌리기", onClick } }));
    act(() => vi.advanceTimersByTime(7000));
    fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("마우스나 초점이 알림 위에 있는 동안에는 사라지지 않는다", () => {
    vi.useFakeTimers();
    render(<Toast />);
    act(() => void notify("1번 줄을 지웠습니다.", { action: { label: "되돌리기", onClick: vi.fn() } }));
    const undo = screen.getByRole("button", { name: "되돌리기" });
    act(() => undo.focus());
    act(() => vi.advanceTimersByTime(60_000));
    expect(undo).toBeInTheDocument();
    fireEvent.pointerEnter(undo.parentElement!); // the mouse only passes by: the focus is still there
    fireEvent.pointerLeave(undo.parentElement!);
    act(() => vi.advanceTimersByTime(60_000));
    expect(undo).toBeInTheDocument();
    act(() => undo.blur());
    act(() => vi.advanceTimersByTime(3500));
    expect(undo).not.toBeInTheDocument();
  });

  it("돌려받은 함수는 자기 알림만 거둔다", () => {
    render(<Toast />);
    let first!: () => void;
    act(() => void (first = notify("지웠습니다.")));
    act(() => void notify("저장했습니다."));
    act(() => first());
    expect(screen.getByRole("status")).toHaveTextContent("저장했습니다.");
    let second!: () => void;
    act(() => void (second = notify("또 지웠습니다.")));
    act(() => second());
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
