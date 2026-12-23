import { useEffect, useState } from "react";
import { evidenceUrl, isPdf } from "../lib/db/ledger";
import Alert from "./ui/Alert";

/** An attached evidence file: image preview or PDF link through a short-lived signed URL. */
export default function EvidenceView({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    setUrl(null);
    setFailed(false);
    const load = () =>
      evidenceUrl(path).then(
        (u) => {
          if (stale) return;
          setUrl(u);
          setFailed(false); // a later renewal recovers from a passing failure
        },
        () => !stale && setFailed(true),
      );
    void load();
    const renew = setInterval(load, 9 * 60 * 1000); // the signed URL lives 10 minutes: links must not go stale on an open screen
    return () => {
      stale = true;
      clearInterval(renew);
    };
  }, [path]);

  if (failed) return <Alert tone="danger" role="alert">증빙을 불러오지 못했습니다.</Alert>;
  if (!url) return <p className="text-sm text-ink-muted">증빙을 불러오는 중…</p>;
  return isPdf(path) ? (
    <a href={url} target="_blank" rel="noreferrer" className="focus-ring rounded text-sm text-brand-strong underline">
      증빙 PDF 열기
    </a>
  ) : (
    <a href={url} target="_blank" rel="noreferrer" className="focus-ring block w-fit rounded">
      <img src={url} alt="증빙" className="max-h-80 max-w-full rounded-lg border border-surface-muted" />
    </a>
  );
}
