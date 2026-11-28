import { describe, expect, it } from "vitest";
import { DEFAULT_AVATAR, validateLook } from "../avatar/looks";
import { NPC_COUNT, NPC_COUNT_MAX, NPC_FOCUS_TEXTS, NPC_LOOKS, generateNpcProfiles, npcFocusText, npcName } from "./npcs";
import { TASK_TEXT_MAX } from "./save";
import { graphemeCount } from "./text";

describe("NPC profiles (for batch C)", () => {
  it("6 by default, reproducible from the seed, different with another seed", () => {
    const a = generateNpcProfiles(5);
    expect(a.length).toBe(NPC_COUNT);
    expect(generateNpcProfiles(5)).toEqual(a);
    expect(generateNpcProfiles(6).map((p) => npcName(p, "en"))).not.toEqual(a.map((p) => npcName(p, "en")));
    expect(a.map((p) => p.id)).toEqual(Array.from({ length: 6 }, (_, i) => `npc-${i}`));
    expect(generateNpcProfiles(5, 99).length).toBe(NPC_COUNT_MAX);
    expect(generateNpcProfiles(5, 10).length).toBe(10);
  });

  it("names and focus texts never repeat within a cast; names exist in both languages", () => {
    for (const seed of [1, 2, 3, 20261126]) {
      const cast = generateNpcProfiles(seed, NPC_COUNT_MAX);
      expect(new Set(cast.map((p) => p.name[0])).size).toBe(cast.length);
      expect(new Set(cast.map((p) => p.name[1])).size).toBe(cast.length);
      expect(new Set(cast.map((p) => p.focus)).size).toBe(cast.length);
      for (const p of cast) {
        expect(npcName(p, "zh")).not.toContain(" ");
        expect(npcName(p, "en")).toContain(" ");
        expect(npcFocusText(p, "zh")).toBe(NPC_FOCUS_TEXTS.zh[p.focus]);
        expect(npcFocusText(p, "en")).toBe(NPC_FOCUS_TEXTS.en[p.focus]);
      }
    }
  });

  it("the 14 hand-picked looks are legal, none is the player's default, any two differ in at least two visible ways, no top colour more than twice", () => {
    expect(NPC_LOOKS.length).toBe(NPC_COUNT_MAX);
    const fields = (l: (typeof NPC_LOOKS)[number]) => [l.hair, l.hairColor, l.top, l.bottom, l.acc.join("+")];
    for (const l of NPC_LOOKS) {
      expect(validateLook(l)).toEqual(l);
      expect(l).not.toEqual(DEFAULT_AVATAR);
    }
    for (let i = 0; i < NPC_LOOKS.length; i++)
      for (let j = i + 1; j < NPC_LOOKS.length; j++) {
        const a = fields(NPC_LOOKS[i]!);
        const b = fields(NPC_LOOKS[j]!);
        expect(a.filter((v, k) => v !== b[k]).length, `looks ${i} and ${j}`).toBeGreaterThanOrEqual(2);
      }
    const tops = new Map<number, number>();
    for (const l of NPC_LOOKS) tops.set(l.top, (tops.get(l.top) ?? 0) + 1);
    expect(Math.max(...tops.values())).toBeLessThanOrEqual(2);
    // 生成的资料拿到的是副本：改了不会改到常量
    const p = generateNpcProfiles()[0]!;
    expect(p.look).toEqual(NPC_LOOKS[0]);
    expect(p.look).not.toBe(NPC_LOOKS[0]);
  });

  it("about 20 focus texts per language, paired one to one, each within the 40-character limit", () => {
    expect(NPC_FOCUS_TEXTS.zh.length).toBeGreaterThanOrEqual(20);
    expect(NPC_FOCUS_TEXTS.en.length).toBe(NPC_FOCUS_TEXTS.zh.length);
    for (const lang of ["zh", "en"] as const) {
      expect(new Set(NPC_FOCUS_TEXTS[lang]).size).toBe(NPC_FOCUS_TEXTS[lang].length);
      for (const t of NPC_FOCUS_TEXTS[lang]) {
        expect(t.trim().length).toBeGreaterThan(0);
        expect(graphemeCount(t)).toBeLessThanOrEqual(TASK_TEXT_MAX);
      }
    }
  });
});

describe("NPC profiles in five languages (2026-11-28)", () => {
  const LANGS5 = ["zh", "zh-Hant", "ja", "ko", "en"] as const;
  it("22 focus texts in every language, distinct, within the task limit; names spelled per language", () => {
    for (const lang of LANGS5) {
      expect(NPC_FOCUS_TEXTS[lang].length, lang).toBe(NPC_FOCUS_TEXTS.zh.length);
      expect(new Set(NPC_FOCUS_TEXTS[lang]).size, lang).toBe(NPC_FOCUS_TEXTS[lang].length);
      for (const t of NPC_FOCUS_TEXTS[lang]) {
        expect(t.trim()).toBe(t);
        expect(graphemeCount(t)).toBeLessThanOrEqual(TASK_TEXT_MAX);
      }
    }
    for (const p of generateNpcProfiles(20261126, NPC_COUNT_MAX)) {
      expect(npcName(p, "zh-Hant")).not.toContain(" ");
      expect(npcName(p, "ja")).not.toContain(" ");
      expect(npcName(p, "ko").split(" ").length).toBe(2);
      for (const lang of LANGS5) expect(npcFocusText(p, lang)).toBe(NPC_FOCUS_TEXTS[lang][p.focus]);
    }
  });

  it("the CJK lists are about local students (Taiwan, Japan, Korea)", () => {
    const has = (lang: "zh-Hant" | "ja" | "ko", words: string[]) => words.every((w) => NPC_FOCUS_TEXTS[lang].some((t) => t.includes(w)));
    expect(has("zh-Hant", ["學測", "多益", "期末報告"])).toBe(true);
    expect(has("ja", ["TOEIC", "漢字検定", "レポート"])).toBe(true);
    expect(has("ko", ["토익", "수능", "과제"])).toBe(true);
  });
});
