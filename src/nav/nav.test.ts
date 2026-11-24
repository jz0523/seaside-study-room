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
    const next = moveWithSlide(nav, spawn, 0.1, 0.05);
    expect(next.x).toBeCloseTo(1.3);
    expect(next.z).toBeCloseTo(5.05);
  });

  test("slides along a wall instead of stopping", () => {
    const start = { x: 3.0, z: 0.45 };
    const next = moveWithSlide(nav, start, 0.1, -0.2); // 斜着撞北墙
    expect(next.z).toBe(start.z);
    expect(next.x).toBeCloseTo(3.1);
  });

  test("ignores non-finite deltas", () => {
    expect(moveWithSlide(nav, spawn, NaN, 0)).toBe(spawn);
  });
});

test("nearestFree returns the point itself when free and null when nothing is near", () => {
  expect(nearestFree(nav, spawn)).toBe(spawn);
  expect(nearestFree(nav, { x: -5, z: -5 }, 1)).toBeNull();
});
