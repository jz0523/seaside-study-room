import { describe, expect, it, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildNav, isFree } from "../nav/nav";
import { BASE_VFOV_DEG, CEILING_CLEARANCE, MAX_VFOV_DEG, MIN_HFOV_DEG, SEAT_CAMERA_NAV, SEAT_VIEW_CLEAR, SEAT_VIEW_COLUMN_MARGIN, SEAT_VIEW_HEAD_R, SEAT_VIEW_PITCHES, clampSeatedLook, clearDistance, firstPersonPose, horizontalFov, lookDir, seatView, thirdPersonPose, verticalFovFor, wrapAngle } from "./math";
import { THIRD_DEFAULT_PITCH } from "./rig";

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

describe("clearDistance", () => {
  test("samples the end point, not just the 0.05 steps", () => {
    // 西墙把 x < 0.4 的格子封住（半墙厚 0.05 + 半径 0.2 + 半格 0.05 + 半格宽余量）。
    // 从 x=0.9 向西：x=0.4 可走（d=0.5），x=0.38（d=0.52）已被封。max=0.52 落在最后一个整步之后。
    expect(isFree(wallNav, 0.4, 5)).toBe(true);
    expect(isFree(wallNav, 0.38, 5)).toBe(false);
    const d = clearDistance(wallNav, { x: 0.9, z: 5 }, { x: -1, z: 0 }, 0.52);
    expect(d).toBeLessThan(0.52);
    expect(d).toBeCloseTo(0.5);
  });
});

