import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import type { V3 } from "../camera/math";
import { LIGHT, buildingBounds, createLights, fitSunShadow, type Aabb } from "./lights";
import { sunDir } from "./sun";

const bounds = buildingBounds(LAYOUT);

const corners = (b: Aabb): V3[] =>
  [b.min.x, b.max.x].flatMap((x) => [b.min.y, b.max.y].flatMap((y) => [b.min.z, b.max.z].map((z) => ({ x, y, z }))));

/** 用 three.js 自己的 OrthographicCamera + lookAt 复现拟合结果，返回各角在相机空间里的坐标（x、y、沿视线的深度）。 */
function viewCoords(fit: ReturnType<typeof fitSunShadow>, pts: V3[]) {
  const cam = new THREE.OrthographicCamera(fit.left, fit.right, fit.top, fit.bottom, fit.near, fit.far);
  cam.up.set(fit.up.x, fit.up.y, fit.up.z);
  cam.position.set(fit.position.x, fit.position.y, fit.position.z);
  cam.lookAt(fit.target.x, fit.target.y, fit.target.z);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return pts.map((p) => {
    const v = new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(cam.matrixWorldInverse);
    const ndc = new THREE.Vector3(p.x, p.y, p.z).project(cam);
    return { x: v.x, y: v.y, depth: -v.z, ndc };
  });
}

const range = (a: number[]) => Math.max(...a) - Math.min(...a);

describe("buildingBounds", () => {
  test("covers every room and every wall of the layout (x 0-23, z 0-10, up to the 3.8 m slab top), plus half a wall thickness", () => {
    expect(bounds.min.x).toBeCloseTo(-0.1, 9);
    expect(bounds.min.y).toBe(0);
    expect(bounds.min.z).toBeCloseTo(-0.1, 9);
    expect(bounds.max.x).toBeCloseTo(23.1, 9);
    expect(bounds.max.y).toBeCloseTo(3.8, 9);
    expect(bounds.max.z).toBeCloseTo(10.1, 9);
  });
});

