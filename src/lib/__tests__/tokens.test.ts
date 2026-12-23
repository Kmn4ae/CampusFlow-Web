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
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(color(a)), luminance(color(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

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
