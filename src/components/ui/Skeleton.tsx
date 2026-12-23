import type { ReactNode } from "react";

/** A gray block where something is about to show; give it its size. Paper and reduced motion stop the pulse (index.css). */
export default function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-xl bg-surface-muted ${className}`} />;
}

/** What a screen shows until its data is in: blocks laid out like the screen. Only the words reach a screen reader. */
export function SkeletonScreen({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">불러오는 중…</span>
      {children}
    </div>
  );
}
