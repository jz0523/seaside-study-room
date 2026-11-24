import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, findPath, isFree, moveWithSlide, nearestFree, segmentFree } from "./nav";

const nav = buildNav(LAYOUT);
const spawn = LAYOUT.spawn.pos;

describe("walkability", () => {
  test("spawn, seat approaches and interaction spots are free", () => {
    expect(isFree(nav, spawn.x, spawn.z)).toBe(true);
    for (const s of LAYOUT.seats) expect(isFree(nav, s.approach.x, s.approach.z), s.id).toBe(true);
    for (const s of LAYOUT.spots) expect(isFree(nav, s.stand.x, s.stand.z), s.id).toBe(true);
  });

  test("furniture, walls and the outdoors are blocked", () => {
    expect(isFree(nav, 4.6, 5.0)).toBe(false); // 长桌 A 中心
    expect(isFree(nav, 7.0, 0.2)).toBe(false); // 贴北墙
    expect(isFree(nav, 14.0, 1.0)).toBe(false); // 中墙实心段
    expect(isFree(nav, -1, 5)).toBe(false);
    expect(isFree(nav, 18, 12)).toBe(false);
  });

  test("doorways are open", () => {
    expect(isFree(nav, 14.0, 4.7)).toBe(true); // 自习室 ↔ 休息室
    expect(isFree(nav, 18.5, 6.5)).toBe(true); // 休息室 ↔ 露台
  });

  test("wallsOnly ignores furniture and rails but keeps full-height walls", () => {
    const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
    expect(isFree(wallNav, 4.6, 5.0)).toBe(true);
    expect(isFree(wallNav, 18, 9.9)).toBe(true); // 栏杆内侧
    expect(isFree(wallNav, 14.0, 1.0)).toBe(false);
    expect(isFree(wallNav, 7.0, 10.0)).toBe(false); // 窗也挡相机
  });
});

describe("paths", () => {
  test("every seat approach and spot is reachable from spawn", () => {
    for (const s of LAYOUT.seats) expect(findPath(nav, spawn, s.approach), s.id).not.toBeNull();
    for (const s of LAYOUT.spots) expect(findPath(nav, spawn, s.stand), s.id).not.toBeNull();
  });

  test("a path ends exactly at the goal and every leg is collision free", () => {
    const goal = LAYOUT.seats.find((s) => s.id === "lounger-3")!.approach;
    const path = findPath(nav, spawn, goal)!;
    expect(path[path.length - 1]).toEqual(goal);
    let prev = spawn;
    for (const p of path) {
      expect(segmentFree(nav, prev, p)).toBe(true);
      prev = p;
    }
  });

  test("library to lounge goes through the doorway", () => {
    const path = findPath(nav, spawn, { x: 18, z: 3 })!;
    let prev = spawn;
    let crossZ: number | null = null;
    for (const p of path) {
      if (prev.x < 14 && p.x >= 14) crossZ = prev.z + ((14 - prev.x) / (p.x - prev.x)) * (p.z - prev.z);
      prev = p;
    }
    expect(crossZ).not.toBeNull();
    expect(crossZ!).toBeGreaterThan(3.5);
    expect(crossZ!).toBeLessThan(5.9);
  });

  test("a straight clear walk is a single leg", () => {
    expect(findPath(nav, spawn, { x: 1.2, z: 7.0 })).toEqual([{ x: 1.2, z: 7.0 }]);
  });

  test("a goal far outside the building has no path", () => {
    expect(findPath(nav, spawn, { x: -5, z: -5 })).toBeNull();
  });

  test("a goal inside furniture snaps to the nearest free point", () => {
    const path = findPath(nav, spawn, { x: 4.6, z: 5.0 });
    expect(path).not.toBeNull();
    const end = path![path!.length - 1]!;
    expect(isFree(nav, end.x, end.z)).toBe(true);
  });
});

