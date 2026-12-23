import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, vi } from "vitest";
import ConfirmDialog from "../components/ui/ConfirmDialog";

let host: ReturnType<typeof render>;

// A question left open means the action never ran: "nothing went wrong afterwards" would pass without testing anything
afterEach(() => {
  const open = document.querySelector('[role="alertdialog"]:not([inert]) h2')?.textContent;
  expect.soft(open, "이 테스트는 확인 창에 답하지 않고 끝났다").toBeUndefined(); // soft: the clean-up after this must still run
});

/** Layout mounts the dialog in the app. A screen rendered on its own needs it too, or every question is answered no. */
export function mountConfirm() {
  host = render(<ConfirmDialog scope="here" />);
}

/** What Layout tells the dialog when the screen, the year or the department changes. */
export function moveAway() {
  host.rerender(<ConfirmDialog scope="elsewhere" />);
}

/** Waits for the question, presses its button with this name and returns what was asked: the title, then the message. */
export async function answer(button: string): Promise<string> {
  const dialog = await screen.findByRole("alertdialog");
  const asked = [...dialog.querySelectorAll("h2, p")].map((el) => el.textContent).join("\n");
  const now = performance.now.bind(performance);
  const later = vi.spyOn(performance, "now").mockImplementation(() => now() + 1000); // a press right after the question does not count
  await userEvent.click(within(dialog).getByRole("button", { name: button }));
  later.mockRestore();
  return asked;
}
