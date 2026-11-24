import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import type { V3 } from "../camera/math";
import { shellSolidAt, sunDir, sunlit } from "../env/sun";
import { projectToFrame, refPlacement, sphereProbes } from "./probes";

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
    test.each([45, 60, 90, 120, 140])(`camera %i deg from the sun (sun ${JSON.stringify(sun)})`, (deg) => {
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

    test.each([10, 170, 0, 180])(`throws for a camera %i deg from the sun (sun ${JSON.stringify(sun)})`, (deg) => {
      expect(() => sphereProbes(centre, radius, camAt(l, deg), sun)).toThrow("camera is too close to the sun axis for sphere probes");
    });
  }
});
