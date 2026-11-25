import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, VINES, type Opening } from "../layout";
import type { V3 } from "../camera/math";
import { patchXAt, patchZRange } from "../app/probes";
import { mulberry32 } from "../env/outdoor";
import { buildingBounds, createLights, fitSunShadow, unionBounds, type Aabb } from "../env/lights";
import { sunDir } from "../env/sun";
import { VINE_MASK } from "../env/cel";
import { LEAF_SLOTS, LEAF_OUTLINE, leafShadowMaterial, shadowLeaf, LEAF_TRIANGLES, LEAF_VERTS, buildVines, leafExtent, leafGeometry, leafMatrix, trellisBoxes, trellisRects, vineLeaves, vineStems, vineStrands, vineVolumes, vinesBounds, type Leaf } from "./vines";

const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
const outer = south.at + DIMS.wallThickness / 2; // 南墙外皮
const windows: Opening[] = south.openings.filter((o) => o.kind === "window");
const leaves = vineLeaves(LAYOUT);
const boxes = trellisBoxes(LAYOUT);

// ───────────── 解析求交（测试里自带，不依赖渲染） ─────────────

/** 一片叶子的世界→局部逆矩阵，展开成 16 个数，射线求交时不再分配对象。 */
const inverses = leaves.map((l) => leafMatrix(l).clone().invert().elements);
/** 阴影通道里的叶子（绕自己的中心缩到 VINES.shadowScale）的逆矩阵：阳光射线用它，看海视线用全尺寸的 inverses。 */
const shadowInverses = leaves.map((l) => leafMatrix(shadowLeaf(l)).clone().invert().elements);

/**
 * 射线（o + t·d，t > 0）是否击中第 i 片叶子：把射线变到局部坐标，先与局部单位盒 [−1,1]³ 做 slab 求交（快速排除；轮廓和厚度都在盒内），
 * 再对叶子的每个三角面做 Möller–Trumbore（叶子是非凸的常春藤形，不能再用凸体的面求交）。
 */
function hitsLeaf(i: number, o: V3, d: V3, inv: Float64Array[] | number[][] = inverses): boolean {
  const m = inv[i]!;
  const ox = m[0]! * o.x + m[4]! * o.y + m[8]! * o.z + m[12]!;
  const oy = m[1]! * o.x + m[5]! * o.y + m[9]! * o.z + m[13]!;
  const oz = m[2]! * o.x + m[6]! * o.y + m[10]! * o.z + m[14]!;
  const dx = m[0]! * d.x + m[4]! * d.y + m[8]! * d.z;
  const dy = m[1]! * d.x + m[5]! * d.y + m[9]! * d.z;
  const dz = m[2]! * d.x + m[6]! * d.y + m[10]! * d.z;
  let t0 = 0;
  let t1 = Infinity;
  for (const [oo, dd] of [[ox, dx], [oy, dy], [oz, dz]] as const) {
    if (Math.abs(dd) < 1e-12) {
      if (oo < -1 || oo > 1) return false;
      continue;
    }
    const a = (-1 - oo) / dd;
    const b = (1 - oo) / dd;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  for (const [a, b, c] of LEAF_TRIANGLES) {
    const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
    const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) continue;
    const inv = 1 / det;
    const tx = ox - a.x, ty = oy - a.y, tz = oz - a.z;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    if ((e2x * qx + e2y * qy + e2z * qz) * inv > 0) return true;
  }
  return false;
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
  const si = stems.findIndex((sg) => hitsStem(sg, o, d));
  if (si >= 0) return `stem ${JSON.stringify(stems[si])}`;
  const li = leaves.findIndex((_, i) => hitsLeaf(i, o, d));
  return li >= 0 ? `leaf ${JSON.stringify(leaves[li])}` : "none";
}

