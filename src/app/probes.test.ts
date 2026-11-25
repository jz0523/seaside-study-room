import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, SHORE, type Layout, type Opening } from "../layout";
import type { Pose, V3 } from "../camera/math";
import { shellSolidAt, sunDir, sunlit } from "../env/sun";
import { buildNav } from "../nav/nav";
import { SEA_FAR, SEA_GAP_CENTER_DEG, SEA_LEVEL, SEA_PX_DEG, beachHeight, seaDepressionDeg, wetEdgeZ, washAt } from "../env/shore";
import { SPARK_AZ } from "../env/outdoor";
import { CEL_AMBIENT } from "../env/cel";
import { architectureBoxes } from "../world/architecture";
import { CONTACT } from "../world/contact";
import { furniturePlacements } from "../world/placements";
import { leafExtent, shadowLeaf, vineLeaves } from "../world/vines";
import { REF_CHECKER_CELLS, SHADOW_CASTER_ID, patchZRange, projectToFrame, rayThroughFrame, refCheckerWhite, refCubeNorthCell, refPlacement, sceneProbes, seaProbes, sphereProbes } from "./probes";
import { shotPose } from "./shots";

const ref = refPlacement(LAYOUT);
const L = sunDir();
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

describe("refPlacement", () => {
  test("the sphere and all four cube corners stand in a sun patch", () => {
    expect(sunlit(LAYOUT, { ...ref.sphere.center, y: 0 })).toBe(true);
    const h = ref.cube.size / 2;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        expect(sunlit(LAYOUT, { x: ref.cube.center.x + sx * h, y: 0, z: ref.cube.center.z + sz * h })).toBe(true);
  });

  test("floorSun is lit; floorShade and wallShade are not", () => {
    expect(sunlit(LAYOUT, ref.probes.floorSun)).toBe(true);
    expect(sunlit(LAYOUT, ref.probes.floorShade)).toBe(false);
    expect(sunlit(LAYOUT, ref.probes.wallShade)).toBe(false);
  });

  test("cubeShadow would be lit by the building alone, and its sun ray passes through the cube", () => {
    const p = ref.probes.cubeShadow;
    expect(sunlit(LAYOUT, p)).toBe(true);
    const h = ref.cube.size / 2;
    let through = false;
    for (let s = 0; s < 3 && !through; s += 0.02) {
      const q = { x: p.x + L.x * s, y: p.y + L.y * s, z: p.z + L.z * s };
      through =
        Math.abs(q.x - ref.cube.center.x) < h && Math.abs(q.z - ref.cube.center.z) < h && q.y > 0 && q.y < ref.cube.size;
    }
    expect(through).toBe(true);
  });

  test("cubeDeep is on the cube's north face, which faces away from the sun and from the sky (the deep band), in the middle of a white checker cell", () => {
    const p = ref.probes.cubeDeep;
    const h = ref.cube.size / 2;
    expect(p.z).toBeCloseTo(ref.cube.center.z - h, 12); // 北面：z 最小的那个面
    const north = { x: 0, y: 0, z: -1 };
    expect(dot(north, L), "N.L: never sunlit").toBeLessThan(-0.2);
    // 选带的规则（env/cel.ts）：没被直射时，法线·CEL_AMBIENT ≥ 0 → shade，否则 deep。这个面必须稳稳落在 deep 一侧
    expect(dot(north, CEL_AMBIENT), "N.ambient: the deep band").toBeLessThan(-0.2);
    // 面内坐标：在面里、在白格里，往四个方向挪 8 cm 仍是同一格（格宽 size / 4 = 25 cm）
    const xl = p.x - ref.cube.center.x;
    const yl = p.y - ref.cube.center.y;
    expect(Math.abs(xl) < h && Math.abs(yl) < h).toBe(true);
    const cell = refCubeNorthCell(xl, yl, ref.cube.size);
    expect(refCheckerWhite(cell.i, cell.j), `cell ${cell.i},${cell.j}`).toBe(true);
    expect(cell.i > 0 && cell.i < REF_CHECKER_CELLS - 1 && cell.j > 0 && cell.j < REF_CHECKER_CELLS - 1, "an inner cell, away from the cube's outlined edges").toBe(true);
    for (const [dx, dy] of [[0.08, 0], [-0.08, 0], [0, 0.08], [0, -0.08]] as const) expect(refCubeNorthCell(xl + dx, yl + dy, ref.cube.size)).toEqual(cell);
  });

  test("the checker: 4 x 4 cells, white where column + row is even; the north-face mapping follows three.js BoxGeometry (u = 0 at the east edge, row 0 at the top)", () => {
    expect(REF_CHECKER_CELLS).toBe(4);
    expect([refCheckerWhite(0, 0), refCheckerWhite(1, 0), refCheckerWhite(0, 1), refCheckerWhite(1, 1)]).toEqual([true, false, false, true]);
    // 东上角 → 第 0 列第 0 行；西下角 → 最后一列最后一行
    expect(refCubeNorthCell(0.49, 0.49, 1)).toEqual({ i: 0, j: 0 });
    expect(refCubeNorthCell(-0.49, -0.49, 1)).toEqual({ i: 3, j: 3 });
    expect(refCubeNorthCell(-0.49, 0.49, 1)).toEqual({ i: 3, j: 0 });
  });

  test("the reference camera is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const c = ref.camera.pos;
    expect(c.x > lib.x0 + 0.3 && c.x < lib.x1 - 0.3 && c.z > lib.z0 + 0.3 && c.z < lib.z1 - 0.3).toBe(true);
    expect(c.y).toBeLessThan(3.2);
  });
});

test("sphere probes are on the surface, face the camera, and sit on the lit and dark sides", () => {
  const { sphereLit, sphereDark } = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, L);
  const c = ref.sphere.center;
  const toCam = { x: ref.camera.pos.x - c.x, y: ref.camera.pos.y - c.y, z: ref.camera.pos.z - c.z };
  const camLen = Math.hypot(toCam.x, toCam.y, toCam.z);
  for (const [p, wantLit] of [[sphereLit, true], [sphereDark, false]] as const) {
    const n = { x: (p.x - c.x) / ref.sphere.radius, y: (p.y - c.y) / ref.sphere.radius, z: (p.z - c.z) / ref.sphere.radius };
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1);
    expect(dot(n, toCam) / camLen).toBeGreaterThan(0.3); // 朝着相机
    if (wantLit) expect(dot(n, L)).toBeGreaterThan(0.5);
    else expect(dot(n, L)).toBeLessThan(-0.2);
  }
});

// ---------------------------------------------------------------------------------------------
// 余量、可见性、投影与 sphereProbes 的参数化测试
// ---------------------------------------------------------------------------------------------

