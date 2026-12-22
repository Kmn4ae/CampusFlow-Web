import { X } from "lucide-react";
import { useEffect, useState } from "react";

const TOAST = "campusflow:toast";

/** Shows a short completion message in the corner; it stays across page changes because Layout owns it. */
export function notify(message: string) {
  window.dispatchEvent(new CustomEvent<string>(TOAST, { detail: message }));
}

export default function Toast() {
  // A fresh id per notice: the same text twice in a row is drawn (and announced) again
  const [message, setMessage] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const show = (e: Event) => {
      setMessage((m) => ({ id: (m?.id ?? 0) + 1, text: (e as CustomEvent<string>).detail }));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(null), 3500);
    };
    window.addEventListener(TOAST, show);
    return () => {
      window.removeEventListener(TOAST, show);
      window.clearTimeout(timer);
    };
  }, []);
  // The live region stays mounted so screen readers announce each new message
  return (
    <div role="status" className="fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)] print:hidden">
      {message && (
        <div key={message.id} className="flex items-center gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg">
          {message.text}
          <button type="button" aria-label="알림 닫기" onClick={() => setMessage(null)} className="rounded p-0.5 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-white">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
