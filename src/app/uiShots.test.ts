import { describe, expect, test } from "vitest";
import { localCalendar } from "../game/calendar";
import { focusStats, heatmap } from "../game/checkin";
import { validateSave } from "../game/save";
import { completedByDay, inProgressTasks } from "../game/tasks";
import { UI_SHOT_NAMES, UI_SHOT_NOW, demoSave, isUiShotName, uiShotSpec } from "./uiShots";

describe("UI shots (M4 batch D additions)", () => {
  test("the profile and wall shots are in the list and open their panel", () => {
    for (const n of ["ui-profile", "ui-profile-settings", "ui-wall"]) expect(isUiShotName(n)).toBe(true);
    expect(uiShotSpec("ui-profile", "zh", 1).state).toMatchObject({ overlay: "profile", profileTab: "records" });
    expect(uiShotSpec("ui-profile-settings", "en", 2).state).toMatchObject({ overlay: "profile", profileTab: "settings" });
    expect(uiShotSpec("ui-wall", "zh", 3).state).toMatchObject({ overlay: "wall" });
    // 其余的机位不开大面板
    for (const n of UI_SHOT_NAMES.filter((x) => !x.startsWith("ui-profile") && x !== "ui-wall")) expect(uiShotSpec(n, "zh", 4).state.overlay ?? null).toBeNull();
  });

  test("the demo save is a valid save with a few days of records, done and in-progress tasks and own notes", () => {
    const cal = localCalendar();
    for (const lang of ["zh", "zh-Hant", "ja", "ko", "en"] as const) {
      const s = demoSave(lang);
      expect(validateSave(JSON.parse(JSON.stringify(s)), { random: () => 0 }).problems).toEqual([]);
      expect(demoSave(lang)).toEqual(s); // 确定的
      const stats = focusStats(s, UI_SHOT_NOW, cal);
      expect(stats.streak).toBeGreaterThanOrEqual(6);
      expect(stats.todaySeconds).toBeGreaterThan(0);
      expect(new Set(heatmap(s, UI_SHOT_NOW, cal).map((d) => d.level)).size).toBe(5);
      expect(completedByDay(s, cal).length).toBeGreaterThanOrEqual(2);
      expect(inProgressTasks(s)).toHaveLength(2);
      expect(s.wallNotes).toHaveLength(2);
    }
  });
});

describe("UI shots carry their own player (critic round 1: state leaked from the previous shot)", () => {
  test("every shot, in both languages, sets the demo save, the player's name and (where shown) a bubble with that same name", () => {
    for (const lang of ["zh", "zh-Hant", "ja", "ko", "en"] as const) {
      const save = demoSave(lang);
      for (const n of UI_SHOT_NAMES) {
        const spec = uiShotSpec(n, lang, 7);
        expect(spec.state.save, `${n} ${lang}`).toEqual(save);
        expect(spec.state.playerName, `${n} ${lang}`).toBe(save.profile.name);
        if (spec.bubble) expect(spec.bubble.title, `${n} ${lang}`).toBe(save.profile.name);
      }
    }
    expect(demoSave("zh").profile.name).toBe("困困松果");
    expect(demoSave("en").profile.name).toBe("Sleepy Pine");
    // 两种语言是同一个人：同一身外观
    expect(demoSave("en").profile.avatar).toEqual(demoSave("zh").profile.avatar);
  });
});

describe("UI shots in five languages (2026-11-28)", () => {
  test("the demo player's name is the same generated name [0, 0] in each spelling; tasks and notes are in that language", () => {
    expect(["zh", "zh-Hant", "ja", "ko", "en"].map((l) => demoSave(l as "zh").profile.name)).toEqual(["困困松果", "睏睏松果", "ねむねむまつぼっくり", "졸린 솔방울", "Sleepy Pine"]);
    for (const lang of ["zh-Hant", "ja", "ko"] as const) {
      const s = demoSave(lang);
      expect(s.profile.lang).toBe(lang);
      expect(s.profile.avatar).toEqual(demoSave("zh").profile.avatar);
      expect(s.tasks.map((t) => t.text)).not.toEqual(demoSave("zh").tasks.map((t) => t.text));
    }
    expect(uiShotSpec("ui-return-seat", "ja", 1).bubble).toEqual({ title: "ねむねむまつぼっくり", text: "☕ 休憩中" });
    expect(uiShotSpec("ui-return-seat", "zh", 1).bubble).toEqual({ title: "困困松果", text: "☕ 休息中" });
    expect(uiShotSpec("ui-return-seat", "en", 1).bubble).toEqual({ title: "Sleepy Pine", text: "☕ On a break" });
  });
});
