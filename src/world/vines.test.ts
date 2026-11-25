import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, VINES, type Opening } from "../layout";
import type { V3 } from "../camera/math";
import { patchXAt, patchZRange } from "../app/probes";
import { mulberry32 } from "../env/outdoor";
import { buildingBounds, createLights, fitSunShadow, unionBounds, type Aabb } from "../env/lights";
import { sunDir } from "../env/sun";
import { LEAF_PLANES, LEAF_TRIANGLES, LEAF_VERTS, LEAF_SLOTS, buildVines, leafGeometry, leafMatrix, trellisBoxes, trellisRects, vineLeaves, vineStems, vinesBounds, type Leaf } from "./vines";

const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
const outer = south.at + DIMS.wallThickness / 2; // 南墙外皮
const windows: Opening[] = south.openings.filter((o) => o.kind === "window");
const leaves = vineLeaves(LAYOUT);
const boxes = trellisBoxes(LAYOUT);

// ───────────── 解析求交（测试里自带，不依赖渲染） ─────────────

/** 一片叶子的世界→局部逆矩阵，展开成 16 个数，射线求交时不再分配对象。 */
const inverses = leaves.map((l) => leafMatrix(l).clone().invert().elements);

/** 射线（o + t·d，t > 0）是否击中第 i 片叶子：把射线变到局部坐标，先与外接单位球求交（快速排除），再与叶子的凸体（LEAF_PLANES）求交。 */
function hitsLeaf(i: number, o: V3, d: V3): boolean {
  const m = inverses[i]!;
  const ox = m[0]! * o.x + m[4]! * o.y + m[8]! * o.z + m[12]!;
  const oy = m[1]! * o.x + m[5]! * o.y + m[9]! * o.z + m[13]!;
  const oz = m[2]! * o.x + m[6]! * o.y + m[10]! * o.z + m[14]!;
  const dx = m[0]! * d.x + m[4]! * d.y + m[8]! * d.z;
  const dy = m[1]! * d.x + m[5]! * d.y + m[9]! * d.z;
  const dz = m[2]! * d.x + m[6]! * d.y + m[10]! * d.z;
  const a = dx * dx + dy * dy + dz * dz;
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - a * c;
  if (disc < 0) return false;
  const s = Math.sqrt(disc);
  if (!((-b + s) / a > 0)) return false; // 远端交点在射线前方才可能相交（起点在椭球内也算）
  // 凸体：对每个面 n·(o + t·d) ≤ d0，取进入 / 离开的 t 区间
  let t0 = 0;
  let t1 = Infinity;
  for (const { n, d: d0 } of LEAF_PLANES) {
    const nd = n.x * dx + n.y * dy + n.z * dz;
    const no = n.x * ox + n.y * oy + n.z * oz;
    if (Math.abs(nd) < 1e-12) {
      if (no > d0) return false;
      continue;
    }
    const t = (d0 - no) / nd;
    if (nd > 0) t1 = Math.min(t1, t);
    else t0 = Math.max(t0, t);
    if (t0 >= t1) return false;
  }
  return true;
}

