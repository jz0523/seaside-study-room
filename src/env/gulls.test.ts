import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STILL_T } from "./clock";
import { GULLS, GULL_TRIANGLES, createGulls, gullsAt, writeGull } from "./gulls";
import { FLAT } from "./palette";
import { SHORE } from "../layout";

describe("gullsAt", () => {
  // 四圈多，每 0.1 s 一个样本
  const DT = 0.1;
  const frames = Array.from({ length: Math.ceil((4.3 * GULLS.period) / DT) }, (_, i) => gullsAt(i * DT));

  it("is a pure function of the environment time: four gulls, the same t gives the same poses", () => {
    expect(gullsAt(0)).toHaveLength(4);
    for (const t of [0, STILL_T, 33.3, 1000.7]) expect(gullsAt(t)).toEqual(gullsAt(t));
  });

  it("they stay between 6 and 16 m up (the flock's centre heaves between about 8.6 and 13.4) and always over the sea (z >= 20; the waterline is at 14)", () => {
    let lo = Infinity;
    let hi = -Infinity;
    let north = Infinity;
    for (const f of frames)
      for (const g of f) {
        lo = Math.min(lo, g.y);
        hi = Math.max(hi, g.y);
        north = Math.min(north, g.z);
      }
    expect(lo).toBeGreaterThanOrEqual(6);
    expect(hi).toBeLessThanOrEqual(16);
    expect(lo).toBeLessThan(9); // 起伏确实有幅度
    expect(hi).toBeGreaterThan(13);
    expect(north).toBeGreaterThanOrEqual(20);
    expect(north - SHORE.shorelineZ).toBeGreaterThan(10);
  });

  it("no two gulls ever come within 1 m of each other", () => {
    let nearest = Infinity;
    for (const f of frames)
      for (let i = 0; i < f.length; i++)
        for (let j = i + 1; j < f.length; j++) nearest = Math.min(nearest, Math.hypot(f[i]!.x - f[j]!.x, f[i]!.y - f[j]!.y, f[i]!.z - f[j]!.z));
    expect(nearest).toBeGreaterThanOrEqual(1);
  });

  it("the flock circles the ellipse once per period, flying along its tangent, at a gull's pace", () => {
    const [a, b] = [gullsAt(5)[0]!, gullsAt(5 + GULLS.period)[0]!];
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.8); // 只差各自的小幅游移
    let fastest = 0;
    for (let i = 1; i < frames.length; i++) {
      const [p, q] = [frames[i - 1]![0]!, frames[i]![0]!];
      const v = Math.hypot(q.x - p.x, q.z - p.z) / DT;
      fastest = Math.max(fastest, v);
      // 朝向与实际的前进方向相差不到 30°（朝向带一点左右摆，位置带各自的小幅游移）
      const heading = Math.atan2(q.x - p.x, q.z - p.z);
      expect(Math.abs(Math.atan2(Math.sin(q.yaw - heading), Math.cos(q.yaw - heading)))).toBeLessThan(0.52);
    }
    expect(fastest).toBeLessThan(4); // 椭圆最快处 2π × 40 / 90 ≈ 2.8 m/s
    expect(fastest).toBeGreaterThan(2);
  });

  it("wings beat at 3 Hz and hold slightly raised for 2 s of every 6: the flap angle is continuous and never beyond the beat amplitude", () => {
    const f = Array.from({ length: 6000 }, (_, i) => gullsAt(i * 0.002)[0]!.flap);
    let step = 0;
    for (let i = 1; i < f.length; i++) step = Math.max(step, Math.abs(f[i]! - f[i - 1]!));
    expect(step).toBeLessThan(0.03); // 2 ms 里最多变 0.6 × 2π × 3 × 0.002 ≈ 0.023
    expect(Math.max(...f)).toBeLessThanOrEqual(GULLS.flapAngle + 1e-9);
    expect(Math.min(...f)).toBeGreaterThanOrEqual(-GULLS.flapAngle - 1e-9);
    // 滑翔的那 2 s 中段：翅膀定在 glideAngle
    const still = f.filter((v) => Math.abs(v - GULLS.glideAngle) < 1e-9).length * 0.002;
    expect(still).toBeGreaterThan(2 * (GULLS.glide - 0.7));
    expect(still).toBeLessThan(2 * GULLS.glide + 0.1);
    // 过零的次数 ≈ 拍翅的秒数 × 3 Hz × 2
    let zeros = 0;
    for (let i = 1; i < f.length; i++) if (f[i - 1]! < 0 !== f[i]! < 0) zeros++;
    expect(zeros).toBeGreaterThan(2 * (GULLS.cycle - GULLS.glide - 1) * GULLS.flapHz * 2 - 4);
  });

  it("at the screenshot time the flock is on the near, eastern side of the ellipse, low in its heave", () => {
    const c = gullsAt(STILL_T)[0]!;
    expect(c.x).toBeGreaterThan(22);
    expect(c.x).toBeLessThan(32);
    expect(c.z).toBeLessThan(GULLS.centre.z - GULLS.b * 0.8);
    expect(c.y).toBeLessThan(GULLS.height - GULLS.heave * 0.8);
  });
});

