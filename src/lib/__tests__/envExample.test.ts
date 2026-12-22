import { describe, expect, it } from "vitest";
// @ts-expect-error no @types/node here; Vite refuses to import .env* files, so read it with Node
import { readFileSync } from "node:fs";

const example: string = readFileSync(".env.example", "utf8");

describe(".env.example", () => {
  it("shows a placeholder, never a real Supabase project ref", () => {
    expect(example).toMatch(/^VITE_SUPABASE_URL=https:\/\/<your-project-ref>\.supabase\.co\r?$/m);
    expect(example).not.toMatch(/[a-z0-9]{20}\.supabase\.co/i);
  });
});
