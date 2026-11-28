import { expect, it } from "vitest";
import { DEFAULT_AVATAR } from "../avatar/looks";
import { setLang, setLook, setName, setSettings } from "./profile";
import { blankSave, deepFreeze } from "./testkit";

it("setName: 1–16 characters after trimming; empty or too long is refused", () => {
  const s = deepFreeze(blankSave());
  const r = setName(s, "  海边的小松鼠  ");
  expect(r.ok && r.save.profile.name).toBe("海边的小松鼠");
  expect(setName(s, "   ")).toEqual({ ok: false, reason: "empty" });
  expect(setName(s, "字".repeat(17))).toEqual({ ok: false, reason: "tooLong" });
  expect(setName(s, "🐚".repeat(16)).ok).toBe(true);
  const same = setName(s, s.profile.name);
  expect(same.ok && same.save).toBe(s);
});

it("setLook validates the look; setLang ignores unknown languages", () => {
  const s = deepFreeze(blankSave());
  expect(setLook(s, { hair: 4, hairColor: 9, skin: 2, top: 1, bottom: 0, acc: ["beanie", "glasses"] }).profile.avatar).toEqual({ ...DEFAULT_AVATAR, hair: 4, skin: 2, top: 1, acc: ["glasses", "beanie"] });
  expect(setLang(s, "zh").profile.lang).toBe("zh");
  expect(setLang(s, "en")).toBe(s);
  expect(setLang(s, "fr" as "en")).toBe(s);
});

it("setSettings applies legal values, ignores illegal ones and clamps volumes to 0–1", () => {
  const s = deepFreeze(blankSave());
  const n = setSettings(s, { pomodoro: "50/10", focusFps: 60, volumes: { music: 2, rain: -1 } });
  expect(n.settings).toEqual({ pomodoro: "50/10", focusFps: 60, volumes: { music: 1, waves: s.settings.volumes.waves, rain: 0 }, quality: "auto" });
  expect(setSettings(s, { pomodoro: "10/2" as "off", focusFps: 144 as 60, volumes: { waves: Number.NaN }, quality: "ultra" as "low" }).settings).toEqual(s.settings);
});

it("setSettings: the graphics quality is auto by default and takes auto / high / medium / low", () => {
  const s = deepFreeze(blankSave());
  expect(s.settings.quality).toBe("auto");
  for (const q of ["high", "medium", "low", "auto"] as const) expect(setSettings(s, { quality: q }).settings.quality).toBe(q);
  expect(setSettings(setSettings(s, { quality: "low" }), { pomodoro: "25/5" }).settings.quality).toBe("low");
});

it("setLang takes all five languages (2026-11-28)", () => {
  const s = deepFreeze(blankSave());
  for (const lang of ["zh", "zh-Hant", "ja", "ko"] as const) expect(setLang(s, lang).profile.lang).toBe(lang);
  expect(setLang(s, "en")).toBe(s);
  for (const bad of ["zh-TW", "ja-JP", "kr", ""]) expect(setLang(s, bad as "en")).toBe(s);
});

it("setSettings: the overall frame-rate cap (2026-11-28) is absent until picked, then 30 or 60", () => {
  const s = deepFreeze(blankSave());
  expect("fps" in s.settings).toBe(false);
  expect("fps" in setSettings(s, { pomodoro: "25/5" }).settings).toBe(false);
  const n = setSettings(s, { fps: 60 });
  expect(n.settings.fps).toBe(60);
  expect(setSettings(n, { fps: 30 }).settings.fps).toBe(30);
  expect(setSettings(n, { fps: 144 as 60 }).settings.fps).toBe(60);
  expect(setSettings(n, { quality: "low" }).settings.fps).toBe(60);
});
