import { describe, expect, it } from "vitest";
// @ts-expect-error no @types/node here (see envExample.test.ts)
import { readFileSync } from "node:fs";

interface Rule {
  source: string;
  headers: { key: string; value: string }[];
}
const rules: Rule[] = JSON.parse(readFileSync("vercel.json", "utf8")).headers;

/** What a path is answered with. Vercel applies every rule that matches, in order, and a later one replaces the same key. */
const sent = (path: string) =>
  Object.fromEntries(rules.filter((r) => new RegExp(`^${r.source}$`).test(path)).flatMap((r) => r.headers.map((h) => [h.key, h.value])));

const everywhere = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

describe("vercel.json 헤더", () => {
  it.each(["/", "/ledger/list", "/assets/index-abc123.js", "/public", "/invite"])("%s: 보안 헤더 4개", (path) => {
    expect(sent(path)).toEqual(everywhere);
  });

  it.each([`/invite/${"ab".repeat(32)}`, `/public/settlement/${"0".repeat(32)}`])(
    "%s: 주소에 비밀값이 있으므로 참조 주소를 아예 보내지 않고 색인도 막는다",
    (path) => {
      expect(sent(path)).toEqual({ ...everywhere, "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
    },
  );
});
