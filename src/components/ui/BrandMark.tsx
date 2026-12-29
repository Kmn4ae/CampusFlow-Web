/** The logo tile (the same as the tab icon; on the navy shell it turns light). Decorative: the name is written next to it. */
export default function BrandMark({ className = "h-8 w-8 text-lg" }: { className?: string }) {
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-md bg-brand-strong font-bold text-card ${className}`}>
      C
    </span>
  );
}