type P3 = { x: number; y: number; z: number };
const sub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: P3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: P3): P3 => {
  const l = len(a);
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const cubeMin = { x: ref.cube.center.x - ref.cube.size / 2, y: 0, z: ref.cube.center.z - ref.cube.size / 2 };
const cubeMax = { x: ref.cube.center.x + ref.cube.size / 2, y: ref.cube.size, z: ref.cube.center.z + ref.cube.size / 2 };

/** 线段 a→b 是否与立方体相交（slab 法）。 */
function segHitsCube(a: P3, b: P3): boolean {
  let t0 = 0;
  let t1 = 1;
  for (const k of ["x", "y", "z"] as const) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-12) {
      if (a[k] < cubeMin[k] || a[k] > cubeMax[k]) return false;
    } else {
      let ta = (cubeMin[k] - a[k]) / d;
      let tb = (cubeMax[k] - a[k]) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** 线段 a→b 是否与球相交（球心到线段的最短距离）。 */
function segHitsSphere(a: P3, b: P3): boolean {
  const ab = sub(b, a);
  const ac = sub(ref.sphere.center, a);
  const t = Math.max(0, Math.min(1, dot(ab, ac) / dot(ab, ab)));
  return len(sub(ac, { x: ab.x * t, y: ab.y * t, z: ab.z * t })) < ref.sphere.radius;
}

/** 从 p 朝太阳方向的射线（取 4 m 长）。 */
const sunRay = (p: P3, length = 4): [P3, P3] => [p, { x: p.x + L.x * length, y: p.y + L.y * length, z: p.z + L.z * length }];
const rayHitsCube = (p: P3) => segHitsCube(...sunRay(p));
const rayHitsSphere = (p: P3) => segHitsSphere(...sunRay(p));

const around = (p: P3, d: number): P3[] => [
  { ...p, x: p.x + d },
  { ...p, x: p.x - d },
  { ...p, z: p.z + d },
  { ...p, z: p.z - d },
];

describe("placement margins (building only)", () => {
  test("sphere footprint and cube floor corners are sunlit, also when moved 0.12 m in +-x and +-z", () => {
    const r = ref.sphere.radius;
    const c = ref.sphere.center;
    const h = ref.cube.size / 2;
    const k = ref.cube.center;
    const pts: [string, P3][] = [
      ["sphere centre", { x: c.x, y: 0, z: c.z }],
      ["sphere +x", { x: c.x + r, y: 0, z: c.z }],
      ["sphere -x", { x: c.x - r, y: 0, z: c.z }],
      ["sphere +z", { x: c.x, y: 0, z: c.z + r }],
      ["sphere -z", { x: c.x, y: 0, z: c.z - r }],
      ["cube +x+z", { x: k.x + h, y: 0, z: k.z + h }],
      ["cube +x-z", { x: k.x + h, y: 0, z: k.z - h }],
      ["cube -x+z", { x: k.x - h, y: 0, z: k.z + h }],
      ["cube -x-z", { x: k.x - h, y: 0, z: k.z - h }],
    ];
    for (const [name, p] of pts) {
      expect(sunlit(LAYOUT, p), name).toBe(true);
      for (const q of around(p, 0.12)) expect(sunlit(LAYOUT, q), `${name} moved to ${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(true);
    }
  });

  test("floorSun is lit with 0.3 m to spare, and its sun ray is not blocked by the cube or the sphere", () => {
    const p = ref.probes.floorSun;
    expect(sunlit(LAYOUT, p)).toBe(true);
    for (const q of around(p, 0.3)) expect(sunlit(LAYOUT, q), `floorSun +-0.3 at ${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(true);
    for (const q of [p, ...around(p, 0.1)]) {
      expect(rayHitsCube(q), "cube blocks floorSun").toBe(false);
      expect(rayHitsSphere(q), "sphere blocks floorSun").toBe(false);
    }
  });

  test("floorShade and wallShade are in shade, and so is everything 0.3 m around them in their own plane", () => {
    const f = ref.probes.floorShade;
    expect(sunlit(LAYOUT, f)).toBe(false);
    for (const q of around(f, 0.3)) expect(sunlit(LAYOUT, q), `floorShade near ${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(false);
    const w = ref.probes.wallShade;
    expect(sunlit(LAYOUT, w)).toBe(false);
    for (const [dy, dz] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]] as const) {
      const q = { x: w.x, y: w.y + dy, z: w.z + dz };
      expect(sunlit(LAYOUT, q), `wallShade near y=${q.y.toFixed(2)} z=${q.z.toFixed(2)}`).toBe(false);
    }
  });

  test("cubeShadow and the four points 0.1 m around it are lit by the building and their sun rays pass through the cube", () => {
    for (const q of [ref.probes.cubeShadow, ...around(ref.probes.cubeShadow, 0.1)]) {
      const name = `cubeShadow at ${q.x.toFixed(2)},${q.z.toFixed(2)}`;
      expect(sunlit(LAYOUT, q), name).toBe(true);
      expect(rayHitsCube(q), name).toBe(true);
    }
  });
});

describe("visibility from the reference camera", () => {
  const { sphereLit, sphereDark } = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, L);
  const probes: [string, P3][] = [
    ["floorSun", ref.probes.floorSun],
    ["floorShade", ref.probes.floorShade],
    ["cubeShadow", ref.probes.cubeShadow],
    ["wallShade", ref.probes.wallShade],
    ["cubeDeep", ref.probes.cubeDeep],
    ["sphereLit", sphereLit],
    ["sphereDark", sphereDark],
  ];

  test.each(probes)("%s is on screen and nothing stands between it and the camera", (name, p) => {
    const ndc = projectToFrame(ref.camera, p);
    expect(Math.abs(ndc.x), `${name} ndc.x=${ndc.x.toFixed(3)}`).toBeLessThanOrEqual(0.88);
    expect(Math.abs(ndc.y), `${name} ndc.y=${ndc.y.toFixed(3)}`).toBeLessThanOrEqual(0.88);
    expect(ndc.depth, `${name} depth`).toBeGreaterThan(0.5);

    const cam = ref.camera.pos;
    const v = sub(p, cam);
    const total = len(v);
    const at = (s: number): P3 => ({ x: cam.x + (v.x / total) * s, y: cam.y + (v.y / total) * s, z: cam.z + (v.z / total) * s });
    expect(segHitsCube(cam, at(total - 0.01)), `${name}: the cube is in the way`).toBe(false);
    expect(segHitsSphere(cam, at(total - 0.01)), `${name}: the sphere is in the way`).toBe(false);
    for (let s = 0; s <= total - 0.01; s += 0.02) {
      expect(shellSolidAt(LAYOUT, at(s)), `${name}: the building is in the way at s=${s.toFixed(2)}`).toBe(false);
    }
  });

  test("sphere and cube are on screen, and both sphere probes are well inside the silhouette", () => {
    for (const [name, p] of [["sphere", ref.sphere.center], ["cube", ref.cube.center]] as const) {
      const ndc = projectToFrame(ref.camera, p);
      expect(Math.abs(ndc.x), `${name} ndc.x`).toBeLessThanOrEqual(0.9);
      expect(Math.abs(ndc.y), `${name} ndc.y`).toBeLessThanOrEqual(0.9);
    }
    const c = ref.sphere.center;
    const C = unit(sub(ref.camera.pos, c));
    for (const [name, p] of [["sphereLit", sphereLit], ["sphereDark", sphereDark]] as const) {
      const n = unit(sub(p, c));
      expect(dot(n, C), `${name} N.C`).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe("projectToFrame", () => {
  const cam = { pos: { x: 1, y: 2, z: 3 }, target: { x: 4, y: 0.5, z: 7 } };

  test("the target is at the centre; right is f x up, up is +y", () => {
    const t = projectToFrame(cam, cam.target);
    expect(t.x).toBeCloseTo(0, 9);
    expect(t.y).toBeCloseTo(0, 9);
    expect(t.depth).toBeCloseTo(len(sub(cam.target, cam.pos)), 9);
    const f = unit(sub(cam.target, cam.pos));
    const right = unit({ x: -f.z, y: 0, z: f.x }); // f x up
    const onRight = { x: cam.target.x + right.x, y: cam.target.y, z: cam.target.z + right.z };
    expect(projectToFrame(cam, onRight).x).toBeGreaterThan(0);
    expect(projectToFrame(cam, { ...cam.target, y: cam.target.y + 0.5 }).y).toBeGreaterThan(0);
  });

  test("a point on the top edge of a 60 degree field of view has y = 1, the right edge x = 1", () => {
    const c = { pos: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 1 } };
    const d = 5;
    expect(projectToFrame(c, { x: 0, y: Math.tan(Math.PI / 6) * d, z: d }).y).toBeCloseTo(1, 9);
    // looking down +z, the camera's right is -x
    expect(projectToFrame(c, { x: -Math.tan(Math.PI / 6) * (16 / 9) * d, y: 0, z: d }).x).toBeCloseTo(1, 9);
  });
});

describe("sphereProbes over many camera directions", () => {
  const suns: V3[] = [sunDir(), { x: -0.5, y: 0.6, z: 0.4 }];
  const centre = { x: 3, y: 0.25, z: -2 };
  const radius = 0.25;

  /** 与 l 夹角为 angleDeg 的单位向量（在含 l 的一个平面内旋转得到）。 */
  function atAngle(l: P3, angleDeg: number): P3 {
    const helper = Math.abs(l.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const ax = unit({ x: l.y * helper.z - l.z * helper.y, y: l.z * helper.x - l.x * helper.z, z: l.x * helper.y - l.y * helper.x });
    const perp = unit({ x: ax.y * l.z - ax.z * l.y, y: ax.z * l.x - ax.x * l.z, z: ax.x * l.y - ax.y * l.x });
    const a = (angleDeg * Math.PI) / 180;
    return { x: l.x * Math.cos(a) + perp.x * Math.sin(a), y: l.y * Math.cos(a) + perp.y * Math.sin(a), z: l.z * Math.cos(a) + perp.z * Math.sin(a) };
  }
  const camAt = (l: P3, deg: number): P3 => {
    const d = atAngle(l, deg);
    return { x: centre.x + d.x * 5, y: centre.y + d.y * 5, z: centre.z + d.z * 5 };
  };

  for (const sun of suns) {
    const l = unit(sun);
    test.each([45, 60, 90, 120, 135])(`camera %i deg from the sun (sun ${JSON.stringify(sun)})`, (deg) => {
      const cam = camAt(l, deg);
      expect(dot(unit(sub(cam, centre)), l)).toBeCloseTo(Math.cos((deg * Math.PI) / 180), 9);
      const C = unit(sub(cam, centre));
      const { sphereLit: lit, sphereDark: dark } = sphereProbes(centre, radius, cam, sun);
      for (const [name, p, wantLit] of [["lit", lit, true], ["dark", dark, false]] as const) {
        const n = { x: (p.x - centre.x) / radius, y: (p.y - centre.y) / radius, z: (p.z - centre.z) / radius };
        expect(len(n), `${name} on the surface`).toBeCloseTo(1, 9);
        expect(dot(n, C), `${name} faces the camera`).toBeGreaterThan(0.3);
        if (wantLit) expect(dot(n, l), "lit side").toBeGreaterThan(0.2);
        else expect(dot(n, l), "dark side").toBeLessThan(-0.2);
      }
    });

    test.each([10, 30, 150, 170, 0, 180])(`throws for a camera %i deg from the sun (sun ${JSON.stringify(sun)})`, (deg) => {
      expect(() => sphereProbes(centre, radius, camAt(l, deg), sun)).toThrow("camera is too close to the sun axis for sphere probes");
    });
  }
});

// ---------------------------------------------------------------------------------------------
// 探针圆盘纯度：门禁在探针处取 3 px 圆盘，这里用 5 px 半径的每个像素中心射线检查
// ---------------------------------------------------------------------------------------------

const W = 1280;
const H = 720;
const DISC_RADIUS_PX = 5;

type Hit = { kind: "sphere" | "cube" | "shell" | "floor" | "none"; t: number; point: P3 };

/** 射线与球 / 方块 / 建筑外壳 / 地面（y = 0）的第一个交点。 */
function firstHit(origin: P3, dir: P3): Hit {
  const at = (t: number): P3 => ({ x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t });
  let best: Hit = { kind: "none", t: Infinity, point: origin };
  const consider = (kind: Hit["kind"], t: number) => {
    if (t >= 0 && t < best.t) best = { kind, t, point: at(t) };
  };

  // 球：解析解
  const oc = sub(origin, ref.sphere.center);
  const b = dot(oc, dir);
  const disc = b * b - (dot(oc, oc) - ref.sphere.radius ** 2);
  if (disc >= 0) consider("sphere", -b - Math.sqrt(disc));

  // 方块：slab 法求进入时刻
  let t0 = 0;
  let t1 = Infinity;
  for (const k of ["x", "y", "z"] as const) {
    if (Math.abs(dir[k]) < 1e-12) {
      if (origin[k] < cubeMin[k] || origin[k] > cubeMax[k]) t1 = -1;
    } else {
      const ta = (cubeMin[k] - origin[k]) / dir[k];
      const tb = (cubeMax[k] - origin[k]) / dir[k];
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
  }
  if (t0 <= t1) consider("cube", t0);

  // 地面
  if (dir.y < 0) consider("floor", -origin.y / dir.y);

  // 外壳：每 0.02 m 采样，命中后二分到约 1 mm
  let prev = 0;
  for (let t = 0.02; t <= 30 && t < best.t; t += 0.02) {
    if (shellSolidAt(LAYOUT, at(t))) {
      let lo = prev;
      let hi = t;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (shellSolidAt(LAYOUT, at(mid))) hi = mid;
        else lo = mid;
      }
      consider("shell", hi);
      break;
    }
    prev = t;
  }
  return best;
}

/** 探针投影到 1280×720 画面后，5 px 半径内每个像素中心的射线。 */
function discRays(p: P3): { dx: number; dy: number; origin: P3; dir: P3 }[] {
  const n = projectToFrame(ref.camera, p);
  const px = ((n.x + 1) / 2) * W;
  const py = ((1 - n.y) / 2) * H;
  const out: { dx: number; dy: number; origin: P3; dir: P3 }[] = [];
  for (let j = Math.floor(py - DISC_RADIUS_PX - 1); j <= Math.ceil(py + DISC_RADIUS_PX + 1); j++)
    for (let i = Math.floor(px - DISC_RADIUS_PX - 1); i <= Math.ceil(px + DISC_RADIUS_PX + 1); i++) {
      const dx = i + 0.5 - px;
      const dy = j + 0.5 - py;
      if (Math.hypot(dx, dy) > DISC_RADIUS_PX) continue;
      const ray = rayThroughFrame(ref.camera, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2);
      out.push({ dx: +dx.toFixed(2), dy: +dy.toFixed(2), ...ray });
    }
  return out;
}

describe("probe discs (5 px radius at 1280x720) are pure", () => {
  const { sphereLit, sphereDark } = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, L);
  const floorProbes: [string, P3][] = [
    ["floorSun", ref.probes.floorSun],
    ["floorShade", ref.probes.floorShade],
    ["cubeShadow", ref.probes.cubeShadow],
  ];

  test.each(floorProbes)("%s: every disc ray hits the floor, and the floor points are uniformly lit / shadowed", (name, p) => {
    const rays = discRays(p);
    expect(rays.length, `${name} ray count`).toBeGreaterThan(60);
    for (const r of rays) {
      const h = firstHit(r.origin, r.dir);
      const where = `${name} pixel offset (${r.dx}, ${r.dy}): first hit ${h.kind} at ${h.point.x.toFixed(3)},${h.point.y.toFixed(3)},${h.point.z.toFixed(3)}`;
      expect(h.kind, where).toBe("floor");
      if (name === "floorSun") {
        expect(sunlit(LAYOUT, h.point), where).toBe(true);
        expect(rayHitsCube(h.point), `${where}: cube shades it`).toBe(false);
        expect(rayHitsSphere(h.point), `${where}: sphere shades it`).toBe(false);
      } else if (name === "floorShade") {
        expect(sunlit(LAYOUT, h.point), where).toBe(false);
      } else {
        expect(sunlit(LAYOUT, h.point), `${where}: building should light it`).toBe(true);
        expect(rayHitsCube(h.point), `${where}: cube should shade it`).toBe(true);
      }
    }
  });

  test("wallShade: every disc ray hits the west wall's inner face", () => {
    const p = ref.probes.wallShade;
    const rays = discRays(p);
    expect(rays.length).toBeGreaterThan(60);
    for (const r of rays) {
      const h = firstHit(r.origin, r.dir);
      const where = `wallShade pixel offset (${r.dx}, ${r.dy}): first hit ${h.kind} at ${h.point.x.toFixed(3)},${h.point.y.toFixed(3)},${h.point.z.toFixed(3)}`;
      expect(h.kind, where).toBe("shell");
      expect(Math.abs(h.point.x - p.x), where).toBeLessThanOrEqual(0.03);
      expect(sunlit(LAYOUT, { ...h.point, x: p.x }), `${where}: should be shaded`).toBe(false);
    }
  });

  test("cubeDeep: every disc ray hits the cube's north face inside the probe's own white checker cell, at least 3 cm from the cell's edges", () => {
    const p = ref.probes.cubeDeep;
    const size = ref.cube.size;
    const cell = refCubeNorthCell(p.x - ref.cube.center.x, p.y - ref.cube.center.y, size);
    const rays = discRays(p);
    expect(rays.length).toBeGreaterThan(60);
    for (const r of rays) {
      const h = firstHit(r.origin, r.dir);
      const where = `cubeDeep pixel offset (${r.dx}, ${r.dy}): first hit ${h.kind} at ${h.point.x.toFixed(3)},${h.point.y.toFixed(3)},${h.point.z.toFixed(3)}`;
      expect(h.kind, where).toBe("cube");
      expect(Math.abs(h.point.z - cubeMin.z), `${where}: on the north face`).toBeLessThan(1e-6);
      // 贴图在这个距离上被缩小约 4 倍（mip 2–3 级），格边两侧约 1 个屏幕像素（约 1.5 cm）内会掺进邻格的灰；留 3 cm
      const xl = h.point.x - ref.cube.center.x;
      const yl = h.point.y - ref.cube.center.y;
      for (const [dx, dy] of [[0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]] as const) expect(refCubeNorthCell(xl + dx, yl + dy, size), where).toEqual(cell);
    }
  });

  test.each([["sphereLit", sphereLit, true], ["sphereDark", sphereDark, false]] as const)(
    "%s: every disc ray hits the sphere, on the right side of the terminator",
    (name, p, wantLit) => {
      const rays = discRays(p);
      expect(rays.length, `${name} ray count`).toBeGreaterThan(60);
      for (const r of rays) {
        const h = firstHit(r.origin, r.dir);
        const where = `${name} pixel offset (${r.dx}, ${r.dy}): first hit ${h.kind}`;
        expect(h.kind, where).toBe("sphere");
        const nl = dot(unit(sub(h.point, ref.sphere.center)), L);
        if (wantLit) expect(nl, `${where}, N.L=${nl.toFixed(3)}`).toBeGreaterThan(0.15);
        else expect(nl, `${where}, N.L=${nl.toFixed(3)}`).toBeLessThan(-0.15);
      }
    },
  );
});

describe("rayThroughFrame", () => {
  test("round trip with projectToFrame, unit direction", () => {
    for (const [x, y] of [[0, 0], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9], [-0.9, -0.9], [0.3, -0.7]]) {
      const { origin, dir } = rayThroughFrame(ref.camera, x, y);
      expect(len(dir)).toBeCloseTo(1, 12);
      const p = { x: origin.x + dir.x * 5, y: origin.y + dir.y * 5, z: origin.z + dir.z * 5 };
      const n = projectToFrame(ref.camera, p);
      expect(n.x).toBeCloseTo(x, 9);
      expect(n.y).toBeCloseTo(y, 9);
    }
  });
});

test("cubeShadow is clear of the cube's foot and of the patch's north edge", () => {
  const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
  const northEdge = patchZRange(south, south.openings[2]!).lo;
  const p = ref.probes.cubeShadow;
  expect(cubeMin.z - p.z, "distance north of the cube's north face").toBeGreaterThanOrEqual(0.2);
  expect(p.z - northEdge, "distance south of the patch's north edge").toBeGreaterThanOrEqual(0.2);
});

// ---------------------------------------------------------------------------------------------
// library-overview 的场景探针：天花板、南墙窗间墙、中墙
// ---------------------------------------------------------------------------------------------

describe("sceneProbes (library-overview)", () => {
  const sp = sceneProbes(LAYOUT);
  const cam: Pose = shotPose("library-overview", LAYOUT, buildNav(LAYOUT, { radius: 0.2, wallsOnly: true }));
  type Box = { id: string; min: P3; max: P3 };

  /** 占位家具（障碍物从地面到其高度）、每个座位的保守外框（±0.35 m，高到座面 + 0.5 m，盖住椅背和豆袋）、出生点上的小人。 */
  const boxes: Box[] = [
    ...LAYOUT.obstacles.map((o) => ({ id: o.id, min: { x: o.rect.x0, y: 0, z: o.rect.z0 }, max: { x: o.rect.x1, y: o.height, z: o.rect.z1 } })),
    ...LAYOUT.seats.map((s) => ({
      id: `seat ${s.id}`,
      min: { x: s.pos.x - 0.35, y: 0, z: s.pos.z - 0.35 },
      max: { x: s.pos.x + 0.35, y: s.seatHeight + 0.5, z: s.pos.z + 0.35 },
    })),
    {
      id: "avatar",
      min: { x: LAYOUT.spawn.pos.x - 0.35, y: 0, z: LAYOUT.spawn.pos.z - 0.35 },
      max: { x: LAYOUT.spawn.pos.x + 0.35, y: DIMS.avatarHeight + 0.1, z: LAYOUT.spawn.pos.z + 0.35 },
    },
  ];

  /** 射线进入盒子的参数 t（不相交为 Infinity）。 */
  function boxEntry(origin: P3, dir: P3, b: Box): number {
    let t0 = 0;
    let t1 = Infinity;
    for (const k of ["x", "y", "z"] as const) {
      if (Math.abs(dir[k]) < 1e-12) {
        if (origin[k] < b.min[k] || origin[k] > b.max[k]) return Infinity;
      } else {
        const ta = (b.min[k] - origin[k]) / dir[k];
        const tb = (b.max[k] - origin[k]) / dir[k];
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
    }
    return t0 <= t1 ? t0 : Infinity;
  }

  type SceneHit = { kind: string; t: number; point: P3 };
  /** 射线与外壳 / 地面 / 家具盒的第一个交点。 */
  function sceneFirstHit(origin: P3, dir: P3): SceneHit {
    const at = (t: number): P3 => ({ x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t });
    let best: SceneHit = { kind: "none", t: Infinity, point: origin };
    const consider = (kind: string, t: number) => {
      if (t >= 0 && t < best.t) best = { kind, t, point: at(t) };
    };
    for (const b of boxes) consider(b.id, boxEntry(origin, dir, b));
    if (dir.y < 0) consider("floor", -origin.y / dir.y);
    let prev = 0;
    for (let t = 0.02; t <= 30 && t < best.t; t += 0.02) {
      if (shellSolidAt(LAYOUT, at(t))) {
        let lo = prev;
        let hi = t;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) / 2;
          if (shellSolidAt(LAYOUT, at(mid))) hi = mid;
          else lo = mid;
        }
        consider("shell", hi);
        break;
      }
      prev = t;
    }
    return best;
  }

  /** 每个探针：它所在的表面（法线朝受光一侧，axis 是法线所在的轴，plane 是表面在该轴上的坐标）和面内的两个方向。 */
  const half = DIMS.wallThickness / 2;
  const lib = LAYOUT.rooms.find((r) => r.id === "library")!;
  const cases = [
    { name: "ceiling", p: sp.ceiling, axis: "y", sign: -1, plane: lib.ceiling!, inPlane: ["x", "z"] },
    { name: "midWall", p: sp.midWall, axis: "x", sign: -1, plane: LAYOUT.walls.find((w) => w.id === "mid")!.at - half, inPlane: ["y", "z"] },
  ] as const;
  const shift = (p: P3, k: "x" | "y" | "z", d: number): P3 => ({ ...p, [k]: p[k] + d });

  test.each(cases)("$name lies on its surface: solid a few mm behind it, open air in front", ({ name, p, axis, sign, plane }) => {
    expect(Math.abs(p[axis] - plane), `${name} distance from its plane`).toBeLessThan(0.01);
    expect(shellSolidAt(LAYOUT, p), `${name} itself`).toBe(false);
    expect(shellSolidAt(LAYOUT, shift(p, axis, -sign * 0.01)), `${name} 1 cm behind`).toBe(true);
    for (const d of [0.03, 0.1]) expect(shellSolidAt(LAYOUT, shift(p, axis, sign * d)), `${name} ${d} m in front`).toBe(false);
  });

  test.each(cases)("$name is never sunlit, nor 0.3 m around it in its plane", ({ name, p, inPlane }) => {
    expect(sunlit(LAYOUT, p), name).toBe(false);
    for (const k of inPlane)
      for (const d of [0.3, -0.3]) {
        const q = shift(p, k, d);
        expect(sunlit(LAYOUT, q), `${name} moved ${d} m along ${k}`).toBe(false);
        expect(shellSolidAt(LAYOUT, q), `${name} moved ${d} m along ${k} is still in front of solid wall`).toBe(false);
      }
  });

  test.each(cases)("$name is on screen from library-overview with a clear sightline (shell and furniture)", ({ name, p }) => {
    const ndc = projectToFrame(cam, p);
    expect(Math.abs(ndc.x), `${name} ndc.x=${ndc.x.toFixed(3)}`).toBeLessThanOrEqual(0.88);
    expect(Math.abs(ndc.y), `${name} ndc.y=${ndc.y.toFixed(3)}`).toBeLessThanOrEqual(0.88);
    expect(ndc.depth, `${name} depth`).toBeGreaterThan(0.5);
    const v = sub(p, cam.pos);
    const total = len(v);
    const dir = unit(v);
    for (const b of boxes) expect(boxEntry(cam.pos, dir, b) > total - 0.01, `${name}: ${b.id} is in the way`).toBe(true);
    for (let s = 0; s <= total - 0.01; s += 0.02) {
      const q = { x: cam.pos.x + dir.x * s, y: cam.pos.y + dir.y * s, z: cam.pos.z + dir.z * s };
      expect(shellSolidAt(LAYOUT, q), `${name}: the building is in the way at s=${s.toFixed(2)}`).toBe(false);
    }
  });

  test.each(cases)("$name: every ray of its 5 px disc first hits the intended surface, which is in shade", ({ name, p, axis, sign, plane }) => {
    const n = projectToFrame(cam, p);
    const px = ((n.x + 1) / 2) * W;
    const py = ((1 - n.y) / 2) * H;
    let count = 0;
    for (let j = Math.floor(py - DISC_RADIUS_PX - 1); j <= Math.ceil(py + DISC_RADIUS_PX + 1); j++)
      for (let i = Math.floor(px - DISC_RADIUS_PX - 1); i <= Math.ceil(px + DISC_RADIUS_PX + 1); i++) {
        const dx = i + 0.5 - px;
        const dy = j + 0.5 - py;
        if (Math.hypot(dx, dy) > DISC_RADIUS_PX) continue;
        count++;
        const ray = rayThroughFrame(cam, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2);
        const h = sceneFirstHit(ray.origin, ray.dir);
        const where = `${name} pixel offset (${dx.toFixed(2)}, ${dy.toFixed(2)}): first hit ${h.kind} at ${h.point.x.toFixed(3)},${h.point.y.toFixed(3)},${h.point.z.toFixed(3)}`;
        expect(h.kind, where).toBe("shell");
        expect(Math.abs(h.point[axis] - plane), where).toBeLessThanOrEqual(0.03);
        expect(sunlit(LAYOUT, { ...h.point, [axis]: plane + sign * 0.005 }), `${where}: should be in shade`).toBe(false);
      }
    expect(count, `${name} ray count`).toBeGreaterThan(60);
  });

  // ── counterShadow：只有家具挡着太阳的那块地板（守的是"阴影贴图在家具加进场景之后才烘"）──
  describe("counterShadow: a floor point that only the furniture keeps out of the sun", () => {
    const p = sp.counterShadow;
    const counter = LAYOUT.obstacles.find((o) => o.id === SHADOW_CASTER_ID)!;
    const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    const placements = furniturePlacements(LAYOUT);
    type MBox = { min: [number, number, number]; max: [number, number, number] };
    const MANIFEST = JSON.parse(readFileSync(new URL("../../public/assets/models/furniture.manifest.json", import.meta.url), "utf8")) as Record<string, MBox>;
    /** 从 q 出发的阳光射线升到台面顶面的高度时，水平位置是否在台面矩形里（四边各内缩 margin）：是 → 这条光被台面挡住。 */
    const counterBlocks = (q: P3, margin = 0): boolean => {
      const s = (counter.height - q.y) / L.y;
      const x = q.x + L.x * s;
      const z = q.z + L.z * s;
      return s > 0 && x > counter.rect.x0 + margin && x < counter.rect.x1 - margin && z > counter.rect.z0 + margin && z < counter.rect.z1 - margin;
    };
    /** 取样圆盘（半径 5 px）里每个像素的视线的第一个交点。 */
    const discHits = (): SceneHit[] => {
      const n = projectToFrame(cam, p);
      const px = ((n.x + 1) / 2) * W;
      const py = ((1 - n.y) / 2) * H;
      const out: SceneHit[] = [];
      for (let j = Math.floor(py - DISC_RADIUS_PX - 1); j <= Math.ceil(py + DISC_RADIUS_PX + 1); j++)
        for (let i = Math.floor(px - DISC_RADIUS_PX - 1); i <= Math.ceil(px + DISC_RADIUS_PX + 1); i++) {
          if (Math.hypot(i + 0.5 - px, j + 0.5 - py) > DISC_RADIUS_PX) continue;
          const ray = rayThroughFrame(cam, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2);
          out.push(sceneFirstHit(ray.origin, ray.dir));
        }
      return out;
    };
    /** 射线（o + t·d，t > 0）是否穿过轴对齐盒。 */
    const rayHitsBox = (o: P3, d: P3, min: P3, max: P3): boolean => {
      let t0 = 0;
      let t1 = Infinity;
      for (const k of ["x", "y", "z"] as const) {
        if (Math.abs(d[k]) < 1e-12) {
          if (o[k] < min[k] || o[k] > max[k]) return false;
          continue;
        }
        const a = (min[k] - o[k]) / d[k];
        const b = (max[k] - o[k]) / d[k];
        t0 = Math.max(t0, Math.min(a, b));
        t1 = Math.min(t1, Math.max(a, b));
        if (t0 > t1) return false;
      }
      return true;
    };

    test("it lies on the floor, 0.2 m north of the shadow line of the sill and at least 0.2 m south of the shadow line of the counter, on the centre line of the south window nearest the camera", () => {
      expect(p.y).toBe(0);
      const K = L.y / L.z; // 阳光每往北 1 m 下降多少（= tan 仰角 / cos 方位角）
      const zCounter = counter.rect.z0 - counter.height / K;
      const windows = south.openings.filter((o) => o.kind === "window");
      const o = windows.find((w) => Math.abs((w.from + w.to) / 2 - p.x) < 1e-9)!;
      expect(o, "a window whose centre is the x of the probe").toBeDefined();
      const zSill = patchZRange(south, o).hi;
      expect(p.z).toBeCloseTo(zSill - 0.2, 9);
      expect(p.z - zCounter, "distance south of the counter's shadow line").toBeGreaterThanOrEqual(0.2);
      for (const w of windows) expect(Math.abs((w.from + w.to) / 2 - cam.pos.x)).toBeGreaterThanOrEqual(Math.abs(p.x - cam.pos.x) - 1e-9);
    });

    test("the building alone would leave it in the sun, also 0.1 m to every side", () => {
      for (const q of [p, ...around(p, 0.1)]) expect(sunlit(LAYOUT, q), `${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(true);
    });

    test("the window counter stops its sun ray (also 0.1 m to every side, 5 cm inside the counter top), and the counter is a real model whose box matches the layout obstacle", () => {
      for (const q of [p, ...around(p, 0.1)]) expect(counterBlocks(q, 0.05), `${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(true);
      // 反例：带以北 0.5 m 的地板不被台面挡（这条检查不是恒真的）
      expect(counterBlocks({ ...p, z: p.z - 0.5 })).toBe(false);
      const pl = placements.find((x) => x.replaces === SHADOW_CASTER_ID)!;
      expect(pl, "the counter obstacle is replaced by a furniture asset (loaded asynchronously: the reason this probe exists)").toBeDefined();
      const m = MANIFEST[pl.asset]!;
      expect(pl.yaw).toBe(0);
      expect(pl.y + m.max[1]).toBeCloseTo(counter.height, 2);
      expect(pl.x + m.min[0]).toBeLessThanOrEqual(counter.rect.x0 + 0.01);
      expect(pl.x + m.max[0]).toBeGreaterThanOrEqual(counter.rect.x1 - 0.01);
      expect(pl.z + m.min[2]).toBeLessThanOrEqual(counter.rect.z0 + 0.01);
      expect(pl.z + m.max[2]).toBeGreaterThanOrEqual(counter.rect.z1 - 0.01);
    });

    test("it is on screen from library-overview, and every ray of its 5 px disc first hits the floor at a point the building would light and the counter shades", () => {
      const ndc = projectToFrame(cam, p);
      expect(Math.abs(ndc.x), `ndc.x=${ndc.x.toFixed(3)}`).toBeLessThanOrEqual(0.88);
      expect(Math.abs(ndc.y), `ndc.y=${ndc.y.toFixed(3)}`).toBeLessThanOrEqual(0.88);
      expect(ndc.depth).toBeGreaterThan(0.5);
      const hits = discHits();
      expect(hits.length).toBeGreaterThan(60);
      for (const h of hits) {
        const where = `first hit ${h.kind} at ${h.point.x.toFixed(3)},${h.point.y.toFixed(3)},${h.point.z.toFixed(3)}`;
        expect(h.kind, where).toBe("floor"); // 不是椅子、台面、小人或墙（boxes 里座位的外框是保守的 ±0.35 m）
        expect(sunlit(LAYOUT, h.point), `${where}: the building alone should light it`).toBe(true);
        expect(counterBlocks(h.point, 0.02), `${where}: the counter should shade it`).toBe(true);
      }
    });

    test("the disc is clear of every contact patch (the darker floorContact decal under furniture) by at least 3 cm", () => {
      const patches = placements
        .filter((pl) => pl.y === 0 && pl.asset !== "lamp_brass")
        .map((pl) => {
          const m = MANIFEST[pl.asset]!;
          const c = Math.cos(pl.yaw);
          const s = Math.sin(pl.yaw);
          const xs: number[] = [];
          const zs: number[] = [];
          for (const x of [m.min[0], m.max[0]])
            for (const z of [m.min[2], m.max[2]]) {
              xs.push(pl.x + x * c + z * s);
              zs.push(pl.z - x * s + z * c);
            }
          const g = CONTACT.grow + 0.03;
          return { id: pl.replaces ?? pl.asset, x0: Math.min(...xs) - g, x1: Math.max(...xs) + g, z0: Math.min(...zs) - g, z1: Math.max(...zs) + g };
        });
      expect(patches.length).toBeGreaterThanOrEqual(9); // 8 把窗边椅 + 台面
      for (const h of discHits())
        for (const r of patches)
          expect(h.point.x > r.x0 && h.point.x < r.x1 && h.point.z > r.z0 && h.point.z < r.z1, `${h.point.x.toFixed(3)},${h.point.z.toFixed(3)} is on the contact patch of ${r.id}`).toBe(false);
    });

    test("without the furniture the disc would read floor.lit, not a dappled mix: the sun ray of the centre clears every shadow-casting trim and every vine leaf box by 3 cm, and at least 85 % of the disc points clear them all", () => {
      type B3 = { min: P3; max: P3 };
      const grown = (b: B3, g: number): B3 => ({ min: { x: b.min.x - g, y: b.min.y - g, z: b.min.z - g }, max: { x: b.max.x + g, y: b.max.y + g, z: b.max.z + g } });
      // 建筑细部里会投影的盒子（窗台板、窗梃、墙裙……）：sunlit() 只认外壳，不认它们。窗台板的影子线比外壳窗台的再往北约 6 cm
      const trims: B3[] = architectureBoxes(LAYOUT)
        .filter((b) => b.cast)
        .map((b) => ({ min: { x: b.min[0], y: b.min[1], z: b.min[2] }, max: { x: b.max[0], y: b.max[1], z: b.max[2] } }));
      expect(trims.length).toBeGreaterThan(10);
      // 藤叶：阴影通道里是缩小了的（shadowLeaf）；用每片叶子的包围盒（比叶子本身大，偏保守）。
      // 藤架前沿最低的叶簇的影子落在这条地板带的北半，探针在带里靠南的位置；圆盘北缘还会蹭到一点，所以对整个圆盘只要求"绝大部分是干净的"
      const leaves: B3[] = vineLeaves(LAYOUT).map((l) => {
        const sl = shadowLeaf(l);
        const e = leafExtent(sl);
        return { min: { x: sl.center.x + e.min.x, y: sl.center.y + e.min.y, z: sl.center.z + e.min.z }, max: { x: sl.center.x + e.max.x, y: sl.center.y + e.max.y, z: sl.center.z + e.max.z } };
      });
      expect(leaves.length).toBeGreaterThan(100);
      const others = [...trims, ...leaves];
      const shadedByOthers = (q: P3, g = 0) => others.some((b) => rayHitsBox(q, L, grown(b, g).min, grown(b, g).max));
      expect(shadedByOthers(p, 0.03), "a trim or a vine leaf box is within 3 cm of the probe's own sun ray").toBe(false);
      // 反例：窗梃的影子里的一点（窗正中的竖梃，影子在探针以西约 0.6 m）会被报出来
      const mullion = architectureBoxes(LAYOUT).find((b) => b.part === "mullion" && Math.abs((b.min[0] + b.max[0]) / 2 - p.x) < 0.05)!;
      const sM = (mullion.min[2] + mullion.max[2]) / 2 - p.z; // 沿 z 走到窗梃所在的平面
      expect(shadedByOthers({ x: (mullion.min[0] + mullion.max[0]) / 2 - (L.x / L.z) * sM, y: 0, z: p.z })).toBe(true);
      const hits = discHits();
      const touched = hits.filter((h) => shadedByOthers(h.point)).length;
      expect(touched / hits.length, `${touched} of ${hits.length} disc points have a trim or a leaf box on their sun ray`).toBeLessThanOrEqual(0.15);
    });
  });
});

describe("sceneProbes on other layouts", () => {
  /** LAYOUT 的深拷贝，把某面墙的开口换掉。 */
  const withOpenings = (wallId: string, f: (os: Opening[]) => Opening[]): Layout => {
    const copy: Layout = structuredClone(LAYOUT);
    const w = copy.walls.find((x) => x.id === wallId)!;
    w.openings = f(w.openings);
    return copy;
  };

  test("does not depend on the order the openings are written in", () => {
    const shuffled = withOpenings("lib-s", (os) => [...os].reverse());
    const shuffled2: Layout = structuredClone(shuffled);
    const mid = shuffled2.walls.find((x) => x.id === "mid")!;
    mid.openings = [...mid.openings].reverse();
    expect(sceneProbes(shuffled2)).toEqual(sceneProbes(LAYOUT));
  });

  test("a mid wall without a door: a clear error naming midWall", () => {
    const noDoor = withOpenings("mid", (os) => os.filter((o) => o.kind !== "door"));
    expect(() => sceneProbes(noDoor)).toThrow(/cannot place midWall: wall "mid" has no door/);
  });

  test("no window counter, or a counter so low that its shadow band is too thin: a clear error naming counterShadow", () => {
    const noCounter: Layout = { ...structuredClone(LAYOUT), obstacles: LAYOUT.obstacles.filter((o) => o.id !== SHADOW_CASTER_ID) };
    expect(() => sceneProbes(noCounter)).toThrow(/cannot place counterShadow: the layout has no obstacle "counter-window"/);
    const low: Layout = structuredClone(LAYOUT);
    low.obstacles.find((o) => o.id === SHADOW_CASTER_ID)!.height = 0.3;
    expect(() => sceneProbes(low)).toThrow(/cannot place counterShadow: the floor band .* is only/);
  });
});

describe("sun on the reference objects above the floor", () => {
  test("the sphere is sunlit over its whole height: top and the sun-facing half, also moved 0.12 m in +-x and +-z", () => {
    const c = ref.sphere.center;
    const r = ref.sphere.radius;
    const pts: [string, P3][] = [["sphere top", { x: c.x, y: c.y + r, z: c.z }]];
    // 朝太阳那半球上的一圈点（N·L > 0.1），阴影只会从这一侧落上来
    for (let i = 0; i < 24; i++)
      for (const ny of [-0.6, 0, 0.6]) {
        const a = (i / 24) * 2 * Math.PI;
        const h = Math.sqrt(1 - ny * ny);
        const n = { x: h * Math.cos(a), y: ny, z: h * Math.sin(a) };
        if (dot(n, L) > 0.1) pts.push([`sphere n=(${n.x.toFixed(2)},${n.y},${n.z.toFixed(2)})`, { x: c.x + n.x * r, y: c.y + n.y * r, z: c.z + n.z * r }]);
      }
    for (const [name, p] of pts) {
      expect(sunlit(LAYOUT, p), name).toBe(true);
      for (const q of around(p, 0.12)) expect(sunlit(LAYOUT, q), `${name} moved to ${q.x.toFixed(2)},${q.z.toFixed(2)}`).toBe(true);
    }
  });

  test("the cube's top is crossed by the lintel's shadow (real, not a shadow-map artefact): its north part is shaded, its south part lit", () => {
    // 见 refPlacement 的说明：1 m 方块放不进让顶面整个受光、同时四个落地角也受光的位置。
    const k = ref.cube.center;
    const h = ref.cube.size / 2;
    const top = ref.cube.size + 0.001;
    expect(sunlit(LAYOUT, { x: k.x, y: top, z: k.z - h + 0.05 }), "north edge of the top").toBe(false);
    expect(sunlit(LAYOUT, { x: k.x, y: top, z: k.z + h - 0.05 }), "south edge of the top").toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// sea 机位的探针：干沙、远海
// ---------------------------------------------------------------------------------------------

describe("seaProbes (sea shot)", () => {
  const sp = seaProbes(LAYOUT);
  const cam: Pose = shotPose("sea", LAYOUT, buildNav(LAYOUT, { radius: 0.2, wallsOnly: true }));

  test.each(Object.entries(sp))("%s is on screen (inside the central 90 %) and in front of the camera", (name, p) => {
    const ndc = projectToFrame(cam, p);
    expect(ndc.depth, `${name} depth`).toBeGreaterThan(0.5);
    expect(Math.abs(ndc.x), `${name} ndc.x=${ndc.x.toFixed(3)}`).toBeLessThanOrEqual(0.9);
    expect(Math.abs(ndc.y), `${name} ndc.y=${ndc.y.toFixed(3)}`).toBeLessThanOrEqual(0.9);
  });

  test("sandDry's sightline is not blocked by the rail or any wall", () => {
    const v = { x: sp.sandDry.x - cam.pos.x, y: sp.sandDry.y - cam.pos.y, z: sp.sandDry.z - cam.pos.z };
    const total = Math.hypot(v.x, v.y, v.z);
    for (let s = 0; s <= total - 0.01; s += 0.01) {
      const q = { x: cam.pos.x + (v.x / total) * s, y: cam.pos.y + (v.y / total) * s, z: cam.pos.z + (v.z / total) * s };
      expect(shellSolidAt(LAYOUT, q), `the building is in the way at s=${s.toFixed(2)}`).toBe(false);
    }
  });

  test("sandDry is on the sand profile, in the dry band at least 0.3 m clear of the wettest sand ever", () => {
    expect(sp.sandDry.y).toBeCloseTo(beachHeight(sp.sandDry.z), 9);
    expect(sp.sandDry.z).toBeCloseTo(SHORE.apronZ + 0.9, 9);
    let wettest = Infinity;
    for (let t = 0; t < 400; t += 0.37) wettest = Math.min(wettest, wetEdgeZ(washAt(t)));
    expect(sp.sandDry.z, "dry probe is north of the wet edge").toBeLessThanOrEqual(wettest - 0.3);
  });

  test("seaFar is on the still water surface, in the plain-water gap between the horizon band and the first tone band, outside the sparkle field and the sun's glint cone", () => {
    expect(sp.seaFar.y).toBe(SEA_LEVEL);
    const toProbe = { x: sp.seaFar.x - cam.pos.x, z: sp.seaFar.z - cam.pos.z };
    const d = Math.hypot(toProbe.x, toProbe.z);
    // 俯角：相机在水面上 height 米高，到探针的水平距离 d
    expect(seaDepressionDeg(cam.pos.y - SEA_LEVEL, d)).toBeCloseTo(SEA_GAP_CENTER_DEG, 6);
    // 探针取样是 7 × 7 px（半高 3.5 px）；潮水涨落（±3.2 cm）让俯角晃动不到 0.05°：整块取样加上潮水都在平水段里
    const half = 3.5 * SEA_PX_DEG;
    for (const dy of [-0.032, 0.032]) {
      const dd = seaDepressionDeg(cam.pos.y - SEA_LEVEL - dy, d);
      expect(dd - half).toBeGreaterThan(SEA_FAR.gap[0]);
      expect(dd + half).toBeLessThan(SEA_FAR.gap[1]);
    }
    // 远海的内容只在离岸 fadeOff[1] 之外满强度；探针已在近岸水之外
    expect(sp.seaFar.z - SHORE.shorelineZ).toBeGreaterThan(SEA_FAR.fadeOff[1]);
    // 方位：离反光场中心 > 外缘半宽 + 3°，也在阳光反光扇形（cos 0.94）之外
    const az = Math.atan2(toProbe.x, toProbe.z);
    expect((Math.abs(az - SPARK_AZ) * 180) / Math.PI).toBeGreaterThan(SEA_FAR.sparkAz[1] + 3);
    const sun = Math.hypot(L.x, L.z);
    expect((toProbe.x / d) * (L.x / sun) + (toProbe.z / d) * (L.z / sun), "outside the glint cone (cos 0.94)").toBeLessThan(0.94);
  });

  test("a layout without a terrace is rejected", () => {
    expect(() => seaProbes({ ...LAYOUT, rooms: LAYOUT.rooms.filter((r) => r.id !== "terrace") })).toThrow(/terrace/);
  });
});
