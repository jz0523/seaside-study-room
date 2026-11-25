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

test("rest-seat shots sit at the seat's eye point and look toward the sea", () => {
  for (const [name, id] of [["seated-sofa", "sofaA-2"], ["seated-lounger", "lounger-2"]] as const) {
    const seat = seatById(id);
    const p = shotPose(name, LAYOUT, wallNav);
    expect(p.pos, name).toEqual({ x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z });
    expect(p.target.z, name).toBeGreaterThan(p.pos.z);
  }
});

test("each room shot looks at its subject from where it should", () => {
  const rect = (id: "library" | "lounge" | "terrace") => LAYOUT.rooms.find((r) => r.id === id)!.rect;
  const inside = (r: { x0: number; x1: number; z0: number; z1: number }, p: { x: number; z: number }) =>
    p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1;

  const overview = shotPose("library-overview", LAYOUT, wallNav);
  expect(inside(rect("library"), overview.target), "overview target").toBe(true);

  const lounge = shotPose("lounge-window", LAYOUT, wallNav);
  const loungeSouth = LAYOUT.walls.find((w) => w.id === "lounge-s")!;
  expect(inside(rect("lounge"), lounge.pos), "lounge pos").toBe(true);
  expect(lounge.target.z).toBeCloseTo(loungeSouth.at, 6);

  const terrace = shotPose("terrace", LAYOUT, wallNav);
  expect(inside(rect("terrace"), terrace.pos), "terrace pos").toBe(true);
  expect(terrace.target.z, "terrace target south of the terrace").toBeGreaterThan(rect("terrace").z1);
  expect(terrace.target.x, "terrace target east of pos").toBeGreaterThan(terrace.pos.x);

  const read = LAYOUT.seats.filter((s) => s.group === "read");
  const cx = read.reduce((a, s) => a + s.pos.x, 0) / read.length;
  const cz = read.reduce((a, s) => a + s.pos.z, 0) / read.length;
  const corner = shotPose("reading-corner", LAYOUT, wallNav);
  expect(corner.pos.x, "corner pos west of centroid").toBeLessThan(cx);
  expect(corner.pos.z, "corner pos south of centroid").toBeGreaterThan(cz);
  expect(Math.hypot(corner.target.x - cx, corner.target.z - cz)).toBeLessThan(0.6);
  const shelf = LAYOUT.obstacles.find((o) => o.id === "bookshelf")!;
  expect(overview.pos.z - shelf.rect.z1, "overview clear of the bookshelf face").toBeGreaterThanOrEqual(0.6);

  const wall = shotPose("wall", LAYOUT, wallNav);
  expect(wall.target.x).toBeGreaterThanOrEqual(22.9);
  expect(inside(rect("lounge"), wall.pos), "wall pos").toBe(true);

  const seat = seatById("tblA-n-2");
  const long = shotPose("seated-longtable", LAYOUT, wallNav);
  expect(long.pos).toEqual({ x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z });
});

test("the sea shot stands on the terrace centre line, inside the rail, and looks due south at the water", () => {
  const t = LAYOUT.rooms.find((r) => r.id === "terrace")!.rect;
  const p = shotPose("sea", LAYOUT, wallNav);
  expect(p.pos.x).toBeCloseTo((t.x0 + t.x1) / 2, 9);
  expect(p.pos.z).toBeCloseTo(t.z1 - 1.0, 9);
  expect(p.pos.y).toBe(DIMS.eyeStand);
  expect(p.target.x).toBeCloseTo(p.pos.x, 9); // 正南
  expect(p.target.z - p.pos.z).toBeCloseTo(30, 9);
  expect(p.target.y).toBe(0);
});
