import { useEffect, useRef, useState } from "react";

const btn = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50 disabled:opacity-50";

interface State {
  scope: string;
  busy: boolean;
  error: string | null;
}

/** One button that asks the server for a PDF and shows its own progress and error. `scope` names what the PDF is about
 * (organization and year): when it changes, the busy flag and the error of the scope it leaves are dropped for good (also
 * when it comes back later), and a request that was still running reports nothing afterwards. */
export default function PdfDownloadButton({
  label,
  scope,
  disabled,
  download,
}: {
  label: string;
  scope: string;
  disabled?: boolean;
  download: () => Promise<void>;
}) {
  const [state, setState] = useState<State>({ scope, busy: false, error: null });
  if (state.scope !== scope) setState({ scope, busy: false, error: null }); // adjusted while rendering: no frame shows the old scope's text
  const epoch = useRef(0); // one number per scope visit: a request keeps the one it started in
  useEffect(() => {
    epoch.current += 1;
  }, [scope]);

  async function click() {
    const era = epoch.current;
    const at = scope;
    setState({ scope: at, busy: true, error: null });
    let error: string | null = null;
    try {
      await download();
    } catch (e) {
      error = e instanceof Error ? e.message : "PDF를 내려받지 못했습니다.";
    }
    if (epoch.current !== era) return; // the scope was left meanwhile: its state is already gone
    setState({ scope: at, busy: false, error });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={btn} disabled={disabled || state.busy} onClick={() => void click()}>
        {state.busy ? "PDF 만드는 중…" : label}
      </button>
      {state.error && (
        <span role="alert" className="text-red-700">
          {state.error}
        </span>
      )}
    </span>
  );
}
