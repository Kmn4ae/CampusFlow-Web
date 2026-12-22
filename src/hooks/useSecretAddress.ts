import { useEffect } from "react";

/** For a page whose address carries a secret: keep it out of search engines and out of the Referer of anything the page opens. */
export function useSecretAddress(): void {
  useEffect(() => {
    const metas = [
      ["robots", "noindex,nofollow"],
      ["referrer", "no-referrer"],
    ].map(([name, content]) => {
      const m = document.createElement("meta");
      m.name = name;
      m.content = content;
      document.head.appendChild(m);
      return m;
    });
    return () => metas.forEach((m) => m.remove());
  }, []);
}