describe("gull mesh", () => {
  it("writeGull: 4 triangles spanning GULLS.span when the wings are level-ish, symmetric about the body, turned by yaw", () => {
    const out = new Float32Array(GULL_TRIANGLES * 9);
    writeGull(out, 0, { x: 10, y: 5, z: 20, yaw: 0, flap: 0 });
    const xs = Array.from({ length: 12 }, (_, i) => out[i * 3]! - 10);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(GULLS.span * 0.95);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(GULLS.span + 1e-6);
    expect(Math.max(...xs)).toBeCloseTo(-Math.min(...xs), 6);
    // yaw π / 2：翼展转到 z 方向
    writeGull(out, 0, { x: 10, y: 5, z: 20, yaw: Math.PI / 2, flap: 0 });
    const zs = Array.from({ length: 12 }, (_, i) => out[i * 3 + 2]! - 20);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(GULLS.span * 0.95);
    // 翅膀上扬时肘比身体高，翼尖比肘低一些（M 形）
    writeGull(out, 0, { x: 0, y: 0, z: 0, yaw: 0, flap: 0.5 });
    const elbowY = out[2 * 3 + 1]!;
    const tipY = out[5 * 3 + 1]!;
    expect(elbowY).toBeGreaterThan(0.1);
    expect(tipY).toBeLessThan(elbowY);
  });

  it("createGulls: one mesh, 16 triangles, unlit vertex colours (white with grey wing tips), double-sided, no shadow, never picked, a fixed bounding sphere over the whole flight", () => {
    const g = createGulls();
    const pos = g.mesh.geometry.getAttribute("position");
    expect(pos.count).toBe(4 * GULL_TRIANGLES * 3);
    const mat = g.mesh.material as THREE.MeshBasicMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(mat.vertexColors).toBe(true);
    expect(mat.side).toBe(THREE.DoubleSide);
    expect(g.mesh.castShadow).toBe(false);
    const col = g.mesh.geometry.getAttribute("color");
    const hexes = new Set(Array.from({ length: col.count }, (_, i) => new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHex()));
    expect([...hexes].sort()).toEqual([FLAT.gull, FLAT.gullTip].sort());
    const hits: THREE.Intersection[] = [];
    g.mesh.raycast(new THREE.Raycaster(), hits);
    expect(hits).toEqual([]);
    // 顶点跟着 gullsAt 走，全程都在包围球里
    const sphere = g.mesh.geometry.boundingSphere!;
    const v = new THREE.Vector3();
    for (const t of [0, STILL_T, 20, 45, 70]) {
      g.update(t);
      const first = gullsAt(t)[0]!;
      expect(pos.getY(0)).toBeCloseTo(first.y, 5);
      for (let i = 0; i < pos.count; i++) expect(sphere.containsPoint(v.fromBufferAttribute(pos, i))).toBe(true);
    }
  });
});
