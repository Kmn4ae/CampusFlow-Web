import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const TOAST = "campusflow:toast";
const TOAST_GONE = "campusflow:toast-gone";

interface Notice {
  id: number;
  text: string;
  action?: { label: string; onClick(): void };
}
let lastId = 0;

/** Shows a short completion message in the corner; it stays across page changes because Layout owns it.
 * With an `action` it stays longer. Returns a function that takes this message away: call it when the action has
 * nothing left to act on (the screen it belongs to is gone). */
export function notify(message: string, options?: { action?: Notice["action"] }): () => void {
  const id = ++lastId;
  window.dispatchEvent(new CustomEvent<Notice>(TOAST, { detail: { id, text: message, action: options?.action } }));
  return () => window.dispatchEvent(new CustomEvent<number>(TOAST_GONE, { detail: id }));
}

export default function Toast() {
  // Keyed by its id: the same text twice in a row is drawn (and announced) again
  const [message, setMessage] = useState<Notice | null>(null);
  const timer = useRef<number>(undefined);
  const hold = () => window.clearTimeout(timer.current);
  const leaveIn = (ms: number) => {
    hold();
    timer.current = window.setTimeout(() => setMessage(null), ms);
  };
  useEffect(() => {
    const show = (e: Event) => {
      const notice = (e as CustomEvent<Notice>).detail;
      setMessage(notice);
      leaveIn(notice.action ? 8000 : 3500);
    };
    const gone = (e: Event) => setMessage((m) => (m?.id === (e as CustomEvent<number>).detail ? null : m));
    window.addEventListener(TOAST, show);
    window.addEventListener(TOAST_GONE, gone);
    return () => {
      window.removeEventListener(TOAST, show);
      window.removeEventListener(TOAST_GONE, gone);
      hold();
    };
  }, []);
  // The live region stays mounted so screen readers announce each new message
  return (
    <div role="status" className="fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)] break-words break-keep sm:max-w-xl print:hidden">
      {message && (
        <div
          key={message.id}
          // It does not leave while someone is on their way to its button
          onPointerEnter={hold}
          onPointerLeave={(e) => !e.currentTarget.contains(document.activeElement) && leaveIn(3500)}
          onFocus={hold}
          onBlur={(e) => !e.currentTarget.matches(":hover") && leaveIn(3500)}
          className="flex items-center gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg"
        >
          {message.text}
          {message.action && (
            <button
              type="button"
              onClick={() => {
                message.action?.onClick();
                setMessage(null);
              }}
              className="shrink-0 rounded px-1.5 py-0.5 font-semibold underline underline-offset-4 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
            >
              {message.action.label}
            </button>
          )}
          <button type="button" aria-label="알림 닫기" onClick={() => setMessage(null)} className="rounded p-0.5 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
