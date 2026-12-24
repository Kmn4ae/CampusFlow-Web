import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { clearDbCache } from "../lib/db/cache";

afterEach(() => {
  cleanup();
  localStorage.clear(); // a remembered choice must never leak into the next test
  clearDbCache(); // a cached read must never leak into the next test
});

// jsdom has no object URLs and no layout; tests can spy on these.
if (!URL.createObjectURL) URL.createObjectURL = () => "blob:mock";
if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
