import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { CEILING_CLEARANCE, clampSeatedLook, firstPersonPose, lookDir, thirdPersonPose } from "./math";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });

describe("lookDir", () => {
  test("yaw 0 looks at +z, yaw 90° looks at +x, pitch 90° looks up", () => {
    expect(lookDir(0, 0).z).toBeCloseTo(1);
    expect(lookDir(Math.PI / 2, 0).x).toBeCloseTo(1);
    expect(lookDir(0, Math.PI / 2).y).toBeCloseTo(1);
  });
});

describe("thirdPersonPose", () => {
  test("sits behind and above the focus at full distance in open space", () => {
    const focus = { x: 7, y: 1.1, z: 7 };
    const p = thirdPersonPose(focus, 0, -0.35, 3.6, wallNav);
    expect(p.dist).toBeCloseTo(3.6);
    expect(p.pos.z).toBeCloseTo(7 - Math.cos(0.35) * 3.6);
    expect(p.pos.y).toBeCloseTo(1.1 + Math.sin(0.35) * 3.6);
    expect(p.target).toEqual(focus);
  });

  test("pulls in front of a wall instead of going through it", () => {
    const p = thirdPersonPose({ x: 1.2, y: 1.1, z: 5 }, Math.PI / 2, -0.35, 3.6, wallNav);
    expect(p.dist).toBeLessThan(1.2);
    expect(p.pos.x).toBeGreaterThan(0.3);
    expect(isFree(wallNav, p.pos.x, p.pos.z)).toBe(true);
  });

  test("stays under the ceiling", () => {
    const p = thirdPersonPose({ x: 7, y: 1.1, z: 5 }, 0, -1.1, 5, wallNav);
    expect(p.pos.y).toBeLessThanOrEqual(CEILING_CLEARANCE + 1e-9);
    expect(p.dist).toBeCloseTo((CEILING_CLEARANCE - 1.1) / Math.sin(1.1));
  });

  test("never gets closer than 0.3 m", () => {
    const p = thirdPersonPose({ x: 0.4, y: 1.1, z: 5 }, Math.PI / 2, -0.35, 3.6, wallNav);
    expect(p.dist).toBeCloseTo(0.3);
  });
});

test("firstPersonPose looks one metre ahead of the eye", () => {
  const p = firstPersonPose({ x: 1, y: 1.25, z: 2 }, Math.PI / 2, 0);
  expect(p.pos).toEqual({ x: 1, y: 1.25, z: 2 });
  expect(p.target.x).toBeCloseTo(2);
  expect(p.target.z).toBeCloseTo(2);
});

describe("clampSeatedLook", () => {
  test("limits yaw and pitch around the seat direction", () => {
    expect(clampSeatedLook(3, 1.0, 0)).toEqual({ yaw: 1.75, pitch: 0.6 });
    expect(clampSeatedLook(-3, -2, 0)).toEqual({ yaw: -1.75, pitch: -0.9 });
  });

  test("handles wrap-around at ±180°", () => {
    const r = clampSeatedLook(-Math.PI + 0.2, 0, Math.PI);
    expect(r.yaw).toBeCloseTo(Math.PI + 0.2);
  });
});
