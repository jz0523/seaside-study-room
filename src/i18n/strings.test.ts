import { expect, test } from "vitest";
import { HTML_LANG, LANGS, LANG_NAMES, STRINGS, detectLang, intlLocale, isLang, t } from "./strings";

test("all five languages define exactly the same keys, none empty", () => {
  expect(LANGS).toEqual(["zh", "zh-Hant", "ja", "ko", "en"]);
  const keys = Object.keys(STRINGS.zh).sort();
  for (const lang of LANGS) {
    expect(Object.keys(STRINGS[lang]).sort(), lang).toEqual(keys);
    for (const [k, v] of Object.entries(STRINGS[lang])) expect(v.trim().length, `${lang}.${k}`).toBeGreaterThan(0);
  }
});

test("a string with placeholders has the same placeholders in every language", () => {
  const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const k of Object.keys(STRINGS.zh) as Array<keyof typeof STRINGS.zh>) {
    const want = holes(STRINGS.zh[k]);
    for (const lang of LANGS) expect(holes(STRINGS[lang][k]), `${lang}.${k}`).toEqual(want);
  }
  // 至少真的查到了几条带占位符的
  expect(Object.values(STRINGS.zh).filter((v) => /\{\w+\}/.test(v)).length).toBeGreaterThanOrEqual(8);
});

test("the three CJK translations are their own text, not a copy of another language", () => {
  for (const lang of ["zh-Hant", "ja", "ko"] as const) {
    const same = Object.keys(STRINGS.zh).filter((k) => STRINGS[lang][k as keyof typeof STRINGS.zh] === STRINGS.en[k as keyof typeof STRINGS.zh]);
    expect(same, lang).toEqual([]);
  }
  // 繁体用台湾用语：几个关键词不是简体字形
  expect(t("zh-Hant", "tabSettings")).toBe("設定");
  expect(t("zh-Hant", "setPomodoro")).toBe("番茄鐘");
  expect(t("zh-Hant", "nameSaved")).toBe("已儲存");
  expect(t("zh-Hant", "webglReload")).toBe("重新整理");
});

// 2026-11-28 五种语言：原来的断言 detectLang("ZH-tw") → "zh"、detectLang("ja") → "en" 改成了繁体、日文
test("detectLang: Traditional for zh-TW / HK / MO / Hant, Simplified for other zh, Japanese, Korean, English otherwise", () => {
  expect(detectLang("zh-CN")).toBe("zh");
  expect(detectLang("zh")).toBe("zh");
  expect(detectLang("zh-SG")).toBe("zh");
  expect(detectLang("zh-Hans")).toBe("zh");
  expect(detectLang("zh-Hans-HK")).toBe("zh");
  expect(detectLang("ZH-tw")).toBe("zh-Hant");
  expect(detectLang("zh-HK")).toBe("zh-Hant");
  expect(detectLang("zh-MO")).toBe("zh-Hant");
  expect(detectLang("zh_TW")).toBe("zh-Hant");
  expect(detectLang("zh-Hant")).toBe("zh-Hant");
  expect(detectLang("zh-Hant-CN")).toBe("zh-Hant");
  expect(detectLang("ja")).toBe("ja");
  expect(detectLang("ja-JP")).toBe("ja");
  expect(detectLang("ko")).toBe("ko");
  expect(detectLang("ko-KR")).toBe("ko");
  expect(detectLang("en-US")).toBe("en");
  expect(detectLang("fr-FR")).toBe("en");
  expect(detectLang("jv")).toBe("en");
  expect(detectLang("")).toBe("en");
  expect(detectLang(undefined)).toBe("en");
});

test("t looks up a string; html lang, Intl locale and the language's own name for each language", () => {
  expect(t("en", "stand")).toBe("Stand up");
  expect(t("zh", "stand")).toBe("起身");
  expect(HTML_LANG).toEqual({ zh: "zh-CN", "zh-Hant": "zh-TW", ja: "ja", ko: "ko", en: "en" });
  expect(LANG_NAMES).toEqual({ zh: "简体中文", "zh-Hant": "繁體中文", ja: "日本語", ko: "한국어", en: "English" });
  expect(LANGS.map((l) => intlLocale(l, "en-GB"))).toEqual(["zh-CN", "zh-TW", "ja-JP", "ko-KR", "en-GB"]);
  for (const l of LANGS) expect(isLang(l)).toBe(true);
  for (const x of ["fr", "zh-TW", "ZH", "", null, 3]) expect(isLang(x)).toBe(false);
});