describe("fitSunShadow", () => {
  const MARGIN = 0.1; // 每个角离视锥各面至少这么远（m）
  const suns: [string, V3][] = [
    ["the scene's sun", sunDir()],
    ["low western sun", { x: -0.8, y: 0.3, z: 0.2 }],
    ["overhead sun", { x: 0, y: 1, z: 0 }],
    ["sun exactly along +x", { x: 1, y: 0, z: 0 }],
  ];

  /** 每个轴：视锥比八个角实际占的范围多出多少（m）。 */
  function slack(toSun: V3) {
    const fit = fitSunShadow(bounds, toSun);
    const v = viewCoords(fit, corners(bounds));
    const need = { x: range(v.map((c) => c.x)), y: range(v.map((c) => c.y)), depth: range(v.map((c) => c.depth)) };
    const have = { x: fit.right - fit.left, y: fit.top - fit.bottom, depth: fit.far - fit.near };
    return { need, have };
  }

  test.each(suns)("%s: all eight corners are inside the frustum with a margin", (_, toSun) => {
    const fit = fitSunShadow(bounds, toSun);
    const v = viewCoords(fit, corners(bounds));
    for (const [i, c] of v.entries()) {
      const at = `corner ${i} view (${c.x.toFixed(3)}, ${c.y.toFixed(3)}, depth ${c.depth.toFixed(3)})`;
      expect(c.x, at).toBeGreaterThanOrEqual(fit.left + MARGIN);
      expect(c.x, at).toBeLessThanOrEqual(fit.right - MARGIN);
      expect(c.y, at).toBeGreaterThanOrEqual(fit.bottom + MARGIN);
      expect(c.y, at).toBeLessThanOrEqual(fit.top - MARGIN);
      expect(c.depth, at).toBeGreaterThanOrEqual(fit.near + MARGIN);
      expect(c.depth, at).toBeLessThanOrEqual(fit.far - MARGIN);
      for (const k of ["x", "y", "z"] as const) expect(Math.abs(c.ndc[k]), `${at} ndc.${k}`).toBeLessThan(1);
    }
  });

  test("for the scene's sun the frustum is at most 10 % larger than the building on every axis", () => {
    const { need, have } = slack(sunDir());
    for (const k of ["x", "y", "depth"] as const) expect(have[k] / need[k], `${k}: ${have[k].toFixed(2)} m for ${need[k].toFixed(2)} m`).toBeLessThanOrEqual(1.1);
  });

  test.each(suns)("%s: the slack is only the fixed margins (under 0.7 m per axis), however thin the projection", (_, toSun) => {
    const { need, have } = slack(toSun);
    for (const k of ["x", "y", "depth"] as const) expect(have[k] - need[k], k).toBeLessThan(0.7);
  });

  test.each(suns)("%s: the light looks along the sun direction, near is positive", (_, toSun) => {
    const fit = fitSunShadow(bounds, toSun);
    const d = { x: fit.position.x - fit.target.x, y: fit.position.y - fit.target.y, z: fit.position.z - fit.target.z };
    const l = Math.hypot(d.x, d.y, d.z);
    const s = Math.hypot(toSun.x, toSun.y, toSun.z);
    expect((d.x * toSun.x + d.y * toSun.y + d.z * toSun.z) / (l * s)).toBeCloseTo(1, 9);
    expect(fit.near).toBeGreaterThan(0);
    expect(fit.far).toBeGreaterThan(fit.near);
  });

  test("square texels, long side 4096, short side a multiple of 16", () => {
    const fit = fitSunShadow(bounds, sunDir());
    const { width, height } = fit.mapSize;
    expect(Math.max(width, height)).toBe(4096);
    expect(Math.min(width, height) % 16).toBe(0);
    expect((fit.right - fit.left) / width).toBeCloseTo(fit.texel, 9);
    expect((fit.top - fit.bottom) / height).toBeCloseTo(fit.texel, 9);
    expect(fit.texel).toBeLessThan(0.0075); // 约 6 mm；改之前是 ±14.5 m 的正方形配 2048，约 14 mm
  });

  test("a smaller GPU limit (maxMapSize 2048) gives a 2048-long map, square texels, and texels twice as large", () => {
    const big = fitSunShadow(bounds, sunDir());
    const fit = fitSunShadow(bounds, sunDir(), { maxMapSize: 2048 });
    const { width, height } = fit.mapSize;
    expect(Math.max(width, height)).toBe(2048);
    expect(Math.min(width, height) % 16).toBe(0);
    expect((fit.right - fit.left) / width).toBeCloseTo(fit.texel, 9);
    expect((fit.top - fit.bottom) / height).toBeCloseTo(fit.texel, 9);
    expect(fit.texel / big.texel).toBeCloseTo(2, 9);
    expect(() => fitSunShadow(bounds, sunDir(), { maxMapSize: 0 })).toThrow("maxMapSize");
  });

  test("edges along world x (sills, lintels, the window counter) run along the shadow map's texel rows", () => {
    const fit = fitSunShadow(bounds, sunDir());
    const [a, b] = viewCoords(fit, [
      { x: 2, y: 0.9, z: 9.9 },
      { x: 12, y: 0.9, z: 9.9 },
    ]);
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(1e-9);
    expect(Math.abs(a!.x - b!.x)).toBeGreaterThan(9);
  });
});