describe("moveWithSlide", () => {
  test("moves freely in open floor", () => {
    const start = { x: 1.2, z: 5.0 };
    const next = moveWithSlide(nav, start, 0.1, 0.05);
    expect(next.x).toBeCloseTo(1.3);
    expect(next.z).toBeCloseTo(5.05);
  });

  test("slides along a wall instead of stopping", () => {
    const start = { x: 0.45, z: 3.0 }; // 北墙被书架盖住，改沿西墙滑动
    const next = moveWithSlide(nav, start, -0.2, 0.1); // 斜着撞西墙
    expect(next.x).toBe(start.x);
    expect(next.z).toBeCloseTo(3.1);
  });

  test("ignores non-finite deltas", () => {
    expect(moveWithSlide(nav, spawn, NaN, 0)).toBe(spawn);
  });
});

test("nearestFree returns the point itself when free and null when nothing is near", () => {
  expect(nearestFree(nav, spawn)).toBe(spawn);
  expect(nearestFree(nav, { x: -5, z: -5 }, 1)).toBeNull();
});

// ---- review follow-ups ----

import { DIMS, type Rect } from "../layout";

const lcg = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const rectDist = (r: Rect, x: number, z: number) =>
  Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

const segDist = (x: number, z: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - (ax + t * dx), z - (az + t * dz));
};

describe("sealed pockets", () => {
  test("every free cell is reachable from the spawn cell", () => {
    const { cols, rows, blocked, cell } = nav;
    const seen = new Uint8Array(cols * rows);
    const stack = [Math.floor(spawn.z / cell) * cols + Math.floor(spawn.x / cell)];
    seen[stack[0]!] = 1;
    let reached = 0;
    while (stack.length) {
      const n = stack.pop()!;
      reached++;
      const x = n % cols;
      const z = Math.floor(n / cols);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const a = x + dx;
        const b = z + dz;
        if (a < 0 || b < 0 || a >= cols || b >= rows) continue;
        const m = b * cols + a;
        if (blocked[m] || seen[m]) continue;
        seen[m] = 1;
        stack.push(m);
      }
    }
    let free = 0;
    for (let k = 0; k < blocked.length; k++) if (!blocked[k]) free++;
    expect(reached).toBe(free);
  });

  test("the two former pockets are blocked", () => {
    expect(isFree(nav, 22.3, 8.5)).toBe(false);
    expect(isFree(nav, 14.5, 0.6)).toBe(false);
  });

  test("a click inside a former pocket snaps to a reachable cell", () => {
    // (22.3, 8.5) 本身离最近的可达格超过 1 m，吸附不到；点靠近孤岛边缘的位置才吸附得上
    expect(findPath(nav, spawn, { x: 22.3, z: 8.5 })).toBeNull();
    const path = findPath(nav, spawn, { x: 22.3, z: 7.7 });
    expect(path).not.toBeNull();
    const end = path![path!.length - 1]!;
    expect(isFree(nav, end.x, end.z)).toBe(true);
  });

  test("the see-through terrace rails still block", () => {
    for (const id of ["rail-s", "rail-e"]) {
      const w = LAYOUT.walls.find((q) => q.id === id)!;
      const o = w.openings[Math.floor(w.openings.length / 2)]!;
      const mid = (o.from + o.to) / 2;
      const [x, z] = w.axis === "x" ? [mid, w.at - 0.05] : [w.at - 0.05, mid];
      expect(isFree(nav, x, z), id).toBe(false);
    }
    const w = LAYOUT.walls.find((q) => q.id === "rail-s")!;
    const o = w.openings[Math.floor(w.openings.length / 2)]!;
    expect(findPath(nav, spawn, { x: (o.from + o.to) / 2, z: 11 })).toBeNull();
  });

  test("a blocked spawn throws", () => {
    const bad = { ...LAYOUT, spawn: { ...LAYOUT.spawn, pos: { x: 4.6, z: 5.0 } } };
    expect(() => buildNav(bad)).toThrow("spawn is not walkable");
  });
});

