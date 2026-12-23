/** The logo tile (the same as the tab icon). Decorative: the name is written next to it. */
export default function BrandMark({ className = "h-8 w-8 text-lg" }: { className?: string }) {
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-lg bg-brand-strong font-bold text-white ${className}`}>
      C
    </span>
  );
}
