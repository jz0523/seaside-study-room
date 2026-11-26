import { expect, test } from "vitest";
import { DIMS, LAYOUT, seatById } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { projectToFrame } from "./probes";
import { AVATAR_CLOSE, AVATAR_SHOT_NAMES, SHOT_NAMES, avatarShotPose, isShotName, shotPose } from "./shots";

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

test("the lounge-tea shot stands on walkable floor in the middle of the lounge at standing eye height and has the tea counter, the wall shelf, sofa A and sofa B in frame", () => {
  const nav = buildNav(LAYOUT);
  const p = shotPose("lounge-tea", LAYOUT, wallNav);
  const lounge = LAYOUT.rooms.find((r) => r.id === "lounge")!.rect;
  expect(p.pos.x > lounge.x0 && p.pos.x < lounge.x1 && p.pos.z > lounge.z0 && p.pos.z < lounge.z1).toBe(true);
  expect(isFree(nav, p.pos.x, p.pos.z), "camera on walkable floor").toBe(true);
  expect(p.pos.y).toBe(DIMS.eyeStand);
  expect(p.target.z).toBeLessThan(p.pos.z); // 朝北
  expect(p.target.x).toBeLessThan(p.pos.x); // 偏西
  const mid = (id: string, y: number) => {
    const o = LAYOUT.obstacles.find((q) => q.id === id)!;
    return { x: (o.rect.x0 + o.rect.x1) / 2, y, z: (o.rect.z0 + o.rect.z1) / 2 };
  };
  const shelf = LAYOUT.decor.find((d) => d.asset === "shelf_wall")!;
  for (const [what, q] of [["tea counter", mid("tea-counter", 0.9)], ["sofa A", mid("sofa-a", 0.4)], ["sofa B", mid("sofa-b", 0.4)], ["wall shelf", { x: shelf.pos.x, y: shelf.y, z: shelf.pos.z }]] as const) {
    const n = projectToFrame(p, q);
    expect(Math.abs(n.x), `${what} x`).toBeLessThan(0.95);
    expect(Math.abs(n.y), `${what} y`).toBeLessThan(0.95);
  }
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

test("the bookshelf shot stands in the walkable aisle between the long tables and has the shelf wall, the ladder, a sconce and a table end in frame", () => {
  const nav = buildNav(LAYOUT);
  const p = shotPose("bookshelf", LAYOUT, wallNav);
  expect(isFree(nav, p.pos.x, p.pos.z), "camera on walkable floor").toBe(true);
  expect(p.pos.y).toBe(DIMS.eyeStand);
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const shelf = ob("bookshelf");
  const ladder = ob("ladder");
  const tableA = ob("table-a");
  expect(p.pos.z - shelf.rect.z1, "far enough from the shelf to see it whole").toBeGreaterThan(4);
  const inFrame = (q: { x: number; y: number; z: number }, what: string) => {
    const n = projectToFrame(p, q);
    expect(Math.abs(n.x), `${what} x`).toBeLessThan(0.95);
    expect(Math.abs(n.y), `${what} y`).toBeLessThan(0.95);
  };
  // 相机正前方那一段书架：矮柜台口和檐口下沿都在画面里
  inFrame({ x: p.target.x, y: 0.9, z: shelf.rect.z1 }, "cabinet top");
  inFrame({ x: p.target.x, y: shelf.height - 0.2, z: shelf.rect.z1 }, "cornice");
  inFrame({ x: (ladder.rect.x0 + ladder.rect.x1) / 2, y: 1.3, z: (ladder.rect.z0 + ladder.rect.z1) / 2 }, "ladder");
  const sconces = LAYOUT.decor.filter((d) => d.asset === "sconce_wall");
  expect(sconces.filter((d) => { const n = projectToFrame(p, { x: d.pos.x, y: d.y, z: d.pos.z }); return Math.abs(n.x) < 0.95 && Math.abs(n.y) < 0.95; }).length, "sconces in frame").toBeGreaterThanOrEqual(1);
  inFrame({ x: tableA.rect.x1 - 0.2, y: tableA.height, z: (tableA.rect.z0 + tableA.rect.z1) / 2 }, "east end of table-a");
});

test("the avatar close shot (M3, ?avatar=a / b only) is not one of the regular shots; it looks at the avatar on the spawn point from its front-left, 2.2 m away at 1.1 m, inside the library, with the avatar right of centre and the south window wall in the left half of the frame", () => {
  expect([...AVATAR_SHOT_NAMES]).toEqual(["avatar-close"]);
  for (const n of AVATAR_SHOT_NAMES) expect(isShotName(n)).toBe(false); // 默认的截图流程（__shotNames）不含它
  const p = avatarShotPose("avatar-close", LAYOUT);
  const { pos, yaw } = LAYOUT.spawn;
  const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
  expect(p.pos.x > lib.x0 && p.pos.x < lib.x1 && p.pos.z > lib.z0 && p.pos.z < lib.z1).toBe(true);
  expect(isFree(wallNav, p.pos.x, p.pos.z)).toBe(true);
  expect(Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z)).toBeCloseTo(AVATAR_CLOSE.dist, 9);
  expect(AVATAR_CLOSE.dist).toBe(2.2);
  expect(p.pos.y).toBe(1.1);
  // 在小人的前方（朝向与它的正面夹角 30°–45°：四分之三正面）
  const to = { x: (p.pos.x - pos.x) / AVATAR_CLOSE.dist, z: (p.pos.z - pos.z) / AVATAR_CLOSE.dist };
  const cos = to.x * Math.sin(yaw) + to.z * Math.cos(yaw);
  expect(cos).toBeGreaterThan(Math.cos((45 * Math.PI) / 180));
  expect(cos).toBeLessThan(Math.cos((30 * Math.PI) / 180));
  const head = projectToFrame(p, { x: pos.x, y: DIMS.avatarHeight - 0.25, z: pos.z });
  const feet = projectToFrame(p, { x: pos.x, y: 0, z: pos.z });
  expect(head.x).toBeGreaterThan(0.05);
  expect(head.x).toBeLessThan(0.5);
  expect(head.y).toBeLessThan(0.9);
  expect(feet.y).toBeGreaterThan(-0.9);
  // 南墙（z = 房间的 z1）上、出生点以西 1 m 的一点（窗台以上）落在画面左半边
  const win = projectToFrame(p, { x: pos.x - 1.0, y: 1.6, z: lib.z1 });
  expect(win.x).toBeLessThan(-0.2);
  expect(win.x).toBeGreaterThan(-1);
});