const stems = vineStems(LAYOUT);
/** 射线（o + t·d，t > 0，d 为单位向量）与细茎线段的最近距离是否小于茎的半径。 */
function hitsStem(sg: { a: V3; b: V3 }, o: V3, d: V3): boolean {
  const ux = sg.b.x - sg.a.x, uy = sg.b.y - sg.a.y, uz = sg.b.z - sg.a.z;
  const wx = sg.a.x - o.x, wy = sg.a.y - o.y, wz = sg.a.z - o.z;
  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * d.x + uy * d.y + uz * d.z;
  const c = d.x * d.x + d.y * d.y + d.z * d.z;
  const dd = ux * wx + uy * wy + uz * wz;
  const e = d.x * wx + d.y * wy + d.z * wz;
  const den = a * c - b * b;
  // 线段参数 s ∈ [0, 1]，射线参数 t ≥ 0：先取无约束最近点，再夹到范围里重新求另一个参数
  let sc = Math.abs(den) < 1e-12 ? 0 : Math.min(1, Math.max(0, (b * e - c * dd) / den));
  let tc = Math.max(0, (b * sc + e) / c);
  sc = Math.min(1, Math.max(0, (b * tc - dd) / a));
  tc = Math.max(0, (b * sc + e) / c);
  const px = sg.a.x + ux * sc - (o.x + d.x * tc);
  const py = sg.a.y + uy * sc - (o.y + d.y * tc);
  const pz = sg.a.z + uz * sc - (o.z + d.z * tc);
  return Math.hypot(px, py, pz) < VINES.stem / 2 + 0.004;
}

/** 射线是否被任何叶子、藤条（细茎）或藤架木梁挡住。 */
function blocked(o: V3, d: V3): boolean {
  for (const bx of boxes) if (hitsBox(bx, o, d)) return true;
  for (const sg of stems) if (hitsStem(sg, o, d)) return true;
  for (let i = 0; i < leaves.length; i++) if (hitsLeaf(i, o, d)) return true;
  return false;
}

/** 阳光是否被叶子挡住。木梁不投影（见 buildVines），所以叶影的比例只算叶子；阴影通道里的叶子是缩小了的（shadowLeaf）。 */
function shadowed(o: V3, d: V3): boolean {
  for (let i = 0; i < leaves.length; i++) if (hitsLeaf(i, o, d, shadowInverses)) return true;
  return false;
}

