import { useEffect } from "react";

/** While `on`, the browser asks (in its own words) before it reloads or closes the page. Moving inside the app is not asked about. */
export function useLeaveWarning(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [on]);
}
