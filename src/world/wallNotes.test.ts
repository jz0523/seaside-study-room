import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { NOTE_PALETTE } from "../env/palette";
import { PRESET_NOTES } from "../game/wall";
import { NOTE, NOTE_MAX, buildNotesGeometry, corkBoard, noteHalfExtent, noteSlots } from "./wallNotes";

const board = corkBoard(LAYOUT);
const ids = (n: number) => Array.from({ length: n }, (_, i) => (i < PRESET_NOTES.length ? PRESET_NOTES[i]!.id : `n-${i}`));

describe("wall notes on the cork board", () => {
  test("the board is the cork face on the east lounge wall, 2.4 x 1.2 m", () => {
    expect(board.z1 - board.z0).toBeCloseTo(2.4, 6);
    expect(board.y1 - board.y0).toBeCloseTo(1.2, 6);
    const spot = LAYOUT.spots.find((s) => s.id === "wall")!;
    expect(board.x).toBeGreaterThan(spot.stand.x);
  });

  test("at most NOTE_MAX notes, filled in order", () => {
    expect(noteSlots(ids(30), board)).toHaveLength(NOTE_MAX);
    expect(noteSlots(ids(5), board)).toHaveLength(5);
    expect(NOTE_MAX).toBeLessThanOrEqual(NOTE.cols * NOTE.rows);
  });

  test("every note (rotated) lies inside the board, tilted by at most 6 degrees, and no two overlap", () => {
    const s = noteSlots(ids(NOTE_MAX), board);
    for (const n of s) {
      const e = noteHalfExtent(n.angle);
      expect(Math.abs(n.angle)).toBeLessThanOrEqual(NOTE.tilt + 1e-12);
      expect(n.z - e).toBeGreaterThan(board.z0);
      expect(n.z + e).toBeLessThan(board.z1);
      expect(n.y - e).toBeGreaterThan(board.y0);
      expect(n.y + e).toBeLessThan(board.y1);
    }
    for (let i = 0; i < s.length; i++)
      for (let j = i + 1; j < s.length; j++) {
        const a = s[i]!;
        const b = s[j]!;
        const ea = noteHalfExtent(a.angle);
        const eb = noteHalfExtent(b.angle);
        const apart = Math.abs(a.z - b.z) >= ea + eb || Math.abs(a.y - b.y) >= ea + eb;
        expect(apart, `notes ${i} and ${j} overlap`).toBe(true);
      }
  });

  test("the layout is staggered (not a plain grid) and the same id always gets the same angle", () => {
    const s = noteSlots(ids(NOTE_MAX), board);
    expect(new Set(s.map((n) => n.y.toFixed(3))).size).toBeGreaterThan(NOTE.rows);
    expect(new Set(s.map((n) => n.angle.toFixed(4))).size).toBe(s.length);
    expect(noteSlots(["preset-3"], board)[0]!.angle).toBe(noteSlots(["preset-3"], board)[0]!.angle);
  });

  test("one geometry: the paper sits >= 2 mm off the cork, faces the room, and no vertex leaves the board", () => {
    const notes = ids(NOTE_MAX).map((id, i) => ({ id, color: i % NOTE_PALETTE.notes.length }));
    const g = buildNotesGeometry(notes, board);
    const p = g.getAttribute("position");
    expect(g.getAttribute("color").count).toBe(p.count);
    expect(p.count % 3).toBe(0);
    for (let i = 0; i < p.count; i++) {
      expect(board.x - p.getX(i)).toBeGreaterThanOrEqual(0.002 - 1e-9);
      expect(p.getZ(i)).toBeGreaterThan(board.z0);
      expect(p.getZ(i)).toBeLessThan(board.z1);
      expect(p.getY(i)).toBeGreaterThan(board.y0);
      expect(p.getY(i)).toBeLessThan(board.y1);
    }
    // 每个三角形的法线朝 −x（房间在东墙的西侧）
    for (let i = 0; i < p.count; i += 3) {
      const ay = p.getY(i + 1) - p.getY(i);
      const az = p.getZ(i + 1) - p.getZ(i);
      const by = p.getY(i + 2) - p.getY(i);
      const bz = p.getZ(i + 2) - p.getZ(i);
      expect(ay * bz - az * by).toBeLessThan(0); // (a × b).x
    }
    // 每张：片 2 + 字迹 3–4 道 × 2 + 图钉 8 = 16–18 个三角形
    const tris = p.count / 3;
    expect(tris).toBeGreaterThanOrEqual(16 * NOTE_MAX);
    expect(tris).toBeLessThanOrEqual(18 * NOTE_MAX);
  });

  test("an empty wall is an empty geometry", () => {
    expect(buildNotesGeometry([], board).getAttribute("position").count).toBe(0);
  });
});
