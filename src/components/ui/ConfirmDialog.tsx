import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { usePresence } from "../../lib/motion";
import Button from "./Button";

const ASK = "campusflow:confirm";
/** ms. A press this soon after the question still belongs to the one that asked (a second Enter, a double click or tap):
 * nobody has read it yet. */
export const TOO_SOON = 500;

interface Question {
  title: string;
  /** What will happen; its line breaks are kept. */
  message: string;
  confirmLabel?: string;
  /** "닫기" when the action itself is a 취소: [취소] [초대 취소] does not say which is which. */
  cancelLabel?: string;
  /** danger (hard to take back): a red button, and the keyboard starts on the way out. */
  tone?: "primary" | "danger";
}
type Asked = Question & { answer(ok: boolean): void };

/** Asks before an action; true only when its button was pressed. Also no: when nobody can ask (another question is open,
 * or no host), and when the screen, year or department it was asked in goes away. What runs afterwards must use the
 * values the question was made from: the page goes on living behind it, unlike behind the browser's own dialog. */
export const confirmDialog = (question: Question): Promise<boolean> =>
  new Promise((resolve) => {
    const asked = new CustomEvent<Asked>(ASK, { cancelable: true, detail: { ...question, answer: resolve } });
    if (window.dispatchEvent(asked)) resolve(false); // nobody took it
  });

/** The one place where questions are shown; Layout mounts it, and a screen outside it its own. `scope` is where the reader is: a new one answers no. */
export default function ConfirmDialog({ scope }: { scope: string }) {
  const id = useId();
  const [question, setQuestion] = useState<Asked | null>(null); // still shown while it fades out
  const [open, setOpen] = useState(false);
  const present = usePresence(open);
  const waiting = useRef<{ answer: Asked["answer"]; from: HTMLElement | null } | null>(null);
  const shownAt = useRef(0);
  const card = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  const tooSoon = () => performance.now() - shownAt.current < TOO_SOON;

  const settle = (ok: boolean) => {
    const asked = waiting.current;
    if (!asked) return;
    waiting.current = null;
    setOpen(false);
    asked.from?.focus({ preventScroll: true }); // before the answer: acting on it may disable this very button
    asked.answer(ok);
  };

  useEffect(() => {
    const ask = (e: Event) => {
      if (waiting.current) return;
      e.preventDefault();
      const asked = (e as CustomEvent<Asked>).detail;
      waiting.current = { answer: asked.answer, from: document.activeElement as HTMLElement | null };
      setQuestion(asked);
      setOpen(true);
    };
    window.addEventListener(ASK, ask);
    return () => window.removeEventListener(ASK, ask);
  }, []);

  // In the very commit that shows the next screen or year, or takes the host away: no click can come in between
  useLayoutEffect(() => () => settle(false), [scope]);

  useLayoutEffect(() => {
    if (!question || !open) return;
    shownAt.current = performance.now();
    const first = (question.tone === "danger" ? cancel : confirm).current;
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") settle(false);
      else if (e.key === "Tab") (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
      else if (e.key !== "Enter" && e.key !== " ") return;
      else if (!e.repeat && !tooSoon()) return;
      e.preventDefault();
      e.stopPropagation(); // a dialog of the page may lie under this one and listen for Esc too
    };
    // Focus can also land behind without Tab (back from the address bar, a list drawn again): Enter would press what is there
    const onFocus = (e: FocusEvent) => {
      if (waiting.current && !card.current?.contains(e.target as Node)) first?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, [question, open]);

  if (!question || !present) return null;
  const { title, message, confirmLabel = "확인", cancelLabel = "취소", tone = "primary" } = question;
  return (
    <div
      onMouseDown={(e) => e.preventDefault()} // the keyboard stays on the buttons wherever the mouse goes
      onClickCapture={(e) => tooSoon() && e.stopPropagation()}
      onClick={(e) => e.target === e.currentTarget && settle(false)}
      className={`fixed inset-0 z-60 flex items-center justify-center overflow-hidden overscroll-contain bg-ink/40 p-4 transition-opacity duration-200 print:hidden ${
        open ? "starting:opacity-0" : "opacity-0"
      }`}
    >
      <div
        ref={card}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-message`}
        inert={!open}
        className={`max-h-[90dvh] w-full max-w-sm overflow-y-auto overscroll-contain break-words break-keep rounded-2xl border border-black/[0.04] bg-card p-6 text-sm text-ink shadow-xl transition-[scale] duration-200 ease-glide ${
          open ? "starting:scale-95" : "scale-95"
        }`}
      >
        <h2 id={`${id}-title`} className="text-base font-semibold">{title}</h2>
        <p id={`${id}-message`} className="mt-2 whitespace-pre-line text-ink-muted">{message}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button ref={cancel} onClick={() => settle(false)}>{cancelLabel}</Button>
          <Button ref={confirm} variant={tone} onClick={() => settle(true)}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
