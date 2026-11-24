import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, forward, seatById, type Rect } from "./layout";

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

  test("forward convention: yaw 0 faces +z, yaw PI/2 faces +x", () => {
    expect(forward(0).x).toBeCloseTo(0);
    expect(forward(0).z).toBeCloseTo(1);
    expect(forward(Math.PI / 2).x).toBeCloseTo(1);
    expect(forward(Math.PI / 2).z).toBeCloseTo(0);
  });

  test("chairs and stools face their table", () => {
    const tables = LAYOUT.obstacles.filter((o) => o.kind === "table" || o.kind === "counter");
    for (const s of LAYOUT.seats.filter((s) => ["win", "tblA", "tblB", "read", "stool"].includes(s.group))) {
      const f = forward(s.yaw);
      let hit = false;
      for (let k = 1; k <= 20 && !hit; k++) {
        const d = k * 0.05;
        const x = s.pos.x + f.x * d;
        const z = s.pos.z + f.z * d;
        hit = tables.some((o) => inside(o.rect, x, z));
      }
      expect(hit, s.id).toBe(true);
    }
  });

  const walls = LAYOUT.walls;
  const distToWall = (w: (typeof walls)[number], p: { x: number; z: number }) => {
    const along = w.axis === "x" ? p.x : p.z;
    const across = w.axis === "x" ? p.z : p.x;
    const out = Math.max(w.from - along, along - w.to, 0);
    return Math.hypot(out, Math.abs(across - w.at));
  };
  const distToRect = (r: Rect, p: { x: number; z: number }) =>
    Math.hypot(Math.max(r.x0 - p.x, p.x - r.x1, 0), Math.max(r.z0 - p.z, p.z - r.z1, 0));

  test("seats, approaches, spots and spawn keep clear of walls", () => {
    const pts: [string, { x: number; z: number }][] = [
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`seat ${s.id}`, s.pos]),
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`approach ${s.id}`, s.approach]),
      ...LAYOUT.spots.map((s): [string, { x: number; z: number }] => [`spot ${s.id}`, s.stand]),
      ["spawn", LAYOUT.spawn.pos],
    ];
    for (const w of walls)
      for (const [label, p] of pts)
        expect(distToWall(w, p), `${w.id} vs ${label}`).toBeGreaterThanOrEqual(DIMS.wallThickness / 2 + DIMS.playerRadius);
  });

  test("obstacles do not poke into walls", () => {
    const h = DIMS.wallThickness / 2;
    for (const w of walls) {
      const box: Rect = w.axis === "x" ? rectOf(w.from, w.at - h, w.to, w.at + h) : rectOf(w.at - h, w.from, w.at + h, w.to);
      for (const o of LAYOUT.obstacles) expect(overlap(o.rect, box), `${o.id} vs ${w.id}`).toBe(false);
    }
  });

  test("approaches, spots and spawn keep clear of obstacles", () => {
    const pts: [string, { x: number; z: number }][] = [
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`approach ${s.id}`, s.approach]),
      ...LAYOUT.spots.map((s): [string, { x: number; z: number }] => [`spot ${s.id}`, s.stand]),
      ["spawn", LAYOUT.spawn.pos],
    ];
    for (const o of LAYOUT.obstacles)
      for (const [label, p] of pts)
        expect(distToRect(o.rect, p), `${o.id} vs ${label}`).toBeGreaterThanOrEqual(DIMS.playerRadius + 0.1 - 1e-9);
  });

  test("spots are tea and wall", () => {
    expect(LAYOUT.spots.map((s) => s.id).sort()).toEqual(["tea", "wall"]);
  });
});

function rectOf(x0: number, z0: number, x1: number, z1: number): Rect {
  return { x0, z0, x1, z1 };
}
