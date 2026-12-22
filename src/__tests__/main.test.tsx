import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../App", () => ({
  default: () => {
    throw new Error("secret-2024000001");
  },
}));

afterEach(() => vi.unstubAllGlobals());

describe("main", () => {
  it("렌더 오류가 나면 흰 화면 대신 안내·새로고침·처음 화면 링크를 보이고 오류 내용은 숨긴다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the caught error
    const root = document.body.appendChild(Object.assign(document.createElement("div"), { id: "root" }));
    await act(async () => {
      await import("../main");
    });
    expect(screen.getByRole("alert")).toHaveTextContent("저장하지 않은 입력은 사라질 수 있습니다.");
    expect(screen.getByRole("link", { name: "처음 화면으로" })).toHaveAttribute("href", "/");
    expect(document.body).not.toHaveTextContent("secret-2024000001");
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    await userEvent.click(screen.getByRole("button", { name: "새로고침" }));
    expect(reload).toHaveBeenCalled();
    root.remove();
  });
});
