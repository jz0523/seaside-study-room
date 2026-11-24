import { expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { sunDir, sunlit } from "./sun";

test("sunDir is a unit vector pointing up, towards the sea and a little east", () => {
  const d = sunDir();
  expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
  expect(d.y).toBeGreaterThan(0.5);
  expect(d.z).toBeGreaterThan(d.x);
  expect(d.x).toBeGreaterThan(0);
});

test("the floor behind a south window is sunlit", () => {
  expect(sunlit(LAYOUT, { x: 7.75, y: 0, z: 8.9 })).toBe(true);
});

test("deep in the room, and behind a pier between windows, is in shade", () => {
  expect(sunlit(LAYOUT, { x: 7.5, y: 0, z: 5.0 })).toBe(false);
  expect(sunlit(LAYOUT, { x: 6.2, y: 0, z: 7.6 })).toBe(false);
});

test("the open terrace is sunlit; the low rail does not shade it", () => {
  expect(sunlit(LAYOUT, { x: 18, y: 0, z: 8.5 })).toBe(true);
});