describe("conservative clearance", () => {
  test("free points keep the configured distance to obstacles and wall spans", () => {
    const rnd = lcg(12345);
    const spans: Array<[number, number, number, number]> = [];
    for (const w of LAYOUT.walls) {
      if (w.height < 2) continue; // rails are obstacles for the player grid, not walls: checked below
      let cursor = w.from;
      const add = (a: number, b: number) =>
        spans.push(w.axis === "x" ? [a, w.at, b, w.at] : [w.at, a, w.at, b]);
      for (const o of w.openings) {
        if (o.kind !== "door") continue;
        if (o.from > cursor) add(cursor, o.from);
        cursor = o.to;
      }
      if (w.to > cursor) add(cursor, w.to);
    }
    // rails are full wall entries in the player grid too
    for (const w of LAYOUT.walls) {
      if (w.height >= 2) continue;
      spans.push(w.axis === "x" ? [w.from, w.at, w.to, w.at] : [w.at, w.from, w.at, w.to]);
    }
    let checked = 0;
    for (let n = 0; n < 6000; n++) {
      const x = rnd() * 23;
      const z = rnd() * 10;
      if (!isFree(nav, x, z)) continue;
      checked++;
      for (const o of LAYOUT.obstacles) expect(rectDist(o.rect, x, z)).toBeGreaterThanOrEqual(DIMS.playerRadius - 1e-9);
      for (const [ax, az, bx, bz] of spans)
        expect(segDist(x, z, ax, az, bx, bz)).toBeGreaterThanOrEqual(DIMS.wallThickness / 2 + DIMS.playerRadius - 1e-9);
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("cell indexing", () => {
  test("exact multiples of the cell size classify like their neighbours", () => {
    for (const [x, z] of [[0.6, 5], [3.0, 0.5], [0.3, 5], [14.0, 4.7], [7.0, 5.9]] as const) {
      expect(isFree(nav, x, z), `${x},${z}`).toBe(isFree(nav, x + 1e-12, z));
    }
  });
});

describe("more coverage", () => {
  test("windows block the player grid", () => {
    // 下面两点周围没有家具，只有窗在挡路
    expect(isFree(nav, 14.0, 8.3)).toBe(false); // mid 墙窗中央
    expect(isFree(nav, 15.5, 6.5)).toBe(false); // lounge-s 落地玻璃中央
    expect(isFree(nav, 5.3, 9.95)).toBe(false);
    expect(findPath(nav, spawn, { x: 5.3, z: 11.5 })).toBeNull();
  });

  test("moveWithSlide never leaves free space", () => {
    const rnd = lcg(777);
    let starts = 0;
    while (starts < 300) {
      const x = rnd() * 23;
      const z = rnd() * 10;
      if (!isFree(nav, x, z)) continue;
      starts++;
      let p = { x, z };
      for (let k = 0; k < 50; k++) {
        p = moveWithSlide(nav, p, (rnd() * 2 - 1) * 0.22, (rnd() * 2 - 1) * 0.22);
        expect(isFree(nav, p.x, p.z)).toBe(true);
      }
    }
  });

  test("a start deep inside furniture has no path", () => {
    // 长桌 A 中心 (4.6, 5.0)：离最近的可走格约 0.85 m，超过起点吸附的 0.5 m
    expect(findPath(nav, { x: 4.6, z: 5.0 }, { x: 1.2, z: 7.0 })).toBeNull();
  });

  test("doors leave a corridor at least 1.0 m wide", () => {
    const width = (x: number, z: number, alongX: boolean) => {
      const at = (d: number) => (alongX ? isFree(nav, x + d, z) : isFree(nav, x, z + d));
      let n = 0;
      for (let d = 0; at(d); d += 0.1) n++;
      for (let d = -0.1; at(d); d -= 0.1) n++;
      return n * 0.1;
    };
    expect(width(14.0, 4.7, false)).toBeGreaterThanOrEqual(1.0 - 1e-9);
    expect(width(18.5, 6.5, true)).toBeGreaterThanOrEqual(1.0 - 1e-9);
  });
});
