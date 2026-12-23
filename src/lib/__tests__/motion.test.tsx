import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Collapse from "../../components/ui/Collapse";
import { allowMotion } from "../../test/motion";
import { noMotion, useCountUp, useFlipList, useSlideIn } from "../motion";

const TOTAL = 1_234_567;
function Count({ value }: { value: number }) {
  return <output>{useCountUp(value)}</output>;
}
const shown = () => Number(screen.getByRole("status").textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("noMotion", () => {
  it("matchMedia가 없거나 줄이기를 켰으면 참이다", () => {
    expect(noMotion()).toBe(true);
    allowMotion({ reduced: true });
    expect(noMotion()).toBe(true);
    allowMotion();
    expect(noMotion()).toBe(false);
  });
});

describe("useCountUp", () => {
  it("0에서 올라가 정확히 그 값에서 멈추고, 값이 바뀌면 보이던 수에서 이어 간다", () => {
    allowMotion();
    const { rerender } = render(<Count value={TOTAL} />);
    expect(shown()).toBe(0);
    act(() => vi.advanceTimersByTime(150));
    const half = shown();
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(TOTAL);
    rerender(<Count value={-500} />); // on the way
    expect(shown()).toBe(half);
    act(() => vi.advanceTimersByTime(500));
    expect(shown()).toBe(-500);
  });

  it("줄이기를 켰거나 가려진 탭이면 처음부터 최종값이다", () => {
    allowMotion({ reduced: true });
    const { rerender, unmount } = render(<Count value={TOTAL} />);
    expect(shown()).toBe(TOTAL);
    rerender(<Count value={5} />);
    expect(shown()).toBe(5);
    unmount();
    allowMotion();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    render(<Count value={TOTAL} />);
    expect(shown()).toBe(TOTAL);
  });
});

describe("Collapse", () => {
  const panel = (open: boolean, text = "내용") => <Collapse open={open}>{open && <input aria-label={text} />}</Collapse>;
  const field = () => screen.queryByLabelText("내용") as HTMLInputElement | null;

  it("접히는 동안 내용은 남지만 쓸 수 없고, 다 접히면 사라진다", () => {
    allowMotion();
    const { rerender } = render(panel(true));
    rerender(panel(false));
    expect(field()!.closest("[inert]")).not.toBeNull();
    act(() => vi.advanceTimersByTime(300));
    expect(field()).toBeNull();
  });

  it("접히는 도중 다시 열면 같은 자리에서 되돌아가고, 내용은 새로 연 것이다", () => {
    allowMotion();
    const { rerender, container } = render(panel(true));
    const box = container.firstElementChild;
    field()!.value = "쓰던 것";
    rerender(panel(false));
    act(() => vi.advanceTimersByTime(100));
    rerender(panel(true));
    act(() => vi.advanceTimersByTime(300));
    expect(container.firstElementChild).toBe(box); // the same element: its transition turns around
    expect(box).not.toHaveAttribute("inert");
    expect(field()!.value).toBe("");
  });

  it("펼치는 모션은 열 때 한 번뿐이고, appear={false}면 처음부터 펼쳐져 있다", () => {
    allowMotion();
    const { rerender, container, unmount } = render(panel(true));
    expect(container.firstElementChild).toHaveClass("fold-in");
    fireEvent.transitionStart(container.firstElementChild!);
    expect(container.firstElementChild).not.toHaveClass("fold-in"); // or a hidden tab would unfold it again when shown
    rerender(panel(false));
    act(() => vi.advanceTimersByTime(300));
    rerender(panel(true));
    expect(container.firstElementChild).toHaveClass("fold-in");
    unmount();
    const { container: other } = render(<Collapse open appear={false}>내용</Collapse>);
    expect(other.firstElementChild).not.toHaveClass("fold-in");
  });

  it("줄이기를 켰으면 바로 사라진다", () => {
    allowMotion({ reduced: true });
    const { rerender } = render(panel(true));
    rerender(panel(false));
    expect(field()).toBeNull();
  });
});

describe("목록과 탭", () => {
  function List({ ids }: { ids: string[] }) {
    return (
      <ul ref={useFlipList<HTMLUListElement>(ids.join())}>
        {ids.map((id) => <li key={id}>{id}</li>)}
      </ul>
    );
  }
  it("순서가 바뀌면 움직인 항목만 옛 자리에서 출발한다", () => {
    const animate = allowMotion();
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) * 40;
    });
    const { rerender } = render(<List ids={["a", "b", "c"]} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<List ids={["b", "a", "c"]} />);
    const moves = animate.mock.contexts.map((el, i) => [(el as unknown as HTMLElement).textContent, (animate.mock.calls as unknown as [Keyframe[]][])[i][0][0].transform]);
    expect(moves).toEqual([["b", "translateY(40px)"], ["a", "translateY(-40px)"]]);
  });

  function Panel({ at }: { at: number }) {
    return <div ref={useSlideIn<HTMLDivElement>(at)} />;
  }
  it("오른쪽 탭은 오른쪽에서, 왼쪽 탭은 왼쪽에서 들어오고, 처음에는 움직이지 않는다", () => {
    const animate = allowMotion();
    const from = () => (animate.mock.calls as unknown as [Keyframe[]][]).map(([k]) => k[0].transform);
    const { rerender } = render(<Panel at={0} />);
    expect(from()).toEqual([]);
    rerender(<Panel at={2} />);
    rerender(<Panel at={1} />);
    rerender(<Panel at={1} />);
    expect(from()).toEqual(["translateX(12px)", "translateX(-12px)"]);
  });
});
