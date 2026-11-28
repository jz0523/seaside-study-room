import { expect, it } from "vitest";
import { NAME_ADJECTIVES, NAME_NOUNS, displayName, nameOf, parseGeneratedName, randomName, randomNameParts } from "./names";
import { createRng } from "./rng";
import { NAME_MAX } from "./save";
import { graphemeCount } from "./text";

it("both languages have at least 20 adjectives and 20 nouns, the same number in each, no duplicates, no blanks", () => {
  for (const list of [NAME_ADJECTIVES, NAME_NOUNS]) {
    expect(list.zh.length).toBeGreaterThanOrEqual(20);
    expect(list.en.length).toBe(list.zh.length);
    for (const lang of ["zh", "en"] as const) {
      expect(new Set(list[lang]).size).toBe(list[lang].length);
      for (const w of list[lang]) expect(w.trim()).toBe(w), expect(w.length).toBeGreaterThan(0);
    }
  }
});

it("every combination fits the 16-character name limit; Chinese names have no space, English ones have exactly one", () => {
  for (let a = 0; a < NAME_ADJECTIVES.zh.length; a++)
    for (let n = 0; n < NAME_NOUNS.zh.length; n++) {
      const zh = nameOf([a, n], "zh");
      const en = nameOf([a, n], "en");
      expect(graphemeCount(zh)).toBeLessThanOrEqual(NAME_MAX);
      expect(graphemeCount(en)).toBeLessThanOrEqual(NAME_MAX);
      expect(zh).not.toContain(" ");
      expect(en.split(" ").length).toBe(2);
    }
  expect(nameOf([0, 0], "zh")).toBe("困困松果");
  expect(nameOf([0, 0], "en")).toBe("Sleepy Pine");
});

it("random names are adjective + noun and reproducible with the same seed", () => {
  const a = Array.from({ length: 20 }, ((r) => () => randomName("zh", r))(createRng(7)));
  const b = Array.from({ length: 20 }, ((r) => () => randomName("zh", r))(createRng(7)));
  expect(a).toEqual(b);
  expect(new Set(a).size).toBeGreaterThan(10);
  const parts = randomNameParts(createRng(3));
  expect(randomName("en", createRng(3))).toBe(nameOf(parts, "en"));
  // random() 返回边界值也不越界
  expect(nameOf(randomNameParts(() => 0.9999999999), "en")).toBe(`${NAME_ADJECTIVES.en.at(-1)} ${NAME_NOUNS.en.at(-1)}`);
  expect(nameOf(randomNameParts(() => 1), "zh")).toBe(NAME_ADJECTIVES.zh.at(-1)! + NAME_NOUNS.zh.at(-1)!);
});

it("a generated name (either spelling) is shown in the current language; a name the player wrote is shown as written", () => {
  for (const parts of [[0, 0], [5, 17], [23, 23]] as const) {
    const zh = nameOf(parts, "zh");
    const en = nameOf(parts, "en");
    for (const stored of [zh, en, ` ${en} `]) {
      expect(parseGeneratedName(stored)).toEqual(parts);
      expect(displayName(stored, "zh")).toBe(zh);
      expect(displayName(stored, "en")).toBe(en);
    }
  }
  expect(displayName("困困松果", "en")).toBe("Sleepy Pine");
  expect(displayName("Sleepy Pine", "zh")).toBe("困困松果");
  for (const own of ["海边的猫", "Sleepy", "sleepy pine", "Sleepy  Pine x", "困困"]) {
    expect(parseGeneratedName(own)).toBeNull();
    expect(displayName(own, "zh")).toBe(own);
    expect(displayName(own, "en")).toBe(own);
  }
});

// ── 2026-11-28：繁体、日文、韩文 ──
const LANGS5 = ["zh", "zh-Hant", "ja", "ko", "en"] as const;

it("five word lists of 24 adjectives and 24 nouns each, paired by index, no duplicates or blanks", () => {
  for (const list of [NAME_ADJECTIVES, NAME_NOUNS])
    for (const lang of LANGS5) {
      expect(list[lang].length, lang).toBe(24);
      expect(new Set(list[lang]).size, lang).toBe(24);
      for (const w of list[lang]) expect(w.trim() === w && w.length > 0 && !w.includes(" "), `${lang} ${JSON.stringify(w)}`).toBe(true);
    }
  expect(nameOf([0, 0], "zh-Hant")).toBe("睏睏松果");
  expect(nameOf([0, 0], "ja")).toBe("ねむねむまつぼっくり");
  expect(nameOf([0, 0], "ko")).toBe("졸린 솔방울");
});

it("every combination in every language fits NAME_MAX; zh / zh-Hant / ja are written together, ko / en with one space; all 576 differ within a language", () => {
  for (const lang of LANGS5) {
    const seen = new Set<string>();
    for (let a = 0; a < 24; a++)
      for (let n = 0; n < 24; n++) {
        const s = nameOf([a, n], lang);
        expect(graphemeCount(s), s).toBeLessThanOrEqual(NAME_MAX);
        if (lang === "ko" || lang === "en") expect(s.split(" ").length, s).toBe(2);
        else expect(s, s).not.toContain(" ");
        seen.add(s);
      }
    expect(seen.size, lang).toBe(576);
  }
});

it("a generated name in any of the five spellings is shown in the current language", () => {
  for (const parts of [[0, 0], [5, 17], [23, 23], [14, 21], [20, 11]] as const) {
    const all = LANGS5.map((l) => nameOf(parts, l));
    for (const stored of all) {
      expect(parseGeneratedName(stored), stored).toEqual(parts);
      for (const lang of LANGS5) expect(displayName(stored, lang)).toBe(nameOf(parts, lang));
    }
  }
  expect(displayName("ねむねむまつぼっくり", "zh")).toBe("困困松果");
  expect(displayName("졸린 솔방울", "zh-Hant")).toBe("睏睏松果");
  expect(displayName("睏睏松果", "ko")).toBe("졸린 솔방울");
  for (const own of ["ねむねむ", "졸린솔방울", "졸린  솔방울", "まつぼっくりねむねむ"]) expect(parseGeneratedName(own)).toBeNull();
});

it("a string spelled the same in two languages (Traditional / Simplified look-alikes) maps to one fixed pair: the same pair in both", () => {
  const owners = new Map<string, Array<{ lang: string; parts: readonly [number, number] }>>();
  for (const lang of LANGS5)
    for (let a = 0; a < 24; a++)
      for (let n = 0; n < 24; n++) {
        const s = nameOf([a, n], lang);
        owners.set(s, [...(owners.get(s) ?? []), { lang, parts: [a, n] }]);
      }
  const shared = [...owners.entries()].filter(([, o]) => o.length > 1);
  // 繁简同形的词不少（"暖暖"、"松果"……），所以确实有撞车的名字
  expect(shared.length).toBeGreaterThan(50);
  for (const [s, o] of shared) {
    // 只在简体和繁体之间撞车，且两边是同一对下标：取哪一个结果都一样
    expect(o.map((x) => x.lang).sort(), s).toEqual(["zh", "zh-Hant"]);
    expect(o[0]!.parts, s).toEqual(o[1]!.parts);
    expect(parseGeneratedName(s), s).toEqual(o[0]!.parts);
  }
  // 例子："暖暖松果"（简繁同形）= [2, 0]；日文里是"ぽかぽかまつぼっくり"
  expect(parseGeneratedName("暖暖松果")).toEqual([2, 0]);
  expect(displayName("暖暖松果", "ja")).toBe("ぽかぽかまつぼっくり");
  expect(displayName("暖暖松果", "zh-Hant")).toBe("暖暖松果");
});
