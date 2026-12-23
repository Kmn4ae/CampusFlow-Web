import { onTestFinished, vi } from "vitest";

/** jsdom has no matchMedia, so every motion is off in tests. This turns them on until the test ends and returns the
 * Web Animations calls: jsdom has neither element.animate nor DOMMatrixReadOnly. */
export function allowMotion({ reduced = false } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("reduce") }));
  vi.stubGlobal("DOMMatrixReadOnly", class { m42 = 0; });
  const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
  HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
  onTestFinished(() => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });
  return animate;
}
