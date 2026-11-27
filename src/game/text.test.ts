import { expect, it } from "vitest";
import { graphemeCount, normalizeLine, normalizeMultiline, truncateGraphemes } from "./text";

it("counts what the user sees: Chinese characters, letters and every emoji (skin tones, ZWJ families, flags) count as 1", () => {
  expect(graphemeCount("线性代数")).toBe(4);
  expect(graphemeCount("abc")).toBe(3);
  expect(graphemeCount("👍🏽")).toBe(1);
  expect(graphemeCount("👨‍👩‍👧")).toBe(1);
  expect(graphemeCount("🇨🇳")).toBe(1);
  expect(graphemeCount("背单词🎯")).toBe(4);
});

it("truncates without cutting an emoji in half", () => {
  expect(truncateGraphemes("ab👨‍👩‍👧cd", 3)).toBe("ab👨‍👩‍👧");
  expect(truncateGraphemes("short", 10)).toBe("short");
});

it("normalizeLine trims, folds whitespace and newlines into one space and drops control characters", () => {
  expect(normalizeLine("  线性  代数\n第 3 章\u0007 ")).toBe("线性 代数 第 3 章");
  expect(normalizeLine(" \t\n ")).toBe("");
});

it("normalizeMultiline keeps line breaks (at most one blank line) but trims and drops control characters", () => {
  expect(normalizeMultiline("  hi\r\n\r\n\r\n\nthere\u0000  ")).toBe("hi\n\nthere");
});
