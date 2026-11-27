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
