import { expect, test } from "vitest";
import { STRINGS, detectLang, t } from "./strings";

test("both languages define exactly the same keys, none empty", () => {
  expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.zh).sort());
  for (const lang of ["zh", "en"] as const) for (const v of Object.values(STRINGS[lang])) expect(v.length).toBeGreaterThan(0);
});

test("detectLang picks Chinese for zh locales and English otherwise", () => {
  expect(detectLang("zh-CN")).toBe("zh");
  expect(detectLang("ZH-tw")).toBe("zh");
  expect(detectLang("en-US")).toBe("en");
  expect(detectLang("ja")).toBe("en");
  expect(detectLang(undefined)).toBe("en");
});

test("t looks up a string", () => {
  expect(t("en", "stand")).toBe("Stand up");
  expect(t("zh", "stand")).toBe("起身");
});
