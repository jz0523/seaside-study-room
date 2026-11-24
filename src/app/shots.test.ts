import { expect, test } from "vitest";
import { DIMS, LAYOUT, seatById } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { SHOT_NAMES, shotPose } from "./shots";

const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });

test("every shot camera is inside the building, below the ceiling, and looks somewhere else", () => {
  for (const name of SHOT_NAMES) {
    const p = shotPose(name, LAYOUT, wallNav);
    expect(isFree(wallNav, p.pos.x, p.pos.z), name).toBe(true);
    expect(p.pos.y, name).toBeLessThan(3.4);
    expect(p.pos.y, name).toBeGreaterThan(0.5);
    expect(Math.hypot(p.target.x - p.pos.x, p.target.y - p.pos.y, p.target.z - p.pos.z), name).toBeGreaterThan(0.5);
  }
});

test("seated shots sit at the seat's eye point and look where the seat faces", () => {
  const seat = seatById("win-4");
  const p = shotPose("seated-window", LAYOUT, wallNav);
  expect(p.pos).toEqual({ x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z });
  expect(p.target.z).toBeGreaterThan(p.pos.z); // win-4 面朝 +z（海）
});