describe("terrace sweep", () => {
  test("the third-person camera never leaves the terrace rails (every cell)", () => {
    const player = buildNav(LAYOUT);
    const t = LAYOUT.rooms.find((r) => r.id === "terrace")!.rect;
    const bad: string[] = [];
    let poses = 0;
    for (let j = 0; j < player.rows; j++) {
      for (let i = 0; i < player.cols; i++) {
        const x = (i + 0.5) * player.cell;
        const z = (j + 0.5) * player.cell;
        if (x < t.x0 || x > t.x1 || z < t.z0 || z > t.z1) continue;
        if (!isFree(player, x, z)) continue;
        for (let k = 0; k < 16; k++) {
          const yaw = (k / 16) * Math.PI * 2;
          for (const pitch of [-1.1, -0.35, -0.05]) {
            for (const dist of [1.6, 3.6, 5]) {
              poses++;
              const p = thirdPersonPose({ x, y: 1.1, z }, yaw, pitch, dist, wallNav);
              if (p.pos.x > 23 || p.pos.z > 10) bad.push(`${x.toFixed(2)},${z.toFixed(2)} yaw${k} p${pitch} d${dist} -> ${p.pos.x.toFixed(3)},${p.pos.z.toFixed(3)}`);
            }
          }
        }
      }
    }
    expect(poses).toBeGreaterThan(100000);
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

describe("field of view by aspect (2026-11-28)", () => {
  it("desktop and landscape keep 60 degrees vertical (shots and frame hashes unchanged)", () => {
    for (const a of [16 / 9, 1707 / 1067, 4 / 3, 844 / 390, 1024 / 768, 1.12]) expect(verticalFovFor(a)).toBe(BASE_VFOV_DEG);
  });
  it("portrait widens the vertical angle until the horizontal one reaches the floor, capped", () => {
    const tablet = verticalFovFor(768 / 1024);
    expect(horizontalFov(tablet, 768 / 1024)).toBeCloseTo(MIN_HFOV_DEG, 6);
    expect(tablet).toBeGreaterThan(60);
    expect(tablet).toBeLessThan(MAX_VFOV_DEG);
    const phone = verticalFovFor(390 / 844);
    expect(phone).toBe(MAX_VFOV_DEG);
    expect(horizontalFov(phone, 390 / 844)).toBeGreaterThan(55);
    expect(horizontalFov(60, 390 / 844)).toBeLessThan(31);
  });
  it("is monotonic and safe on bad input", () => {
    let prev = Infinity;
    for (let a = 0.3; a < 2; a += 0.01) {
      const v = verticalFovFor(a);
      expect(v).toBeLessThanOrEqual(prev + 1e-9);
      prev = v;
    }
    expect(verticalFovFor(0)).toBe(BASE_VFOV_DEG);
    expect(verticalFovFor(Number.NaN)).toBe(BASE_VFOV_DEG);
  });
});

describe("seatView (seated third-person camera, 2026-11-28)", () => {
  const seatNav = buildNav(LAYOUT, SEAT_CAMERA_NAV);
  const focus = { x: 7, y: 0.87, z: 7 };

  test("the first pitch tried is the third-person default", () => {
    expect(SEAT_VIEW_PITCHES[0]).toBe(THIRD_DEFAULT_PITCH);
  });

  test("with room behind, the camera is straight behind at the default pitch", () => {
    expect(seatView(focus, Math.PI / 2, 3.6, seatNav)).toEqual({ yaw: Math.PI / 2, pitch: THIRD_DEFAULT_PITCH });
  });

  test("with a wall right behind, it turns to the smallest side angle that has room, and that view really has room", () => {
    // 休息室里背靠北墙（z = 0），面朝 +z（茶水台前：两边 1.5 m 内没有高家具）
    const f = { x: 16.5, y: 0.87, z: 0.8 };
    const v = seatView(f, 0, 3.6, seatNav);
    const off = Math.abs(wrapAngle(v.yaw));
    expect(off).toBeGreaterThan(0.3);
    expect(off).toBeLessThanOrEqual(1.4 + 1e-9);
    expect(thirdPersonPose(f, v.yaw, v.pitch, 3.6, seatNav).dist).toBeGreaterThanOrEqual(SEAT_VIEW_CLEAR - 1e-6);
  });

  test("a head on the line behind (someone sitting there) pushes the camera to one side", () => {
    const head = { x: focus.x, y: focus.y + 0.3, z: focus.z - 1.2 }; // 身后 1.2 m，略高
    const v = seatView(focus, 0, 3.6, seatNav, [head]);
    expect(Math.abs(wrapAngle(v.yaw))).toBeGreaterThan(0);
    const d = lookDir(v.yaw, v.pitch);
    // 镜头连线离那个头至少 SEAT_VIEW_HEAD_R
    const t = -((head.x - focus.x) * d.x + (head.y - focus.y) * d.y + (head.z - focus.z) * d.z);
    const p = { x: focus.x - d.x * t, y: focus.y - d.y * t, z: focus.z - d.z * t };
    expect(Math.hypot(p.x - head.x, p.y - head.y, p.z - head.z)).toBeGreaterThanOrEqual(SEAT_VIEW_HEAD_R);
  });

  test("a zoomed-in player needs less room: no turn when the zoom fits", () => {
    const f = { x: 16.5, y: 0.87, z: 2.1 }; // 身后的墙让镜头只能退到约 1.7 m
    expect(Math.abs(wrapAngle(seatView(f, 0, 3.6, seatNav).yaw))).toBeGreaterThan(0);
    expect(Math.abs(wrapAngle(seatView(f, 0, 1.6, seatNav).yaw))).toBe(0);
  });

  test("the seat nav blocks doorways and furniture of 1.2 m and up (bookshelves, the floor lamp, the plants), not the low furniture", () => {
    const lib = LAYOUT.obstacles.find((o) => o.id === "bookshelf")!.rect;
    expect(isFree(seatNav, (lib.x0 + lib.x1) / 2, lib.z1 + 0.1)).toBe(false);
    expect(isFree(wallNav, (lib.x0 + lib.x1) / 2, lib.z1 + 0.1)).toBe(true);
    for (const id of ["floor-lamp", "plant-lounge", "plant-monstera", "ladder"]) {
      const r = LAYOUT.obstacles.find((o) => o.id === id)!.rect;
      expect(isFree(seatNav, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2), id).toBe(false);
      expect(isFree(wallNav, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2), id).toBe(true);
    }
    const coffee = LAYOUT.obstacles.find((o) => o.id === "coffee-table")!.rect;
    expect(isFree(seatNav, (coffee.x0 + coffee.x1) / 2, (coffee.z0 + coffee.z1) / 2)).toBe(true);
    const mid = LAYOUT.walls.find((w) => w.id === "mid")!;
    const door = mid.openings.find((o) => o.kind === "door")!;
    expect(isFree(wallNav, mid.at, (door.from + door.to) / 2)).toBe(true);
    expect(isFree(seatNav, mid.at, (door.from + door.to) / 2)).toBe(false);
  });

  test("when neither behind nor the back sides have room, it turns to the front side (up to 2.4 rad), never the back sides first", () => {
    // 背靠北墙、左右两侧紧贴着两根杆（像沙发两头的落地灯）：正后方和侧后方都不行
    const f = { x: 16.5, y: 0.87, z: 0.8 };
    const cols = [{ x: 15.9, z: 0.8, r: 0.1 }, { x: 17.1, z: 0.8, r: 0.1 }];
    const v = seatView(f, 0, 3.6, seatNav, [], cols);
    const off = Math.abs(wrapAngle(v.yaw));
    expect(off).toBeGreaterThan(1.4 + 1e-9);
    expect(off).toBeLessThanOrEqual(2.4 + 1e-9);
    // 那根杆不在镜头连线上
    const d = lookDir(v.yaw, v.pitch);
    const h = Math.hypot(d.x, d.z);
    const dist = thirdPersonPose(f, v.yaw, v.pitch, 3.6, seatNav).dist * h;
    for (const c of cols) {
      const s = Math.max(0, Math.min(dist, (c.x - f.x) * (-d.x / h) + (c.z - f.z) * (-d.z / h)));
      expect(Math.hypot(f.x - (d.x / h) * s - c.x, f.z - (d.z / h) * s - c.z)).toBeGreaterThanOrEqual(c.r + SEAT_VIEW_COLUMN_MARGIN);
    }
    // 只有墙（没有杆）时，同一个座位仍然用侧后方
    expect(Math.abs(wrapAngle(seatView(f, 0, 3.6, seatNav).yaw))).toBeLessThanOrEqual(1.4 + 1e-9);
  });
});
