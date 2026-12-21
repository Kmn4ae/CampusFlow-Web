import { level, type Level } from "../lib/budget";

const BADGES: Record<Exclude<Level, "ok">, { text: string; cls: string }> = {
  warn: { text: "주의", cls: "bg-amber-100 text-amber-800" },
  over: { text: "초과", cls: "bg-red-100 text-red-700" },
};

/** 주의 (Amber) from 80% of the plan confirmed, 초과 (Red) above it; nothing below 80%. */
export default function LevelBadge({ planned, confirmed }: { planned: number; confirmed: number }) {
  const l = level(planned, confirmed);
  if (l === "ok") return null;
  return <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-medium ${BADGES[l].cls}`}>{BADGES[l].text}</span>;
}