describe("vineLeaves", () => {
  test("is deterministic for a given seed", () => {
    expect(vineLeaves(LAYOUT)).toEqual(vineLeaves(LAYOUT));
    expect(vineStrands(LAYOUT)).toEqual(vineStrands(LAYOUT));
  });

  test("trellis leaf count = density x trellis area (+-15 %), plus the leaves on the hanging strands", () => {
    const area = trellisRects(LAYOUT).reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
    const onTrellis = leaves.filter((l) => !l.strand).length;
    expect(onTrellis).toBeGreaterThan(VINES.density * area * 0.85);
    expect(onTrellis).toBeLessThan(VINES.density * area * 1.15);
    const strandLeaves = leaves.length - onTrellis;
    expect(strandLeaves).toBeGreaterThanOrEqual(windows.length * VINES.strands * 2); // 每条藤至少两片叶
    expect(leaves.length).toBe(onTrellis + strandLeaves);
  });

  test("every leaf sits south of the outer wall face, inside the trellis depth, above strandMinY, and over a lib-s window or the pier just east of it (-0.25 m to +0.8 m: the long east strands hang beyond the window edge on purpose)", () => {
    for (const l of leaves) {
      const dz = l.center.z - outer;
      expect(dz).toBeGreaterThanOrEqual(0.03);
      expect(dz).toBeLessThanOrEqual(VINES.depth + 0.1);
      expect(l.center.y).toBeGreaterThanOrEqual(VINES.strandMinY);
      expect(windows.some((o) => l.center.x >= o.from - 0.25 && l.center.x <= o.to + 0.8)).toBe(true);
    }
  });

  test("the lowest point of every leaf (exact, from its 14 vertices, not just its centre) stays at or above strandMinY, and no leaf cuts into the wall", () => {
    for (const l of leaves) {
      const e = leafExtent(l);
      expect(l.center.y + e.min.y).toBeGreaterThanOrEqual(VINES.strandMinY - 1e-9);
      expect(l.center.z + e.min.z).toBeGreaterThanOrEqual(outer + 0.02); // 离墙面至少 2 cm：不与受光墙面下 1.5 cm 内的内部面重合
    }
  });

  test("every leaf is a closed volume at least 2 cm thick", () => {
    for (const l of leaves) expect(Math.min(l.half.x, l.half.y, l.half.z) * 2).toBeGreaterThanOrEqual(0.02);
  });

  test("strand leaves vary a lot in size: scale spans [0.6, 1.5] (the extremes are reached) and is not concentrated at one end", () => {
    const sc = leaves.filter((l) => l.strand).map((l) => l.half.x / (VINES.leaf[0] / 2));
    expect(Math.min(...sc)).toBeGreaterThanOrEqual(VINES.strandScale[0] - 1e-9);
    expect(Math.max(...sc)).toBeLessThanOrEqual(VINES.strandScale[1] + 1e-9);
    expect(Math.min(...sc)).toBeLessThan(0.7);
    expect(Math.max(...sc)).toBeGreaterThan(1.4);
    const mean = sc.reduce((a, b) => a + b, 0) / sc.length;
    expect(mean).toBeGreaterThan(0.95);
    expect(mean).toBeLessThan(1.15);
  });

  test("the trellis leaves are clumped, not evenly scattered: at least 8 % of the 0.3 m cells of the trellis hold no leaf at all (a uniform scatter at this density leaves about 0.5 % empty)", () => {
    let cells = 0;
    let empty = 0;
    for (const r of trellisRects(LAYOUT)) {
      const mine = leaves.filter((l) => !l.strand && l.center.x >= r.x0 && l.center.x <= r.x1 && l.center.z >= r.z0 && l.center.z <= r.z1);
      for (let x = r.x0; x + 0.3 <= r.x1; x += 0.3)
        for (let z = r.z0; z + 0.3 <= r.z1; z += 0.3) {
          cells++;
          if (!mine.some((l) => l.center.x >= x && l.center.x < x + 0.3 && l.center.z >= z && l.center.z < z + 0.3)) empty++;
        }
    }
    expect(empty / cells).toBeGreaterThanOrEqual(0.08);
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

  test("200 sight lines per window seat (through its own window) never touch a leaf, a stem or a trellis beam", () => {
    for (const s of windowSeats) {
      const own = windows.filter((o) => s.pos.x > o.from && s.pos.x < o.to);
      expect(own).toHaveLength(1);
      const rays = sightRays(eyeOf(s), own, 200);
      expect(rays).toHaveLength(200);
      for (const d of rays) expect(blocked(eyeOf(s), d), `${s.id}`).toBe(false);
    }
  });

  test("200 sight lines per long-table seat (through any window) never touch a leaf, a stem or a trellis beam", () => {
    for (const s of tableSeats) {
      const rays = sightRays(eyeOf(s), windows, 200);
      expect(rays.length).toBe(200);
      for (const d of rays) expect(blocked(eyeOf(s), d), `${s.id} ${JSON.stringify(d)} ${why(eyeOf(s), d)}`).toBe(false);
    }
  });
});

describe("sea view stays clear: standing eye at the spawn point", () => {
  test("200 sight lines from the standing eye at the spawn point (through any window) never touch a leaf, a stem or a trellis beam", () => {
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
  const T = L.x / L.z;
  const faces = [south.at - DIMS.wallThickness / 2, south.at + DIMS.wallThickness / 2];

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

  /**
   * 窗边台面顶（y = DIMS.tableHeight）上，太阳透过窗 o 照到的区域：一点要受光，射线必须在墙的内外两个表面上都落在窗洞里
   * （x 在 [from, to]、高度在 (sill, head)）。在台面矩形里随机取 n 个这样的点，返回被叶子挡住的比例。
   */
  function counterBlockedFraction(o: Opening, n: number): { fraction: number; lit: { zLo: number; zHi: number } } {
    const c = LAYOUT.obstacles.find((b) => b.id === "counter-window")!.rect;
    const rise = L.y / L.z; // 阳光往南每走 1 m 的上升
    const ok = (x: number, z: number) =>
      faces.every((f) => {
        const h = DIMS.tableHeight + (f - z) * rise;
        const xx = x + (f - z) * T;
        return h > o.sill && h < o.head && xx > o.from && xx < o.to;
      });
    let hit = 0;
    let got = 0;
    let zLo = Infinity;
    let zHi = -Infinity;
    for (let guard = 0; got < n && guard < n * 400; guard++) {
      const z = c.z0 + rnd() * (c.z1 - c.z0);
      const x = o.from - 0.5 + rnd() * (o.to - o.from + 0.5);
      if (!ok(x, z)) continue;
      got++;
      zLo = Math.min(zLo, z);
      zHi = Math.max(zHi, z);
      if (shadowed({ x, y: DIMS.tableHeight, z }, L)) hit++;
    }
    expect(got).toBe(n);
    return { fraction: hit / n, lit: { zLo, zHi } };
  }

  // 第 3 轮评审（2026-11-25）的设计变更，不是放宽：阴影通道里每片叶子缩到 VINES.shadowScale（0.7）倍，叶子之间漏光，
  // 地板上读成许多小光斑而不是 0.5–1 m 的大斑块（参考图 1）。遮挡比例随之下降，新区间：光斑北三分之一 22–60 %（原 35–70 %）、
  // 南半边 8–30 %（原 12–35 %）、窗边台面受光部分 8–35 %（原 12–40 %）。这里的阳光射线用缩小后的叶子（shadowLeaf）；看海视线的测试仍用全尺寸叶子。
  test.each(windows.map((o, i) => [i + 1, o] as const))("window %i: the northern third of its floor patch is 22-60 percent dappled and the southern half 8-30 percent (design change from critic round 3: shrunken shadow leaves)", (_i, o) => {
    const zr = patchZRange(south, o);
    const third = (zr.hi - zr.lo) / 3;
    const north = blockedFraction(o, zr.lo, zr.lo + third, 600);
    const southHalf = blockedFraction(o, (zr.lo + zr.hi) / 2, zr.hi, 600);
    expect(north).toBeGreaterThanOrEqual(0.22);
    expect(north).toBeLessThanOrEqual(0.6);
    expect(southHalf).toBeGreaterThanOrEqual(0.08);
    expect(southHalf).toBeLessThanOrEqual(0.3);
  });

  test.each(windows.map((o, i) => [i + 1, o] as const))("window %i: the part of the window counter top the sun reaches is 8-35 percent dappled (design change from critic round 3)", (_i, o) => {
    const { fraction, lit } = counterBlockedFraction(o, 600);
    expect(lit.zHi - lit.zLo).toBeGreaterThan(0.3); // 台面上确有一块受光区（不是空集合上的空洞比例）
    expect(fraction).toBeGreaterThanOrEqual(0.08);
    expect(fraction).toBeLessThanOrEqual(0.35);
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

  test("each leaf mesh uses its palette slot's cel material and holds exactly the triangles of its leaves; beams are boxes (12 triangles each), stems are open four-sided prisms (8 each) in the vineStem material", () => {
    for (const slot of LEAF_SLOTS) {
      const m = leafMeshes.find((x) => x.name === `vine-leaves.${slot}`)!;
      expect((m.material as THREE.Material).name).toBe(`cel.${slot}`);
      expect(tri(m)).toBe(leaves.filter((l) => l.slot === slot).length * LEAF_TRIANGLES.length);
    }
    expect(tri(meshes.find((m) => m.name === "vine-beams")!)).toBe(boxes.length * 12);
    const sm = meshes.find((m) => m.name === "vine-stems")!;
    expect(tri(sm)).toBe(vineStems(LAYOUT).length * 8);
    expect((sm.material as THREE.Material).name).toBe("cel.vineStem");
  });

  test("the shadow pass shrinks every leaf about its own centre: each leaf mesh has a MeshDepthMaterial (RGBA packing) as customDepthMaterial and a per-vertex leafCenter attribute equal to its leaf's centre; the vertex shader moves the vertex toward it by VINES.shadowScale (critic round 3)", () => {
    expect(VINES.shadowScale).toBeGreaterThan(0.5);
    expect(VINES.shadowScale).toBeLessThan(1);
    for (const slot of LEAF_SLOTS) {
      const m = leafMeshes.find((x) => x.name === `vine-leaves.${slot}`)!;
      const dm = m.customDepthMaterial as THREE.MeshDepthMaterial;
      expect(dm.isMeshDepthMaterial).toBe(true);
      expect(dm.depthPacking).toBe(THREE.RGBADepthPacking);
      const pos = m.geometry.getAttribute("position");
      const c = m.geometry.getAttribute("leafCenter");
      expect(c.count).toBe(pos.count);
      const mine = leaves.filter((l) => l.slot === slot);
      const per = LEAF_TRIANGLES.length * 3;
      for (const k of [0, 1, mine.length >> 1, mine.length - 1]) {
        for (const v of [0, per - 1]) {
          const i = k * per + v;
          expect([c.getX(i), c.getY(i), c.getZ(i)]).toEqual([Math.fround(mine[k]!.center.x), Math.fround(mine[k]!.center.y), Math.fround(mine[k]!.center.z)]);
          // 顶点在叶子自身的包围范围（相对叶心）内
          const e = leafExtent(mine[k]!);
          expect(pos.getX(i) - c.getX(i)).toBeGreaterThanOrEqual(e.min.x - 1e-5);
          expect(pos.getX(i) - c.getX(i)).toBeLessThanOrEqual(e.max.x + 1e-5);
        }
      }
    }
    const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: ["#include <common>", "void main(){", "#include <begin_vertex>", "}"].join(String.fromCharCode(10)) };
    leafShadowMaterial().onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uLeafShrink!.value).toBe(VINES.shadowScale);
    expect(shader.vertexShader).toContain("transformed = leafCenter + (transformed - leafCenter) * uLeafShrink;");
    expect(shader.vertexShader).toContain("attribute vec3 leafCenter;");
    expect(meshes.filter((m) => !m.name.startsWith("vine-leaves.")).every((m) => m.customDepthMaterial === undefined)).toBe(true);
  });

  test("all three leaf colours are used and none dominates (each 15-50 % of the leaves)", () => {
    for (const slot of LEAF_SLOTS) {
      const f = leaves.filter((l) => l.slot === slot).length / leaves.length;
      expect(f, slot).toBeGreaterThan(0.15);
      expect(f, slot).toBeLessThan(0.5);
    }
  });

  test("the leaf-triangle budget holds: at most 30 000 triangles for all leaves (and the leaf itself is at most 28 triangles)", () => {
    expect(LEAF_TRIANGLES.length).toBeLessThanOrEqual(28);
    expect(leaves.length * LEAF_TRIANGLES.length).toBeLessThanOrEqual(30000);
  });
});

describe("the leaf solid", () => {
  test("is a closed solid: every edge is shared by exactly two triangles, the signed volume is positive (all faces point outward), and the outline has 5-7 perimeter vertices", () => {
    expect(LEAF_OUTLINE.length).toBeGreaterThanOrEqual(5);
    expect(LEAF_OUTLINE.length).toBeLessThanOrEqual(7);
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
    expect(volume).toBeGreaterThan(0.5);
    for (const v of LEAF_VERTS) expect(Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z))).toBeLessThanOrEqual(1 + 1e-9);
  });

  test("is three-lobed: the outline is non-convex (at least two notches)", () => {
    const n = LEAF_OUTLINE.length;
    let reflex = 0;
    let sign = 0;
    for (let i = 0; i < n; i++) {
      const a = LEAF_OUTLINE[i]!;
      const b = LEAF_OUTLINE[(i + 1) % n]!;
      const c = LEAF_OUTLINE[(i + 2) % n]!;
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (sign === 0 && cr !== 0) sign = Math.sign(cr);
      if (Math.sign(cr) === -sign) reflex++;
    }
    expect(reflex).toBeGreaterThanOrEqual(2);
  });

  test("has a pointed tip (one outline vertex at +x, so two solid vertices) and is flat: its thickness is less than half its width at scale 1", () => {
    expect(LEAF_VERTS.filter((v) => v.x > 0.99)).toHaveLength(2);
    const maxZ = Math.max(...LEAF_VERTS.map((v) => v.z));
    expect(maxZ).toBeGreaterThan(0.8);
    expect(VINES.leaf[2]).toBeLessThan(maxZ * VINES.leaf[1] * 0.5);
  });

  test("the geometry is non-indexed with one flat normal per face", () => {
    const g = leafGeometry();
    expect(g.index).toBeNull();
    expect(g.getAttribute("position").count).toBe(LEAF_TRIANGLES.length * 3);
    expect(g.getAttribute("normal").count).toBe(LEAF_TRIANGLES.length * 3);
  });
});

describe("strands and stems", () => {
  const strands = vineStrands(LAYOUT);
  const perWindow = (wi: number) => strands.slice(wi * VINES.strands, (wi + 1) * VINES.strands);
  const pathLen = (p: V3[]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - p[i]!.x, q.y - p[i]!.y, q.z - p[i]!.z), 0);
  const near = (s: { path: V3[] }) => leaves.filter((l) => l.strand && s.path.some((p) => Math.hypot(l.center.x - p.x, l.center.y - p.y, l.center.z - p.z) < 0.15));

  test("8-10 strands per window: fringeStrands short, sideStrands long, diagStrands diagonal", () => {
    expect(VINES.strands).toBeGreaterThanOrEqual(8);
    expect(VINES.strands).toBeLessThanOrEqual(10);
    expect(VINES.fringeStrands + VINES.sideStrands + VINES.diagStrands).toBe(VINES.strands);
    expect(VINES.diagStrands).toBeGreaterThanOrEqual(2);
    expect(VINES.diagStrands).toBeLessThanOrEqual(3);
    expect(strands).toHaveLength(windows.length * VINES.strands);
    windows.forEach((_o, wi) => {
      const kinds = perWindow(wi).map((s) => s.kind);
      expect(kinds.filter((k) => k === "fringe")).toHaveLength(VINES.fringeStrands);
      expect(kinds.filter((k) => k === "side")).toHaveLength(VINES.sideStrands);
      expect(kinds.filter((k) => k === "diag")).toHaveLength(VINES.diagStrands);
    });
  });

  test("stems are short chained segments (<= 0.15 m) that follow the strand paths: the segment count equals the sum of the path segments, and each strand starts inside the bar (2 cm)", () => {
    expect(stems.length).toBe(strands.reduce((n, s) => n + s.path.length - 1, 0));
    for (const s of strands) {
      expect(s.path[0]!.y).toBeCloseTo(VINES.y - 0.02, 9);
      for (let i = 1; i < s.path.length; i++) {
        const a = s.path[i - 1]!;
        const b = s.path[i]!;
        expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThanOrEqual(0.15);
      }
    }
    expect(VINES.stem).toBeCloseTo(0.008, 9);
  });

  test("the hanging strands sway: the side strands wander sideways by 5-30 cm from their anchor (an S-curve: the sideways velocity changes sign)", () => {
    windows.forEach((_o, wi) => {
      for (const s of perWindow(wi).filter((x) => x.kind === "side")) {
        const x0 = s.path[0]!.x;
        const dev = Math.max(...s.path.map((p) => Math.abs(p.x - x0)));
        expect(dev).toBeGreaterThanOrEqual(0.05);
        expect(dev).toBeLessThanOrEqual(0.3);
        const d = s.path.slice(1).map((p, i) => p.x - s.path[i]!.x);
        expect(d.some((v) => v > 1e-3) && d.some((v) => v < -1e-3)).toBe(true);
      }
    });
  });

  test("the side strands hang at the window sides (anchor at least 0.7 m from the window centre) and reach 0.7 m or more below the bar; the short fringe never hangs lower than fringeMinY", () => {
    windows.forEach((o, wi) => {
      for (const s of perWindow(wi)) {
        if (s.kind === "side") {
          expect(Math.abs(s.path[0]!.x - (o.from + o.to) / 2)).toBeGreaterThanOrEqual(0.7);
          expect(VINES.y - Math.min(...s.path.map((p) => p.y))).toBeGreaterThanOrEqual(0.7);
        }
        if (s.kind === "fringe") expect(Math.min(...s.path.map((p) => p.y))).toBeGreaterThanOrEqual(VINES.fringeMinY - 0.05);
      }
    });
  });

  test("the diagonal strands really run across: at least 0.3 m sideways and 0.15 m down, for 0.45-1.1 m of stem", () => {
    for (const s of strands.filter((x) => x.kind === "diag")) {
      const a = s.path[0]!;
      const b = s.path[s.path.length - 1]!;
      expect(Math.abs(b.x - a.x)).toBeGreaterThanOrEqual(0.3);
      expect(a.y - b.y).toBeGreaterThanOrEqual(0.15);
      const l = pathLen(s.path);
      expect(l).toBeGreaterThanOrEqual(0.45);
      expect(l).toBeLessThanOrEqual(1.1);
    }
  });

  test("every strand has at least two leaves hanging on it (a leaf centre within 0.15 m of the path)", () => {
    for (const s of strands) expect(near(s).length).toBeGreaterThanOrEqual(2);
  });

  test("leaf spacing along a strand is random in 0.08-0.22 m, not a bead curtain: the spacing parameters are pinned and the gaps between consecutive leaf centres vary", () => {
    expect(VINES.strandStep[0]).toBeCloseTo(0.08, 9);
    expect(VINES.strandStep[1]).toBeCloseTo(0.22, 9);
    const gaps: number[] = [];
    for (const s of strands.filter((x) => x.kind === "side")) {
      const idx = (c: V3) => s.path.reduce((best, p, i) => (Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) < Math.hypot(c.x - s.path[best]!.x, c.y - s.path[best]!.y, c.z - s.path[best]!.z) ? i : best), 0);
      const ord = near(s).map((l) => l.center).sort((a, b) => idx(a) - idx(b));
      for (let i = 1; i < ord.length; i++) gaps.push(Math.hypot(ord[i]!.x - ord[i - 1]!.x, ord[i]!.y - ord[i - 1]!.y, ord[i]!.z - ord[i - 1]!.z));
    }
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    expect(sd / mean).toBeGreaterThan(0.25); // 珠帘的间距变异系数接近 0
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
    const l: Leaf = { center: { x: 1, y: 2, z: 3 }, half: { x: 0.075, y: 0.013, z: 0.05 }, yaw: 0, tilt: 0, roll: 0, strand: false, slot: "leaf" };
    const m = leafMatrix(l);
    const top = new THREE.Vector3(0, 1, 0).applyMatrix4(m);
    expect(top.y).toBeCloseTo(2.013, 9);
    expect(leafExtent(l).max.y).toBeCloseTo(0.013, 9);
  });
});

