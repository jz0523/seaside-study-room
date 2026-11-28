import { describe, expect, it } from "vitest";
import { NPC_COUNT } from "./npcs";
import { LIMITS, WALL_COLORS, WALL_TEXT_MAX } from "./save";
import { blankSave, deepFreeze } from "./testkit";
import { graphemeCount } from "./text";
import { PRESET_NOTES, addWallNote, deleteWallNote, wallItems } from "./wall";

const NOW = Date.UTC(2026, 10, 26, 4);

describe("share wall (spec 6.4)", () => {
  it("about 15 preset notes, Chinese and English for each, within 100 characters, legal colours, distinct ids, authored by one of the NPCs", () => {
    expect(PRESET_NOTES.length).toBeGreaterThanOrEqual(13);
    expect(PRESET_NOTES.length).toBeLessThanOrEqual(17);
    expect(new Set(PRESET_NOTES.map((n) => n.id)).size).toBe(PRESET_NOTES.length);
    for (const n of PRESET_NOTES) {
      // 2026-11-28：五种语言都查（原来只查中英）
      for (const lang of ["zh", "zh-Hant", "ja", "ko", "en"] as const) {
        expect(n.text[lang].trim().length).toBeGreaterThan(0);
        expect(graphemeCount(n.text[lang])).toBeLessThanOrEqual(WALL_TEXT_MAX);
      }
      expect(Number.isInteger(n.color) && n.color >= 0 && n.color < WALL_COLORS).toBe(true);
      expect(n.npc >= 0 && n.npc < NPC_COUNT).toBe(true);
    }
    expect(new Set(PRESET_NOTES.map((n) => n.color)).size).toBe(WALL_COLORS);
  });

  it("posting: 1–100 characters (emoji count 1), a colour index 0–4; the note is stored and shows first", () => {
    const s = deepFreeze(blankSave());
    const r = addWallNote(s, "  第一次来！\n加油  ", 2, NOW);
    if (!r.ok) throw new Error(r.reason);
    expect(r.note).toEqual({ id: expect.any(String), text: "第一次来！\n加油", color: 2, createdMs: NOW });
    expect(r.save.wallNotes).toEqual([r.note]);
    const items = wallItems(r.save, "en");
    expect(items[0]).toEqual({ id: r.note.id, text: "第一次来！\n加油", color: 2, mine: true, createdMs: NOW, npc: null });
    expect(items.length).toBe(PRESET_NOTES.length + 1);
    expect(items[1]).toMatchObject({ mine: false, text: PRESET_NOTES[0]!.text.en, createdMs: null });
    expect(wallItems(r.save, "zh")[1]!.text).toBe(PRESET_NOTES[0]!.text.zh);
    for (const lang of ["zh-Hant", "ja", "ko"] as const) expect(wallItems(r.save, lang)[1]!.text).toBe(PRESET_NOTES[0]!.text[lang]);
    expect(addWallNote(s, "🌊".repeat(WALL_TEXT_MAX), 0, NOW).ok).toBe(true);
  });

  it("refuses empty, too long, a bad colour, and more than the stored limit", () => {
    const s = blankSave();
    expect(addWallNote(s, " \n ", 0, NOW)).toEqual({ ok: false, reason: "empty" });
    expect(addWallNote(s, "字".repeat(WALL_TEXT_MAX + 1), 0, NOW)).toEqual({ ok: false, reason: "tooLong" });
    for (const c of [-1, 5, 1.5, Number.NaN]) expect(addWallNote(s, "hi", c, NOW)).toEqual({ ok: false, reason: "badColor" });
    let full = s;
    for (let i = 0; i < LIMITS.wallNotes; i++) {
      const r = addWallNote(full, `note ${i}`, i % 5, NOW + i);
      if (!r.ok) throw new Error(r.reason);
      full = r.save;
    }
    expect(addWallNote(full, "one more", 0, NOW + 999)).toEqual({ ok: false, reason: "full" });
  });

  it("the player can delete their own notes; preset notes cannot be deleted; newest own note first", () => {
    let s = blankSave();
    const a = addWallNote(s, "A", 0, NOW);
    if (!a.ok) throw new Error();
    const b = addWallNote(a.save, "B", 1, NOW + 1);
    if (!b.ok) throw new Error();
    s = b.save;
    expect(wallItems(s, "zh").filter((i) => i.mine).map((i) => i.text)).toEqual(["B", "A"]);
    const del = deleteWallNote(deepFreeze(s), a.note.id);
    expect(del.wallNotes.map((n) => n.text)).toEqual(["B"]);
    expect(deleteWallNote(del, PRESET_NOTES[0]!.id)).toBe(del);
  });
});
