import { act, render, screen } from "@testing-library/react";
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
});
