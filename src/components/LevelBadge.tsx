import { level, type Level } from "../lib/budget";
import Badge from "./ui/Badge";

const BADGES: Record<Exclude<Level, "ok">, { text: string; tone: "warning" | "danger" }> = {
  warn: { text: "주의", tone: "warning" },
  over: { text: "초과", tone: "danger" },
};

/** 주의 (Amber) from 80% of the plan confirmed, 초과 (Red) above it; nothing below 80%. */
export default function LevelBadge({ planned, confirmed }: { planned: number; confirmed: number }) {
  const l = level(planned, confirmed);
  if (l === "ok") return null;
  return (
    <Badge tone={BADGES[l].tone} className="ml-2">
      {BADGES[l].text}
    </Badge>
  );
}
