import { expect, it } from "vitest";

// src/game/ 是纯逻辑（规格 7.2）：不依赖 three.js、不碰 DOM 和浏览器存储、时间和随机数都由调用方注入。
const sources = import.meta.glob<string>("./**/*.ts", { query: "?raw", import: "default", eager: true });
const ALLOWED_OUTSIDE = new Set(["../avatar/looks", "../i18n/strings"]);

/** 去掉字符串字面量（便利贴文案里会有 "window" 这样的词）和注释，只留代码。 */
const codeOnly = (code: string) =>
  code
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

it("src/game/ imports only its own files, avatar/looks and i18n/strings — no three.js", () => {
  const files = Object.entries(sources).filter(([path]) => !path.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(8);
  const seen = new Set<string>();
  for (const [path, code] of files) {
    for (const m of code.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1] ?? m[2]!;
      seen.add(spec);
      expect(spec.startsWith("./") || ALLOWED_OUTSIDE.has(spec), `${path} imports ${spec}`).toBe(true);
    }
  }
  // 扫描确实看到了 import（不是空跑）
  expect(seen.has("../avatar/looks") && seen.has("./save")).toBe(true);
});

it("src/game/ never touches window, document, browser storage or navigator, and never reads the clock or Math.random itself", () => {
  for (const [path, raw] of Object.entries(sources)) {
    if (path.endsWith(".test.ts") || path === "./testkit.ts") continue;
    const code = codeOnly(raw);
    for (const word of ["window", "document", "localStorage", "sessionStorage", "navigator"]) expect(new RegExp(`\\b${word}\\b`).test(code), `${path} uses ${word}`).toBe(false);
    expect(/Date\.now\s*\(|new Date\(\s*\)|performance\.now|Math\.random/.test(code), `${path} reads the clock or Math.random`).toBe(false);
  }
});