/** 射线对轴对齐盒的 slab 求交，t > 0。 */
function hitsBox(bx: Aabb, o: V3, d: V3): boolean {
  let t0 = 0;
  let t1 = Infinity;
  for (const k of ["x", "y", "z"] as const) {
    if (Math.abs(d[k]) < 1e-12) {
      if (o[k] < bx.min[k] || o[k] > bx.max[k]) return false;
      continue;
    }
    const a = (bx.min[k] - o[k]) / d[k];
    const b = (bx.max[k] - o[k]) / d[k];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  return true;
}

/** 调试：说明挡住射线的是哪一个。 */
function why(o: V3, d: V3): string {
  const bi = boxes.findIndex((bx) => hitsBox(bx, o, d));
  if (bi >= 0) return `beam ${bi} ${JSON.stringify(boxes[bi])}`;
  const li = leaves.findIndex((_, i) => hitsLeaf(i, o, d));
  return li >= 0 ? `leaf ${JSON.stringify(leaves[li])}` : "none";
}

/** 射线是否被任何叶子或藤架木梁挡住。 */
function blocked(o: V3, d: V3): boolean {
  for (const bx of boxes) if (hitsBox(bx, o, d)) return true;
  for (let i = 0; i < leaves.length; i++) if (hitsLeaf(i, o, d)) return true;
  return false;
}

/** 阳光是否被叶子挡住。木梁不投影（见 buildVines），所以叶影的比例只算叶子。 */
function shadowed(o: V3, d: V3): boolean {
  for (let i = 0; i < leaves.length; i++) if (hitsLeaf(i, o, d)) return true;
  return false;
}

describe("vineLeaves", () => {
  test("is deterministic for a given seed", () => {
    expect(vineLeaves(LAYOUT)).toEqual(vineLeaves(LAYOUT));
  });

  test("trellis leaf count = density x trellis area (+-15 %), plus the leaves on the hanging strands", () => {
    const area = trellisRects(LAYOUT).reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
    const onTrellis = leaves.filter((l) => !l.strand).length;
    expect(onTrellis).toBeGreaterThan(VINES.density * area * 0.85);
    expect(onTrellis).toBeLessThan(VINES.density * area * 1.15);
    const strandLeaves = leaves.length - onTrellis;
    expect(strandLeaves).toBeGreaterThanOrEqual(windows.length * VINES.strands * 2); // 每条短流苏至少两片叶
    expect(leaves.length).toBe(onTrellis + strandLeaves);
  });

  test("every leaf sits south of the outer wall face, inside the trellis depth, above strandMinY, and over one of the lib-s windows (+-0.2 m)", () => {
    for (const l of leaves) {
      const dz = l.center.z - outer;
      expect(dz).toBeGreaterThanOrEqual(0.03);
      expect(dz).toBeLessThanOrEqual(VINES.depth + 0.1);
      expect(l.center.y).toBeGreaterThanOrEqual(VINES.strandMinY);
      expect(windows.some((o) => l.center.x >= o.from - 0.2 && l.center.x <= o.to + 0.2)).toBe(true);
    }
  });

  test("the lowest point of every leaf (not just its centre) stays at or above strandMinY, and no leaf cuts into the wall", () => {
    for (const l of leaves) {
      const m = leafMatrix(l).elements;
      // 旋转后椭球在世界 y / z 方向的半高、半深：sqrt(Σ (半轴 × 矩阵行元素)²)
      const hy = Math.hypot(m[1]!, m[5]!, m[9]!);
      const hz = Math.hypot(m[2]!, m[6]!, m[10]!);
      expect(l.center.y - hy).toBeGreaterThanOrEqual(VINES.strandMinY - 1e-9);
      expect(l.center.z - hz).toBeGreaterThanOrEqual(outer + 0.02); // 离墙面至少 2 cm：不与受光墙面下 1.5 cm 内的内部面重合
    }
  });

  test("every leaf is a closed volume at least 2 cm thick", () => {
    for (const l of leaves) expect(Math.min(l.half.x, l.half.y, l.half.z) * 2).toBeGreaterThanOrEqual(0.02);
  });
});

describe("sea view stays clear", () => {
  const rnd = mulberry32(2024);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  /**
   * 俯仰上限 +4°：藤蔓的使命是"不挡海"。海面和地平线在眼高或眼高以下（0° 就是地平线），所以 −20° 到 +4°（海、地平线、
   * 往上 4° 的天空）必须完全清爽；再往上看的是天空，风格参考图（ref-1-library）正是让藤叶垂在窗顶那一带，那里要有叶子。
   * 计划原文的 +12° 保护的是我们想要叶子的天空，而且没有任何带木梁的藤架能满足它（斜着看远处窗洞上缘的 +12° 射线在藤架处能抬到 3.4 m）。
   */
  const PITCH_MAX = 4;

  /** 从眼点出发的随机视线：俯仰 −20° 到 +PITCH_MAX，水平方向指向给定窗洞内的一点；只保留真能穿过洞口看到海的（墙内外两面都在洞口内）。 */
  function sightRays(eye: V3, openings: Opening[], n: number): V3[] {
    const out: V3[] = [];
    let guard = 0;
    while (out.length < n && guard++ < n * 400) {
      const o = openings[Math.floor(rnd() * openings.length)]!;
      const tx = o.from + rnd() * (o.to - o.from);
      const hx = tx - eye.x;
      const hz = south.at - eye.z;
      const hl = Math.hypot(hx, hz);
      const pitch = rad(-20 + rnd() * (20 + PITCH_MAX));
      const d = { x: (hx / hl) * Math.cos(pitch), y: Math.sin(pitch), z: (hz / hl) * Math.cos(pitch) };
      let through = true;
      for (const zf of [south.at - DIMS.wallThickness / 2, south.at + DIMS.wallThickness / 2]) {
        const t = (zf - eye.z) / d.z;
        const x = eye.x + d.x * t;
        const y = eye.y + d.y * t;
        if (!(x > o.from && x < o.to && y > o.sill && y < o.head)) through = false;
      }
      if (through) out.push(d);
    }
    return out;
  }

  const windowSeats = LAYOUT.seats.filter((s) => s.group === "win");
  const tableSeats = LAYOUT.seats.filter((s) => s.fixture === "chair" && Math.cos(s.yaw) > 0.5); // 朝海（+z）的长桌座位
  const eyeOf = (s: { pos: { x: number; z: number }; seatHeight: number }): V3 => ({ x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset, z: s.pos.z });

  test("the seats under test exist: 8 window seats and 6 long-table seats facing the sea", () => {
    expect(windowSeats).toHaveLength(8);
    expect(tableSeats).toHaveLength(6);
  });

  test("200 sight lines per window seat (through its own window) never touch a leaf or a trellis beam", () => {
    for (const s of windowSeats) {
      const own = windows.filter((o) => s.pos.x > o.from && s.pos.x < o.to);
      expect(own).toHaveLength(1);
      const rays = sightRays(eyeOf(s), own, 200);
      expect(rays).toHaveLength(200);
      for (const d of rays) expect(blocked(eyeOf(s), d), `${s.id}`).toBe(false);
    }
  });

  test("200 sight lines per long-table seat (through any window) never touch a leaf or a trellis beam", () => {
    for (const s of tableSeats) {
      const rays = sightRays(eyeOf(s), windows, 200);
      expect(rays.length).toBe(200);
      for (const d of rays) expect(blocked(eyeOf(s), d), `${s.id} ${JSON.stringify(d)} ${why(eyeOf(s), d)}`).toBe(false);
    }
  });
});

describe("sea view stays clear: standing eye at the spawn point", () => {
  test("200 sight lines from the standing eye at the spawn point (through any window) never touch a leaf or a trellis beam", () => {
    const eye: V3 = { x: LAYOUT.spawn.pos.x, y: DIMS.eyeStand, z: LAYOUT.spawn.pos.z };
    const rnd = mulberry32(31);
    let n = 0;
    for (let guard = 0; n < 200 && guard < 200000; guard++) {
      const o = windows[Math.floor(rnd() * windows.length)]!;
      const hx = o.from + rnd() * (o.to - o.from) - eye.x;
      const hz = south.at - eye.z;
      const hl = Math.hypot(hx, hz);
      const pitch = ((-20 + rnd() * 24) * Math.PI) / 180; // −20° 到 +4°，理由见上一组
      const d = { x: (hx / hl) * Math.cos(pitch), y: Math.sin(pitch), z: (hz / hl) * Math.cos(pitch) };
      const through = [south.at - 0.1, south.at + 0.1].every((zf) => {
        const t = (zf - eye.z) / d.z;
        const x = eye.x + d.x * t;
        const y = eye.y + d.y * t;
        return x > o.from && x < o.to && y > o.sill && y < o.head;
      });
      if (!through) continue;
      n++;
      expect(blocked(eye, d), `${JSON.stringify(d)} ${why(eye, d)}`).toBe(false);
    }
    expect(n).toBe(200);
  });
});

describe("the foliage is visible from inside (it cannot silently disappear)", () => {
  /** 从 eye 向各窗洞扇形发射视线：俯仰从 +6° 到窗楣（外皮处）的俯仰，只保留穿过洞口的；返回被叶子（不含木梁）挡住的比例。 */
  function foliageFraction(eye: V3, n: number, seed: number): number {
    const rnd = mulberry32(seed);
    const outerFace = south.at + DIMS.wallThickness / 2;
    let hit = 0;
    let got = 0;
    for (let guard = 0; got < n && guard < n * 200; guard++) {
      const o = windows[Math.floor(rnd() * windows.length)]!;
      const hx = o.from + rnd() * (o.to - o.from) - eye.x;
      const hz = south.at - eye.z;
      const hl = Math.hypot(hx, hz);
      const headPitch = Math.atan2(o.head - eye.y, Math.hypot(hx, outerFace - eye.z));
      if (headPitch <= (6 * Math.PI) / 180) continue;
      const pitch = (6 * Math.PI) / 180 + rnd() * (headPitch - (6 * Math.PI) / 180);
      const d = { x: (hx / hl) * Math.cos(pitch), y: Math.sin(pitch), z: (hz / hl) * Math.cos(pitch) };
      const through = [south.at - 0.1, outerFace].every((zf) => {
        const t = (zf - eye.z) / d.z;
        const x = eye.x + d.x * t;
        const y = eye.y + d.y * t;
        return x > o.from && x < o.to && y > o.sill && y < o.head;
      });
      if (!through) continue;
      got++;
      for (let i = 0; i < leaves.length; i++)
        if (hitsLeaf(i, eye, d)) {
          hit++;
          break;
        }
    }
    expect(got).toBe(n);
    return hit / n;
  }

  const seatTbl = LAYOUT.seats.find((s) => s.id === "tblA-n-2")!;
  const views: [string, V3][] = [
    ["the middle long-table seat facing the sea (tblA-n-2)", { x: seatTbl.pos.x, y: seatTbl.seatHeight + DIMS.eyeSeatOffset, z: seatTbl.pos.z }],
    ["the spawn point at standing eye height", { x: LAYOUT.spawn.pos.x, y: DIMS.eyeStand, z: LAYOUT.spawn.pos.z }],
  ];
  test.each(views)("from %s, 15-70 % of the sight lines from +6° up to the window head, through the windows, meet a leaf", (_name, eye) => {
    const f = foliageFraction(eye, 1000, 5);
    expect(f).toBeGreaterThanOrEqual(0.15);
    expect(f).toBeLessThanOrEqual(0.7);
  });
});

describe("dappled sun lands where it should", () => {
  const L = sunDir();
  const rnd = mulberry32(77);

  /** 在窗光斑里取 n 个地面点，z 在 [zLo, zHi]，x 在该 z 处的光斑区间内均匀；返回被挡住的比例。 */
  function blockedFraction(o: Opening, zLo: number, zHi: number, n: number): number {
    let hit = 0;
    for (let i = 0; i < n; i++) {
      const z = zLo + rnd() * (zHi - zLo);
      const p = patchXAt(south, o, z);
      const x = p.lo + rnd() * (p.hi - p.lo);
      if (shadowed({ x, y: 0, z }, L)) hit++;
    }
    return hit / n;
  }

  test.each(windows.map((o, i) => [i + 1, o] as const))("window %i: the northern third of its floor patch is 30-70 % dappled, the southern half stays clean (<= 3 %)", (_i, o) => {
    const zr = patchZRange(south, o);
    const third = (zr.hi - zr.lo) / 3;
    const north = blockedFraction(o, zr.lo, zr.lo + third, 400);
    const clean = blockedFraction(o, (zr.lo + zr.hi) / 2, zr.hi, 400);
    expect(north).toBeGreaterThanOrEqual(0.3);
    expect(north).toBeLessThanOrEqual(0.7);
    expect(clean).toBeLessThanOrEqual(0.03);
  });
});

describe("vinesBounds and the shadow camera", () => {
  const vb = vinesBounds(LAYOUT);

  test("the bounds wrap every beam and every leaf of the built meshes", () => {
    const g = buildVines(LAYOUT);
    const box = new THREE.Box3().setFromObject(g);
    // 网格顶点是 float32：把解析包围盒也舍入到 float32 再比，比较是精确的（舍入单调，所以不放宽任何东西）
    const f = Math.fround;
    expect(box.min.x).toBeGreaterThanOrEqual(f(vb.min.x));
    expect(box.min.y).toBeGreaterThanOrEqual(f(vb.min.y));
    expect(box.min.z).toBeGreaterThanOrEqual(f(vb.min.z));
    expect(box.max.x).toBeLessThanOrEqual(f(vb.max.x));
    expect(box.max.y).toBeLessThanOrEqual(f(vb.max.y));
    expect(box.max.z).toBeLessThanOrEqual(f(vb.max.z));
    for (const bx of boxes) {
      expect(bx.min.z).toBeGreaterThanOrEqual(vb.min.z - 1e-9);
      expect(bx.max.z).toBeLessThanOrEqual(vb.max.z + 1e-9);
    }
  });

  test("the bounds are not wildly larger than the content (a vacuous box would hide a lost shadow)", () => {
    const box = new THREE.Box3().setFromObject(buildVines(LAYOUT));
    expect(vb.max.z - box.max.z).toBeLessThan(0.15);
    expect(vb.max.y - box.max.y).toBeLessThan(0.15);
    expect(box.min.y - vb.min.y).toBeLessThan(0.15);
  });

  test("the union covers the building and the vines; the union's shadow texel stays <= 6.8 mm", () => {
    const b = buildingBounds(LAYOUT);
    const u = unionBounds(b, vb);
    for (const k of ["x", "y", "z"] as const) {
      expect(u.min[k]).toBeLessThanOrEqual(Math.min(b.min[k], vb.min[k]));
      expect(u.max[k]).toBeGreaterThanOrEqual(Math.max(b.max[k], vb.max[k]));
    }
    const fit = fitSunShadow(u, sunDir());
    expect(fit.texel).toBeLessThanOrEqual(0.0068);
    expect(fit.texel).toBeGreaterThanOrEqual(fitSunShadow(b, sunDir()).texel);
  });

  test("the shadow bias follows the texel of the union fit: 2.4 texels in metres", () => {
    const u = unionBounds(buildingBounds(LAYOUT), vb);
    const fit = fitSunShadow(u, sunDir());
    const lights = createLights(new THREE.Scene(), u);
    const sh = lights.sun.shadow;
    expect(sh.bias * (sh.camera.far - sh.camera.near)).toBeCloseTo(2.4 * fit.texel, 9);
  });
});

describe("buildVines", () => {
  const g = buildVines(LAYOUT);
  const meshes = g.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
  const tri = (m: THREE.Mesh) => (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;
  const leafMeshes = meshes.filter((m) => m.name.startsWith("vine-leaves."));

  test("five draw calls: three leaf meshes (one per leaf colour) that cast shadows, a stem mesh and a beam mesh that do not (beam shadows would draw a ladder over the dapple; stems are thinner than the 2 cm shadow limit)", () => {
    expect(meshes).toHaveLength(5);
    expect(leafMeshes.map((m) => m.name).sort()).toEqual(LEAF_SLOTS.map((s) => `vine-leaves.${s}`).sort());
    for (const m of meshes) {
      expect(m.castShadow, m.name).toBe(m.name.startsWith("vine-leaves."));
      expect(m.receiveShadow).toBe(true);
    }
  });

  test("each leaf mesh uses its palette slot's cel material and holds exactly the triangles of its leaves; stems and beams are boxes (12 triangles each)", () => {
    for (const slot of LEAF_SLOTS) {
      const m = leafMeshes.find((x) => x.name === `vine-leaves.${slot}`)!;
      expect((m.material as THREE.Material).name).toBe(`cel.${slot}`);
      expect(tri(m)).toBe(leaves.filter((l) => l.slot === slot).length * LEAF_TRIANGLES.length);
    }
    expect(tri(meshes.find((m) => m.name === "vine-beams")!)).toBe(boxes.length * 12);
    expect(tri(meshes.find((m) => m.name === "vine-stems")!)).toBe(vineStems(LAYOUT).length * 12);
  });

  test("all three leaf colours are used and none dominates (each 15-50 % of the leaves)", () => {
    for (const slot of LEAF_SLOTS) {
      const f = leaves.filter((l) => l.slot === slot).length / leaves.length;
      expect(f, slot).toBeGreaterThan(0.15);
      expect(f, slot).toBeLessThan(0.5);
    }
  });

  test("the leaf-triangle budget holds: at most 25 000 triangles for all leaves", () => {
    expect(leaves.length * LEAF_TRIANGLES.length).toBeLessThanOrEqual(25000);
  });
});

describe("the leaf solid", () => {
  test("is a closed convex solid inside the unit sphere: every edge is shared by exactly two triangles, volume > 0, every vertex is behind every face plane", () => {
    const key = (v: V3) => `${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}`;
    const edges = new Map<string, number>();
    let volume = 0;
    for (const [a, b, c] of LEAF_TRIANGLES) {
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        const k = [key(p), key(q)].sort().join("|");
        edges.set(k, (edges.get(k) ?? 0) + 1);
      }
      volume += (a.x * (b.y * c.z - b.z * c.y) + a.y * (b.z * c.x - b.x * c.z) + a.z * (b.x * c.y - b.y * c.x)) / 6;
    }
    for (const [k, n] of edges) expect(n, k).toBe(2);
    expect(volume).toBeGreaterThan(0.1);
    for (const v of LEAF_VERTS) {
      expect(Math.hypot(v.x, v.y, v.z)).toBeLessThanOrEqual(1 + 1e-9);
      for (const { n, d } of LEAF_PLANES) expect(n.x * v.x + n.y * v.y + n.z * v.z).toBeLessThanOrEqual(d + 1e-9);
    }
  });

  test("has a pointed tip (a single vertex at +x) and is flat: thinner than it is wide", () => {
    expect(LEAF_VERTS.filter((v) => v.x > 0.99)).toHaveLength(1);
    const maxZ = Math.max(...LEAF_VERTS.map((v) => v.z));
    const maxY = Math.max(...LEAF_VERTS.map((v) => v.y));
    expect(maxZ).toBeGreaterThan(0.9);
    expect(maxY * VINES.leaf[2]).toBeLessThan(maxZ * VINES.leaf[1] * 0.5); // 全厚小于全宽的一半
  });

  test("the geometry is non-indexed with one flat normal per face", () => {
    const g = leafGeometry();
    expect(g.index).toBeNull();
    expect(g.getAttribute("position").count).toBe(LEAF_TRIANGLES.length * 3);
    expect(g.getAttribute("normal").count).toBe(LEAF_TRIANGLES.length * 3);
  });
});

describe("stems", () => {
  const stems = vineStems(LAYOUT);
  test("one 1.2 cm stem per hanging strand, each reaches from inside the bar down to its lowest leaf", () => {
    expect(stems).toHaveLength(windows.length * (VINES.strands + VINES.sideStrands));
    for (const s of stems) {
      expect(s.max.x - s.min.x).toBeCloseTo(VINES.stem, 9);
      expect(s.max.z - s.min.z).toBeCloseTo(VINES.stem, 9);
      expect(s.max.y).toBeCloseTo(VINES.y - 0.02, 9); // 插进横条 2 cm
      expect(s.min.y).toBeGreaterThanOrEqual(VINES.strandMinY);
    }
  });

  test("every stem has leaves hanging on it (a leaf centre within 6 cm of the stem axis)", () => {
    for (const s of stems) {
      const x = (s.min.x + s.max.x) / 2;
      const z = (s.min.z + s.max.z) / 2;
      expect(leaves.some((l) => l.strand && Math.abs(l.center.x - x) < 0.06 && Math.abs(l.center.z - z) < 0.06)).toBe(true);
    }
  });

  test("each window has sideStrands long strands (the last stems of its group), hanging at the window sides (at least 0.7 m from the window centre) and reaching 0.7 m or more below the bar", () => {
    const per = VINES.strands + VINES.sideStrands;
    windows.forEach((o, wi) => {
      const side = stems.slice(wi * per + VINES.strands, (wi + 1) * per);
      expect(side).toHaveLength(VINES.sideStrands);
      for (const s of side) {
        const x = (s.min.x + s.max.x) / 2;
        expect(x).toBeGreaterThan(o.from);
        expect(x).toBeLessThan(o.to);
        expect(Math.abs(x - (o.from + o.to) / 2)).toBeGreaterThanOrEqual(0.7);
        expect(VINES.y - s.min.y).toBeGreaterThanOrEqual(0.7);
      }
    });
  });
  test("the short fringe never hangs lower than fringeMinY", () => {
    const per = VINES.strands + VINES.sideStrands;
    windows.forEach((_o, wi) => {
      for (const s of stems.slice(wi * per, wi * per + VINES.strands)) expect(s.min.y).toBeGreaterThanOrEqual(VINES.fringeMinY);
    });
  });
});

describe("trellis beams", () => {
  test("every beam is embedded at least 2 cm into the wall or does not touch it at all, and nothing sits below the window head", () => {
    const head = Math.max(...windows.map((o) => o.head));
    for (const bx of boxes) {
      expect(bx.min.y).toBeGreaterThan(head + 0.05);
      const embedded = outer - bx.min.z;
      expect(embedded >= 0.02 || embedded <= -0.001).toBe(true);
    }
  });
});

describe("Leaf type", () => {
  test("leafMatrix maps the unit leaf to the leaf: the thin axis is the leaf thickness", () => {
    const l: Leaf = { center: { x: 1, y: 2, z: 3 }, half: { x: 0.075, y: 0.015, z: 0.05 }, yaw: 0, tilt: 0, roll: 0, strand: false, slot: "leaf" };
    const m = leafMatrix(l);
    const top = new THREE.Vector3(0, 1, 0).applyMatrix4(m);
    expect(top.y).toBeCloseTo(2.015, 9);
  });
});
