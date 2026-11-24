import { describe, expect, test } from "vitest";
import { LAYOUT, seatById, type Rect } from "./layout";

const inside = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

describe("layout", () => {
  test("has 24 study seats and 12 rest seats", () => {
    expect(LAYOUT.seats.filter((s) => s.kind === "study")).toHaveLength(24);
    expect(LAYOUT.seats.filter((s) => s.kind === "rest")).toHaveLength(12);
  });

  test("seat ids are unique and resolvable", () => {
    const ids = LAYOUT.seats.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(seatById(id).id).toBe(id);
    expect(() => seatById("nope")).toThrow();
  });

  test("every seat and approach point lies inside a room", () => {
    for (const s of LAYOUT.seats) {
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.pos.x, s.pos.z)), s.id).toBe(true);
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.approach.x, s.approach.z)), s.id).toBe(true);
    }
  });

  test("seats are at least 0.8 m apart", () => {
    const seats = LAYOUT.seats;
    for (let i = 0; i < seats.length; i++)
      for (let j = i + 1; j < seats.length; j++) {
        const d = Math.hypot(seats[i]!.pos.x - seats[j]!.pos.x, seats[i]!.pos.z - seats[j]!.pos.z);
        expect(d, `${seats[i]!.id} vs ${seats[j]!.id}`).toBeGreaterThanOrEqual(0.8);
      }
  });

  test("wall openings are sorted, disjoint and inside their wall", () => {
    for (const w of LAYOUT.walls) {
      let cursor = w.from;
      for (const o of w.openings) {
        expect(o.from, w.id).toBeGreaterThanOrEqual(cursor);
        expect(o.to, w.id).toBeGreaterThan(o.from);
        expect(o.to, w.id).toBeLessThanOrEqual(w.to);
        expect(o.head, w.id).toBeLessThanOrEqual(w.height);
        expect(o.sill, w.id).toBeLessThan(o.head);
        cursor = o.to;
      }
    }
  });

  test("obstacles sit inside a room and do not overlap each other", () => {
    const obs = LAYOUT.obstacles;
    for (const o of obs)
      expect(LAYOUT.rooms.some((r) => inside(r.rect, o.rect.x0, o.rect.z0) && inside(r.rect, o.rect.x1, o.rect.z1)), o.id).toBe(true);
    for (let i = 0; i < obs.length; i++)
      for (let j = i + 1; j < obs.length; j++) expect(overlap(obs[i]!.rect, obs[j]!.rect), `${obs[i]!.id} vs ${obs[j]!.id}`).toBe(false);
  });

  test("spawn is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!;
    expect(inside(lib.rect, LAYOUT.spawn.pos.x, LAYOUT.spawn.pos.z)).toBe(true);
  });
});