describe("createLights", () => {
  test("three.js's own shadow matrix maps every building corner into the shadow map with the fitted size", () => {
    const scene = new THREE.Scene();
    const lights = createLights(scene, bounds);
    scene.updateMatrixWorld(true);
    lights.sun.shadow.updateMatrices(lights.sun);
    for (const c of corners(bounds)) {
      const p = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(lights.sun.shadow.matrix);
      for (const k of ["x", "y", "z"] as const) {
        expect(p[k], `corner ${JSON.stringify(c)} shadow coord ${k}`).toBeGreaterThan(0);
        expect(p[k], `corner ${JSON.stringify(c)} shadow coord ${k}`).toBeLessThan(1);
      }
    }
    const fit = fitSunShadow(bounds, sunDir());
    expect(lights.sun.shadow.mapSize.x).toBe(fit.mapSize.width);
    expect(lights.sun.shadow.mapSize.y).toBe(fit.mapSize.height);
  });

  /** 太阳阴影偏移换算回米（沿光线）。 */
  const biasMetres = (l: ReturnType<typeof createLights>) => l.sun.shadow.bias * (l.sun.shadow.camera.far - l.sun.shadow.camera.near);

  test("shadow bias leans to shadow and covers the PCF footprint: at least 2 texels x depth slope 1.1; normalBias 0, radius 1", () => {
    // 墙与天花板交线的漏光要靠它压住：取样圈约 2 个像素，天花板底面沿光线的深度坡度约 1.1（见 lights.ts）。
    const lights = createLights(new THREE.Scene(), bounds);
    const fit = fitSunShadow(bounds, sunDir());
    expect(lights.sun.shadow.camera.far - lights.sun.shadow.camera.near).toBeCloseTo(fit.far - fit.near, 9);
    const b = biasMetres(lights);
    expect(b).toBeGreaterThan(0);
    expect(b).toBeGreaterThanOrEqual(2 * 1.1 * fit.texel);
    expect(b).toBeLessThan(0.02); // 再大，阳光下的薄物体和凸棱暗边就明显了（见 lights.ts 的规则）
    expect(lights.sun.shadow.normalBias).toBe(0);
    expect(lights.sun.shadow.radius).toBe(1);
  });

  test("with a 2048 map the bias in metres doubles with the texel, and the map follows maxMapSize", () => {
    const big = createLights(new THREE.Scene(), bounds);
    const small = createLights(new THREE.Scene(), bounds, { maxMapSize: 2048 });
    expect(Math.max(small.sun.shadow.mapSize.x, small.sun.shadow.mapSize.y)).toBe(2048);
    expect(biasMetres(small) / biasMetres(big)).toBeCloseTo(2, 9);
    expect(biasMetres(small)).toBeGreaterThanOrEqual(2 * 1.1 * fitSunShadow(bounds, sunDir(), { maxMapSize: 2048 }).texel);
  });

  test("exactly three lights, named sun / hemi / fill; only the sun casts shadows; scale(k) is relative to the base value", () => {
    const scene = new THREE.Scene();
    const lights = createLights(scene, bounds);
    const all = scene.children.filter((o): o is THREE.Light => (o as THREE.Light).isLight === true);
    expect(all.map((l) => l.name).sort()).toEqual(["fill", "hemi", "sun"]);
    expect(all.filter((l) => l.castShadow).map((l) => l.name)).toEqual(["sun"]);
    const base = lights.hemi.intensity;
    lights.scale("hemi", 0);
    expect(lights.hemi.intensity).toBe(0);
    lights.scale("hemi", 1);
    expect(lights.hemi.intensity).toBe(base);
  });
});

describe("locked lighting (M1)", () => {
  // 改动下面任何一个数之前：必须重跑 npm run gate、在 tools/gate.json 的 changelog 里加一条、并重新看一遍 shots。
  // gate 的区间只是目标范围，不是锁；这个测试才是锁。
  test("intensities, colours and the fill direction are exactly the locked values", () => {
    expect(LIGHT).toEqual({ sun: 1.5, hemi: 1.9, fill: 0.3 });
    const l = createLights(new THREE.Scene(), bounds);
    expect(l.sun.intensity).toBe(1.5);
    expect(l.hemi.intensity).toBe(1.9);
    expect(l.fill.intensity).toBe(0.3);
    expect(l.sun.color.getHex()).toBe(0xfff1d6);
    expect(l.hemi.color.getHex()).toBe(0xfffcf0);
    expect(l.hemi.groundColor.getHex()).toBe(0xfff6e6);
    expect(l.fill.color.getHex()).toBe(0xfff4e0);
    // 补光从西北上方来：位置 − 目标 = (−20, 30, −20)
    const d = l.fill.position.clone().sub(l.fill.target.position);
    expect([d.x, d.y, d.z]).toEqual([-20, 30, -20]);
  });
});
