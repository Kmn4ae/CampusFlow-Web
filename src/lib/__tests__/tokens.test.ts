import { expect, it } from "vitest";
// @ts-expect-error no @types/node here (see envExample.test.ts)
import { readFileSync } from "node:fs";

const css: string = readFileSync("src/index.css", "utf8");

/** A color token of the @theme block (the print block sets some of them again, further down). */
const color = (name: string) => {
  const hex = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
  if (!hex) throw new Error(`no token ${name}`);
  return hex;
};
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const contrast = (a: string, b: string) => ratio(color(a), color(b));

const everywhere = ["ink", "ink-muted", "warning", "danger"];
const colored = ["brand-strong", "income", "expense", "success"];

it.each([
  ["card", [...everywhere, ...colored, "ink-subtle"]],
  ["surface", [...everywhere, ...colored]],
  ["surface-muted", everywhere],
])("글자색은 %s 위에서 4.5:1을 넘는다", (background, texts) => {
  expect(texts.filter((text) => contrast(text, background) < 4.5)).toEqual([]);
});

it("색 배지의 글자는 자기 연배경 위에서 4.5:1을 넘는다", () => {
  const pairs = [["brand-strong", "brand-soft"], ...["income", "expense", "success", "warning", "danger"].map((t) => [t, `${t}-soft`])];
  expect(pairs.filter(([text, soft]) => contrast(text, soft) < 4.5)).toEqual([]);
});

it("채운 버튼의 흰 글자는 4.5:1, 입력칸 테두리와 아이콘·포커스 링의 색은 3:1을 넘는다", () => {
  expect(["brand-strong", "brand-deep", "danger", "danger-strong"].filter((fill) => contrast("card", fill) < 4.5)).toEqual([]);
  expect(["brand", "line-strong"].filter((shape) => contrast(shape, "card") < 3)).toEqual([]);
});

// ---- the navy shell: the same names, each pointed at another token by the `on-side` utility
const side = /@utility on-side \{([^}]*)\}/.exec(css)?.[1] ?? "";
const onSide = (name: string) => new RegExp(`--color-${name}: var\\(--color-([a-z-]+)\\);`).exec(side)?.[1] ?? name;

it.each([
  ["card", ["ink", "ink-muted", "ink-subtle"]], // the sidebar, the bar of a phone, a field
  ["surface", ["ink", "ink-muted", "ink-subtle"]], // the organization and the year, a menu row or a button under the mouse
  ["surface-muted", ["ink", "ink-muted"]], // an icon of the bar under the mouse, or with its panel open
  ["brand-soft", ["brand-strong"]], // the screen that is open
])("네이비 셸의 글자색은 %s 위에서 4.5:1을 넘는다", (background, texts) => {
  expect(onSide(background)).not.toBe(background); // it does turn navy
  expect(texts.filter((text) => contrast(onSide(text), onSide(background)) < 4.5)).toEqual([]);
});

it("네이비 셸은 색을 따로 정하지 않은 글자도 밝게 하고, 브라우저가 그리는 것(목록·날짜 칸)도 어둡게 한다", () => {
  expect(side).toContain("color: var(--color-ink);");
  expect(side).toContain("color-scheme: dark;");
});

it("네이비 셸의 입력칸 테두리와 포커스 링, 현재 화면을 알리는 막대는 3:1을 넘는다", () => {
  const pairs = [["line-strong", "card"], ["line-strong", "surface"], ["brand", "card"], ["brand", "surface"], ["brand", "brand-soft"]];
  expect(pairs.filter(([shape, background]) => contrast(onSide(shape), onSide(background)) < 3)).toEqual([]);
  expect(contrast(onSide("brand-soft"), onSide("card"))).toBeGreaterThan(1.5); // the open row stands off the menu
});

it("선택 칸의 화살표는 흰 칸과 네이비 칸 모두에서 3:1을 넘는다", () => {
  const arrow = `#${/stroke='%23([0-9a-f]{6})'/.exec(css)?.[1]}`;
  for (const field of ["card", onSide("card")]) expect(ratio(arrow, color(field)), field).toBeGreaterThanOrEqual(3); // a color that cannot be read is NaN: it fails
});
