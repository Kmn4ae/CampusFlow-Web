import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

// Every motion that needs JavaScript. What CSS can do alone (press, fold, spotlight, unfurl) is in index.css.

/** The length of a routine transition; the same 200ms as in index.css. */
const MS = 200;
const GLIDE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Nothing may move: the person asked for less motion, or there is no browser to ask (tests). Show the end state at once. */
export const noMotion = () =>
  typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts from the number on screen (0 at first) to `value`; it always ends on exactly `value`. */
export function useCountUp(value: number, ms = 350): number {
  const [shown, setShown] = useState(0);
  const at = useRef(0);
  useEffect(() => {
    const from = at.current;
    const show = (n: number) => {
      at.current = n;
      setShown(n);
    };
    if (from === value) return;
    if (noMotion() || document.hidden) return show(value); // no frames run in a hidden tab: it would stay at 0
    let start: number | undefined;
    let frame = requestAnimationFrame(function step(now) {
      start ??= now;
      const p = Math.min((now - start) / ms, 1);
      show(p < 1 ? Math.round(from + (value - from) * (1 - (1 - p) ** 3)) : value);
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return noMotion() ? value : shown;
}

/** True while `open`, and after closing until the closing transition has run. `onGone` is called once it has. */
export function usePresence(open: boolean, onGone?: () => void): boolean {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  useEffect(() => {
    if (open || !present) return;
    const end = () => {
      setPresent(false);
      gone.current?.();
    };
    if (noMotion()) return end();
    const timer = setTimeout(end, MS + 20);
    return () => clearTimeout(timer); // opened again on the way: the transition turns around where it is
  }, [open, present]);
  return open || (present && !noMotion());
}

/** How far a running animation has moved the element down from its place in the layout. */
const shiftY = (el: Element) => (noMotion() ? 0 : new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);

/** The middle of the element's place in the layout, in window coordinates, whatever animation is running on it. */
export function middleY(el: Element): number {
  const box = el.getBoundingClientRect();
  return box.top + box.height / 2 - shiftY(el);
}

/** FLIP for a short list: when `order` changes, its children glide from where they are seen to their new places.
 * Not for the ledger or the roster: it measures every child on every render. */
export function useFlipList<T extends HTMLElement>(order: string) {
  const list = useRef<T>(null);
  const last = useRef({ order, tops: new Map<Element, number>() });
  const running = useRef(new WeakMap<Element, Animation>());
  useLayoutEffect(() => {
    if (noMotion() || !list.current) return;
    const before = last.current;
    const tops = new Map<Element, number>();
    for (const el of list.current.children as HTMLCollectionOf<HTMLElement>) {
      const top = el.offsetTop;
      const was = before.tops.get(el);
      tops.set(el, top);
      if (order === before.order || was == null || was === top) continue;
      const from = was + shiftY(el) - top; // moved again on the way: go on from there
      running.current.get(el)?.cancel();
      running.current.set(el, el.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], { duration: MS, easing: GLIDE }));
    }
    last.current = { order, tops };
  });
  return list;
}

/** Tab panels: the content comes in from the side of the tab that was chosen. Put the ref on what holds the content. */
export function useSlideIn<T extends HTMLElement>(index: number) {
  const panel = useRef<T>(null);
  const last = useRef(index);
  useLayoutEffect(() => {
    const side = Math.sign(index - last.current);
    last.current = index;
    if (side === 0 || noMotion()) return;
    // 12px: less than the page's own padding, so the page never gets a sideways scroll
    panel.current?.animate([{ opacity: 0, transform: `translateX(${side * 12}px)` }, { opacity: 1, transform: "none" }], { duration: MS, easing: GLIDE });
  }, [index]);
  return panel;
}

/** onPointerMove of a `spotlight` element: the light follows the mouse. */
export function followLight(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - box.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - box.top}px`);
}
