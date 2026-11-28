import { expect, test } from "vitest";
import { DIMS, LAYOUT, seatById } from "../layout";
import { buildNav, findPath, isFree } from "../nav/nav";
import { createNpcSim } from "../actors/npc";
import { createSeatTable } from "../actors/seats";
import { generateNpcProfiles } from "../game/npcs";
import { projectToFrame } from "./probes";
import { SEATED_THIRD_SHOTS, SHOT_NAMES, seatCameraNav, seatedFocus, seatedThirdView, shotPose } from "./shots";
import { thirdPersonPose, wrapAngle } from "../camera/math";
import { THIRD_DEFAULT_DIST } from "../camera/rig";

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
  // 整个茶水台（两头的台面角）都在画面里
  const tea = LAYOUT.obstacles.find((q) => q.id === "tea-counter")!;
  for (const x of [tea.rect.x0, tea.rect.x1]) {
    const n = projectToFrame(p, { x, y: tea.height, z: tea.rect.z1 });
    expect(Math.abs(n.x), `tea counter end at x ${x}`).toBeLessThan(0.95);
  }
});

test("no shot camera stands right next to an NPC of the opening (M5 final: lounge-tea had a face 0.3 m from the lens)", () => {
  const seats = createSeatTable((id) => seatById(id).kind === "study");
  const nav = buildNav(LAYOUT);
  const sim = createNpcSim({ profiles: generateNpcProfiles(), layout: LAYOUT, seats, path: (a, b) => findPath(nav, a, b), now: Date.UTC(2026, 10, 26, 6), lang: "zh" });
  for (const name of ["lounge-tea", "lounge-window", "npc-lounge", "npc-library", "library-overview", "terrace", "wall", "bookshelf", "reading-corner"] as const) {
    const p = shotPose(name, LAYOUT, wallNav);
    for (const a of sim.actors) {
      const d = Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
      expect(d, `${name} is ${d.toFixed(2)} m from ${a.id} (${a.seatId ?? "standing"})`).toBeGreaterThanOrEqual(1.2);
    }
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

test("the NPC shots frame the NPCs of the opening (actors/npc.ts NPC_START)", () => {
  const inFrame = (p: ReturnType<typeof shotPose>, x: number, y: number, z: number) => {
    const n = projectToFrame(p, { x, y, z });
    return Math.abs(n.x) < 0.9 && Math.abs(n.y) < 0.9;
  };
  const lib = shotPose("npc-library", LAYOUT, wallNav);
  for (const id of ["tblB-s-3", "tblB-n-2", "win-6"]) {
    const s = seatById(id);
    expect(inFrame(lib, s.pos.x, 1.2, s.pos.z), id).toBe(true);
  }
  const lounge = shotPose("npc-lounge", LAYOUT, wallNav);
  for (const id of ["bean-2", "sofaA-1"]) {
    const s = seatById(id);
    expect(inFrame(lounge, s.pos.x, 0.9, s.pos.z), id).toBe(true);
  }
  // lounge-window 里也看得到一位休息的人（M5 最终验收换座位之后：懒人沙发 2 号）
  const win = shotPose("lounge-window", LAYOUT, wallNav);
  const bean = seatById("bean-2");
  expect(inFrame(win, bean.pos.x, 0.9, bean.pos.z), "bean-2 in lounge-window").toBe(true);
});

test("the opening still has people studying in view: from the spawn (third-person) and in library-overview at least three writing NPCs' heads are in frame", () => {
  const seats = createSeatTable((id) => seatById(id).kind === "study");
  const nav = buildNav(LAYOUT);
  const sim = createNpcSim({ profiles: generateNpcProfiles(), layout: LAYOUT, seats, path: (a, b) => findPath(nav, a, b), now: Date.UTC(2026, 10, 26, 6), lang: "zh" });
  const writing = sim.actors.filter((a) => a.status === "focus");
  expect(writing.length).toBe(4);
  for (const name of ["third-person", "library-overview"] as const) {
    const p = shotPose(name, LAYOUT, wallNav);
    const seen = writing.filter((a) => {
      const n = projectToFrame(p, { x: a.pos.x, y: 1.05, z: a.pos.z });
      return Math.abs(n.x) < 0.95 && Math.abs(n.y) < 0.95;
    });
    expect(seen.length, `${name}: ${seen.map((a) => a.seatId).join(", ")}`).toBeGreaterThanOrEqual(3);
  }
});

test("seated third-person shots (2026-11-28): the settled in-game camera, behind the seated player, not in a wall or a bookshelf, far enough to show the figure", () => {
  const nav = seatCameraNav(LAYOUT);
  for (const [name, seatId] of Object.entries(SEATED_THIRD_SHOTS)) {
    const seat = seatById(seatId);
    const p = shotPose(name as keyof typeof SEATED_THIRD_SHOTS, LAYOUT, wallNav);
    const f = seatedFocus(seatId);
    expect(p.target, name).toEqual(f);
    expect(isFree(nav, p.pos.x, p.pos.z), name).toBe(true);
    const eye = { x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z };
    expect(Math.hypot(p.pos.x - eye.x, p.pos.y - eye.y, p.pos.z - eye.z), name).toBeGreaterThan(1.05); // 小人不被藏起来（rig 的 SHOW_AVATAR_BEYOND）
    // 镜头在身后（视线和座位朝向的水平夹角不超过 80°）；沙发背靠墙、两头是邻座和落地灯，只能从侧前方看（不超过 2.4 rad）
    const yaw = Math.atan2(p.target.x - p.pos.x, p.target.z - p.pos.z);
    expect(Math.abs(wrapAngle(yaw - seat.yaw)), name).toBeLessThanOrEqual((name === "seated-third-sofa" ? 2.4 : 1.4) + 1e-6);
  }
  // 窗边和长桌：身后有地方，就在正后方
  for (const name of ["seated-third-window", "seated-third-longtable"] as const) {
    const seat = seatById(SEATED_THIRD_SHOTS[name]);
    const p = shotPose(name, LAYOUT, wallNav);
    expect(Math.abs(wrapAngle(Math.atan2(p.target.x - p.pos.x, p.target.z - p.pos.z) - seat.yaw)), name).toBeLessThan(1e-9);
  }
});

test("every seat has a seated third-person view that keeps the figure visible at the default zoom", () => {
  const nav = seatCameraNav(LAYOUT);
  for (const seat of LAYOUT.seats) {
    const v = seatedThirdView(seat.id, THIRD_DEFAULT_DIST, LAYOUT);
    const pose = thirdPersonPose(seatedFocus(seat.id), v.yaw, v.pitch, THIRD_DEFAULT_DIST, nav);
    const eye = { x: seat.pos.x, y: seat.seatHeight + DIMS.eyeSeatOffset, z: seat.pos.z };
    expect(Math.hypot(pose.pos.x - eye.x, pose.pos.y - eye.y, pose.pos.z - eye.z), seat.id).toBeGreaterThan(1.05);
  }
});

test("the seated third-person view of sofa A 2 keeps the floor lamp off the line of sight", () => {
  const nav = seatCameraNav(LAYOUT);
  const p = shotPose("seated-third-sofa", LAYOUT, wallNav);
  const lamp = LAYOUT.obstacles.find((o) => o.id === "floor-lamp")!.rect;
  const c = { x: (lamp.x0 + lamp.x1) / 2, z: (lamp.z0 + lamp.z1) / 2 };
  const f = p.target;
  const len = Math.hypot(p.pos.x - f.x, p.pos.z - f.z);
  const ux = (p.pos.x - f.x) / len;
  const uz = (p.pos.z - f.z) / len;
  const s = Math.max(0, Math.min(len, (c.x - f.x) * ux + (c.z - f.z) * uz));
  expect(Math.hypot(f.x + ux * s - c.x, f.z + uz * s - c.z)).toBeGreaterThan(0.5);
  expect(isFree(nav, p.pos.x, p.pos.z)).toBe(true);
});