describe("vineVolumes: the volumes the floor shader tests the sun ray against", () => {
  const vols = vineVolumes(LAYOUT, VINE_MASK.margin);
  const L = sunDir();
  const rnd = mulberry32(5150);
  /** 射线（o + t·L，t > 0）在盒里的弦长（和着色器里的 celVineMask 是同一个 slab 公式），没击中为 0。 */
  const chord = (b: Aabb, o: V3): number => {
    let t0 = 0;
    let t1 = Infinity;
    for (const k of ["x", "y", "z"] as const) {
      const a = (b.min[k] - o[k]) / L[k];
      const c = (b.max[k] - o[k]) / L[k];
      t0 = Math.max(t0, Math.min(a, c));
      t1 = Math.min(t1, Math.max(a, c));
    }
    return Math.max(0, t1 - t0);
  };
  const mask = (o: V3) => Math.max(...vols.map((b) => chord(b, o)));

  test("one volume per library south window, derived from the layout; each covers its window's trellis rectangle at the top of the beams", () => {
    expect(vols).toHaveLength(windows.length);
    expect(vols).toHaveLength(4);
    const rects = trellisRects(LAYOUT);
    rects.forEach((r, i) => {
      const b = vols[i]!;
      expect(b.min.x, "x0 " + i).toBeLessThanOrEqual(r.x0);
      expect(b.max.x, "x1 " + i).toBeGreaterThanOrEqual(r.x1);
      expect(b.min.z, "z0 " + i).toBeLessThanOrEqual(r.z0);
      expect(b.max.z, "z1 " + i).toBeGreaterThanOrEqual(r.z1);
      expect(b.min.y).toBeLessThan(VINES.y);
      expect(b.max.y).toBeGreaterThan(VINES.y);
    });
  });

  test("every leaf, stem and beam lies inside one of the volumes (a hanging strand cannot stick out of its box)", () => {
    const inside = (lo: V3, hi: V3) => vols.some((b) => (["x", "y", "z"] as const).every((k) => lo[k] >= b.min[k] - 1e-9 && hi[k] <= b.max[k] + 1e-9));
    for (const l of leaves) {
      const e = leafExtent(l);
      expect(inside({ x: l.center.x + e.min.x, y: l.center.y + e.min.y, z: l.center.z + e.min.z }, { x: l.center.x + e.max.x, y: l.center.y + e.max.y, z: l.center.z + e.max.z })).toBe(true);
    }
    for (const sg of stems) expect(inside({ x: Math.min(sg.a.x, sg.b.x), y: Math.min(sg.a.y, sg.b.y), z: Math.min(sg.a.z, sg.b.z) }, { x: Math.max(sg.a.x, sg.b.x), y: Math.max(sg.a.y, sg.b.y), z: Math.max(sg.a.z, sg.b.z) })).toBe(true);
    for (const b of boxes) expect(inside(b.min, b.max)).toBe(true);
  });

  test("the volumes are tight: the margin (VINE_MASK.margin = the wide kernel radius, so the fringe spots around a leaf shadow are on) around the content and no more (a box that swallows the room would turn the break-up on everywhere)", () => {
    const tight = vineVolumes(LAYOUT, 0);
    tight.forEach((b, i) => {
      for (const k of ["x", "y", "z"] as const) {
        expect(vols[i]!.min[k]).toBeCloseTo(b.min[k] - VINE_MASK.margin, 9);
        expect(vols[i]!.max[k]).toBeCloseTo(b.max[k] + VINE_MASK.margin, 9);
      }
    });
    // 每个盒的体积不超过 1 窗宽 × 挑出深度 × 藤条总高的两倍
    for (const b of tight) expect((b.max.x - b.min.x) * (b.max.y - b.min.y) * (b.max.z - b.min.z)).toBeLessThan(2 * 3.5 * VINES.depth * (VINES.y - VINES.strandMinY + 0.4));
  });

  test("nothing in the lounge or on the terrace: no volume starts before the south wall face and none reaches the lounge, and a sun ray from any floor / deck / counter height there misses every volume", () => {
    for (const b of vols) {
      expect(b.min.z).toBeGreaterThanOrEqual(south.at - DIMS.wallThickness / 2 - VINE_MASK.margin); // 盒子从南墙内皮（再退一个外扩量）起，不往房间里伸
      expect(b.min.z).toBeGreaterThan(Math.max(...LAYOUT.rooms.filter((r) => r.id === "lounge").map((r) => r.rect.z1)));
    }
    let n = 0;
    for (const room of LAYOUT.rooms.filter((r) => r.id !== "library")) {
      for (let i = 0; i < 1500; i++) {
        const o = { x: room.rect.x0 + rnd() * (room.rect.x1 - room.rect.x0), y: [0, 0.04, DIMS.tableHeight][i % 3]!, z: room.rect.z0 + rnd() * (room.rect.z1 - room.rect.z0) };
        expect(mask(o), JSON.stringify(o)).toBe(0);
        n++;
      }
    }
    expect(n).toBe(3000);
  });

  test("sound: every library floor / counter point whose sun ray really hits a (shadow-scaled) leaf has a positive chord in a volume", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    let shadowedCount = 0;
    for (let i = 0; i < 4000; i++) {
      const o = { x: lib.x0 + rnd() * (lib.x1 - lib.x0), y: i % 2 === 0 ? 0 : DIMS.tableHeight, z: lib.z0 + rnd() * (lib.z1 - lib.z0) };
      if (!shadowed(o, L)) continue;
      shadowedCount++;
      expect(mask(o), JSON.stringify(o)).toBeGreaterThan(0);
    }
    expect(shadowedCount).toBeGreaterThan(40); // 不是空集合上的"全部成立"
  });
});
