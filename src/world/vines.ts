import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, LAYOUT, VINES, type Layout, type Opening, type Rect } from "../layout";
import type { V3 } from "../camera/math";
import { VINE_MASK, celDeferredFor, celDeferredMaterial, setVineVolumeSource } from "../env/cel";
import { deferToTier } from "../env/renderOrder";
import { mulberry32 } from "../env/outdoor";
import type { SlotName } from "../env/palette";
import type { Aabb } from "../env/lights";

/**
 * 窗外藤架：每扇南窗上方一个木架（两根托臂 + 几根横条），架上铺一层成团的叶子；每扇窗再垂下 9 条会摆动的藤
 * （短流苏、窗洞两侧的长藤、沿窗楣 / 窗框角斜着走的斜藤）。
 * 叶子是真实的投影体，烘进那张一次性阴影贴图，地板和窗边台面上就有了透过藤叶的斑驳阳光，运行时不花钱。
 * 所有尺寸在 layout.ts 的 VINES（以及为什么取这些数）；这里只有生成逻辑。
 *
 * 阴影规则（见 env/lights.ts）：叶子是封闭体、最厚处 ≥ 2 cm；叶子飘在木梁之上、离墙面 ≥ 2 cm，不与任何受光面下 1.5 cm 内的面重合；
 * 木梁插进墙里 ≥ 2 cm（托臂）或与墙完全不接触（横条）；细茎只有 0.8 cm，不投影。
 */

/** 叶色槽位：每片叶子按种子随机取一种（颜色见 env/palette.ts）。 */
export const LEAF_SLOTS = ["leafLight", "leaf", "leafOlive"] as const satisfies readonly SlotName[];
export type LeafSlot = (typeof LEAF_SLOTS)[number];

/**
 * 一片叶子：三裂的常春藤形（局部单位形，见 LEAF_OUTLINE），拉伸成封闭实体，尖头朝 +x，叶面法线沿 y。
 * 局部坐标缩放到半轴 x = 叶长、y = 叶厚、z = 叶宽，朝向 = 绕 y 的 yaw、绕叶长轴的 tilt、绕叶厚轴的 roll（YXZ 顺序）。
 */
export type Leaf = {
  center: V3;
  half: V3;
  yaw: number;
  tilt: number;
  roll: number;
  /** 是否挂在藤条上（否则铺在藤架顶上）。 */
  strand: boolean;
  slot: LeafSlot;
};

/** 藤条（细茎）的一小段：a → b 的细方柱，不投影。 */
export type Stem = { a: V3; b: V3 };

/** 一条藤：折线路径（从横条里出发）和它的种类。 */
export type Strand = { kind: "fringe" | "side" | "diag"; path: V3[] };

// ───────────── 叶子的形状：单位坐标里的常春藤轮廓，拉伸成封闭实体 ─────────────
/**
 * 七个轮廓顶点（x = 叶长方向，z = 叶宽方向，都在 [−1, 1] 里）：尖头、两个内凹的缺口、两个侧裂片尖、两个基部肩。
 * 成三裂的常春藤 / 心形轮廓（中裂片最长，两个侧裂片向外斜），基部是平的（茎接在这里）。
 */
export const LEAF_OUTLINE: ReadonlyArray<readonly [number, number]> = [
  [1.0, 0.0],
  [0.32, 0.26],
  [0.06, 0.86],
  [-0.58, 0.4],
  [-0.58, -0.4],
  [0.06, -0.86],
  [0.32, -0.26],
];
/** 局部单位坐标里的叶厚：y = ±1（再乘半厚）。 */
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** 叶子的三角面（局部单位坐标，缠绕方向朝外）：上下两个盖（对非凸轮廓做耳切）+ 每条边一个侧面。 */
function leafTriangles(): Array<[V3, V3, V3]> {
  const n = LEAF_OUTLINE.length;
  const top = (i: number): V3 => ({ x: LEAF_OUTLINE[i]![0], y: 1, z: LEAF_OUTLINE[i]![1] });
  const bot = (i: number): V3 => ({ x: LEAF_OUTLINE[i]![0], y: -1, z: LEAF_OUTLINE[i]![1] });
  const raw: Array<[V3, V3, V3]> = [];
  const tris = THREE.ShapeUtils.triangulateShape(
    LEAF_OUTLINE.map(([x, z]) => new THREE.Vector2(x, z)),
    [],
  );
  for (const [a, b, c] of tris) {
    raw.push([top(a!), top(b!), top(c!)]);
    raw.push([bot(a!), bot(c!), bot(b!)]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    raw.push([top(i), bot(i), bot(j)], [top(i), bot(j), top(j)]);
  }
  // 朝外：盖看 y 分量；侧面看法线与"从轮廓重心指向这条边中点"同向。反了就换两个顶点
  const cx = LEAF_OUTLINE.reduce((s, p) => s + p[0], 0) / n;
  const cz = LEAF_OUTLINE.reduce((s, p) => s + p[1], 0) / n;
  return raw.map(([a, b, c]) => {
    const nn = cross(sub(b, a), sub(c, a));
    const isCap = a.y === b.y && b.y === c.y;
    const outward = isCap ? nn.y * a.y : nn.x * ((a.x + b.x + c.x) / 3 - cx) + nn.z * ((a.z + b.z + c.z) / 3 - cz);
    return outward >= 0 ? [a, b, c] : [a, c, b];
  });
}
export const LEAF_TRIANGLES = leafTriangles();
/** 叶子的 14 个顶点（上下各 7）。 */
export const LEAF_VERTS: readonly V3[] = LEAF_OUTLINE.flatMap(([x, z]) => [
  { x, y: 1, z },
  { x, y: -1, z },
]);

/** 单位叶子的几何体（非索引、平面法线）：每个三角面一个法线，叶子读成"剪纸"。 */
export function leafGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const tri of LEAF_TRIANGLES) for (const v of tri) pos.push(v.x, v.y, v.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const southWall = (layout: Layout) => {
  const w = layout.walls.find((x) => x.id === "lib-s");
  if (!w) throw new Error('vines: the layout has no wall "lib-s"');
  return w;
};
const windowsOf = (layout: Layout): Opening[] => southWall(layout).openings.filter((o) => o.kind === "window");
/** 南墙外皮的 z。 */
const outerZ = (layout: Layout) => southWall(layout).at + DIMS.wallThickness / 2;

/** 阴影通道里的叶子：绕自己的中心缩到 VINES.shadowScale（和 leafShadowMaterial 在顶点着色器里做的事一样；测试里的阳光射线求交用它）。 */
export function shadowLeaf(l: Leaf): Leaf {
  const k = VINES.shadowScale;
  return { ...l, half: { x: l.half.x * k, y: l.half.y * k, z: l.half.z * k } };
}

/** 叶子的局部 → 世界矩阵：T(center) · R(yaw, tilt, roll) · S(半轴)。几何和测试里的射线求交共用这一个。 */
export function leafMatrix(l: Leaf): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(l.tilt, l.yaw, l.roll, "YXZ"));
  return new THREE.Matrix4().compose(new THREE.Vector3(l.center.x, l.center.y, l.center.z), q, new THREE.Vector3(l.half.x, l.half.y, l.half.z));
}

/** 每扇窗上铺叶子的藤架矩形：x 取窗洞宽加两侧的 pad，z 从离墙面 leafFrom（≥ 叶子最大半长 + 2 cm 间隙）到挑出的前沿。 */
export function trellisRects(layout: Layout): Rect[] {
  const z0 = outerZ(layout) + VINES.leafFrom;
  return windowsOf(layout).map((o) => ({ x0: o.from + VINES.pad[0], x1: o.to + VINES.pad[1], z0, z1: outerZ(layout) + VINES.depth }));
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const [LEAF_L, LEAF_W, LEAF_T] = VINES.leaf;

/** 叶子实体在世界三个方向的精确范围（14 个顶点变换后的包围盒）：返回相对 center 的 [min, max]。 */
export function leafExtent(l: Leaf): { min: V3; max: V3 } {
  const m = leafMatrix(l).elements;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const v of LEAF_VERTS) {
    // 矩阵（列主序）已含平移：相对 center 的位置 = 去掉平移的部分
    const x = m[0]! * v.x + m[4]! * v.y + m[8]! * v.z;
    const y = m[1]! * v.x + m[5]! * v.y + m[9]! * v.z;
    const z = m[2]! * v.x + m[6]! * v.y + m[10]! * v.z;
    min.x = Math.min(min.x, x);
    min.y = Math.min(min.y, y);
    min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x);
    max.y = Math.max(max.y, y);
    max.z = Math.max(max.z, z);
  }
  return { min, max };
}

type Generated = { leaves: Leaf[]; stems: Stem[]; strands: Strand[] };

const lerp = (r: readonly [number, number], t: number) => r[0] + (r[1] - r[0]) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const norm = (v: V3): V3 => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/** 同一个种子得到同一批叶子、茎和藤（纯函数）。 */
function generate(layout: Layout): Generated {
  const rnd = mulberry32(VINES.seed);
  const leaves: Leaf[] = [];
  const stems: Stem[] = [];
  const strands: Strand[] = [];
  const outer = outerZ(layout);
  const pickSlot = (): LeafSlot => {
    const r = rnd();
    return r < VINES.leafMix[0] ? "leafLight" : r < VINES.leafMix[0] + VINES.leafMix[1] ? "leaf" : "leafOlive";
  };
  /** 近似正态：三个均匀数之和，范围 ±1.5（乘 spread 后是 ±1.5·spread）。 */
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 0.8;

  // 铺在藤架上的叶子：一部分聚成团（团心随机、团内近似正态），其余均匀；叶层抬在木梁之上，朝向随机，倾角 ±25°
  for (const r of trellisRects(layout)) {
    const area = (r.x1 - r.x0) * (r.z1 - r.z0);
    const n = Math.round(VINES.density * area);
    const centers = Array.from({ length: Math.max(1, Math.round(VINES.trellisClumps * area)) }, () => ({
      x: r.x0 + rnd() * (r.x1 - r.x0),
      z: r.z0 + rnd() * (r.z1 - r.z0),
    }));
    for (let i = 0; i < n; i++) {
      const s = lerp(VINES.trellisScale, rnd());
      let x: number;
      let z: number;
      if (rnd() < VINES.trellisClump) {
        const c = centers[Math.floor(rnd() * centers.length)]!;
        x = Math.min(r.x1, Math.max(r.x0, c.x + gauss() * VINES.trellisSpread));
        z = Math.min(r.z1, Math.max(r.z0, c.z + gauss() * VINES.trellisSpread));
      } else {
        x = r.x0 + rnd() * (r.x1 - r.x0);
        z = r.z0 + rnd() * (r.z1 - r.z0);
      }
      leaves.push({
        center: { x, y: VINES.y + VINES.leafLift[0] + rnd() * (VINES.leafLift[1] - VINES.leafLift[0]), z },
        half: { x: (LEAF_L / 2) * s, y: LEAF_T / 2, z: (LEAF_W / 2) * s },
        yaw: rnd() * Math.PI * 2,
        tilt: rad((rnd() * 2 - 1) * 25),
        roll: rad((rnd() * 2 - 1) * 12),
        strand: false,
        slot: pickSlot(),
      });
    }
  }

  /** 一条藤的折线路径（弧长约每 stemStep 一个点）。 */
  const sample = (f: (u: number) => V3, length: number): V3[] => {
    const n = Math.max(2, Math.round(length / VINES.stemStep));
    return Array.from({ length: n + 1 }, (_, i) => f(i / n));
  };

  /** 一片挂在藤上的叶：叶基在 p，叶尖朝 d（加一点随机的歪，≤ 25°），叶面绕叶尖方向随机转 ±strandRoll°，大小随机。 */
  const strandLeaf = (p: V3, d: V3, scale: readonly [number, number] = VINES.strandScale): Leaf => {
    const sc = lerp(scale, rnd());
    const jit = rad(rnd() * 25);
    const ja = rnd() * Math.PI * 2;
    const c0 = cross(d, { x: 0, y: 0, z: 1 });
    const side = Math.hypot(c0.x, c0.y, c0.z) < 1e-3 ? { x: 1, y: 0, z: 0 } : norm(c0);
    const up2 = cross(side, d);
    const tip = norm({
      x: d.x * Math.cos(jit) + (side.x * Math.cos(ja) + up2.x * Math.sin(ja)) * Math.sin(jit),
      y: d.y * Math.cos(jit) + (side.y * Math.cos(ja) + up2.y * Math.sin(ja)) * Math.sin(jit),
      z: d.z * Math.cos(jit) + (side.z * Math.cos(ja) + up2.z * Math.sin(ja)) * Math.sin(jit),
    });
    // 叶面法线：先取"朝外（+z）且垂直于叶尖方向"，再绕叶尖方向转 ±strandRoll°
    const out: V3 = { x: 0, y: 0, z: 1 };
    let nrm = sub(out, { x: tip.x * dot(out, tip), y: tip.y * dot(out, tip), z: tip.z * dot(out, tip) });
    if (Math.hypot(nrm.x, nrm.y, nrm.z) < 1e-3) nrm = { x: 0, y: 1, z: 0 };
    nrm = norm(nrm);
    const phi = rad((rnd() * 2 - 1) * VINES.strandRoll);
    const w = cross(tip, nrm);
    const ny = norm({
      x: nrm.x * Math.cos(phi) + w.x * Math.sin(phi),
      y: nrm.y * Math.cos(phi) + w.y * Math.sin(phi),
      z: nrm.z * Math.cos(phi) + w.z * Math.sin(phi),
    });
    const nz = cross(tip, ny);
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(tip.x, tip.y, tip.z), new THREE.Vector3(ny.x, ny.y, ny.z), new THREE.Vector3(nz.x, nz.y, nz.z));
    const e = new THREE.Euler().setFromRotationMatrix(basis, "YXZ");
    const half = { x: (LEAF_L / 2) * sc, y: LEAF_T / 2, z: (LEAF_W / 2) * sc };
    // 叶基（轮廓 x = −0.58 处）落在藤上：中心沿叶尖方向前移 0.58 个半长
    return {
      center: { x: p.x + tip.x * half.x * 0.58, y: p.y + tip.y * half.x * 0.58, z: p.z + tip.z * half.x * 0.58 },
      half,
      yaw: e.y,
      tilt: e.x,
      roll: e.z,
      strand: true,
      slot: pickSlot(),
    };
  };

  /** 沿路径按随机间距挂叶子；叶子最低点低于 minY 就停。tuft > 0 时在藤的下端再攒一小簇叶子（离茎 ±tuftSpread m），这是窗边台面和光斑南半边的叶影来源。 */
  const dress = (path: V3[], minY: number, tuft = 0) => {
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y, path[i]!.z - path[i - 1]!.z));
    const total = cum[cum.length - 1]!;
    const at = (s: number) => {
      let i = 1;
      while (i < cum.length - 1 && cum[i]! < s) i++;
      const t = (s - cum[i - 1]!) / Math.max(1e-9, cum[i]! - cum[i - 1]!);
      const a = path[i - 1]!;
      const b = path[i]!;
      return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }, d: norm({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }) };
    };
    const fits = (l: Leaf) => l.center.y + leafExtent(l).min.y >= minY;
    let lastS = 0;
    let end = at(0);
    for (let s = lerp(VINES.strandStep, rnd()) * 0.6; s <= total; s += lerp(VINES.strandStep, rnd())) {
      const { p, d } = at(s);
      const leaf = strandLeaf(p, d);
      if (!fits(leaf)) break;
      leaves.push(leaf);
      lastS = s;
      end = { p, d };
    }
    for (let k = 0; k < tuft; k++) {
      const p = { x: end.p.x + (rnd() * 2 - 1) * VINES.tuftSpread, y: end.p.y + rnd() * VINES.tuftRise, z: end.p.z + (rnd() * 2 - 1) * 0.05 };
      const leaf = strandLeaf(p, norm({ x: (rnd() * 2 - 1) * 0.5, y: -1, z: (rnd() - 0.3) * 0.3 }), VINES.tuftScale);
      if (fits(leaf)) leaves.push(leaf);
    }
    // 细茎：路径上到最后一片叶子之后 4 cm 的那一段
    const keep = Math.min(total, lastS + 0.04);
    const kept: V3[] = [];
    for (let i = 0; i < path.length; i++) {
      if (cum[i]! <= keep) kept.push(path[i]!);
    }
    if (kept.length < path.length && keep > cum[kept.length - 1]!) kept.push(at(keep).p);
    for (let i = 1; i < kept.length; i++) stems.push({ a: kept[i - 1]!, b: kept[i]! });
    return kept;
  };

  const top = VINES.y - 0.02; // 细茎插进横条 2 cm
  /** 垂下的藤：从 (x0, z0) 出发，横向按 S 形摆动（上端不动，越往下摆得越开），z 也有轻微的漂移。 */
  const hanging = (kind: Strand["kind"], x0: number, z0: number, length: number, minY: number, tuft = 0) => {
    const amp = lerp(VINES.sway, rnd()) * (rnd() < 0.5 ? -1 : 1);
    const cycles = 0.7 + rnd() * 0.5;
    const phase = rnd();
    const zAmp = (rnd() * 2 - 1) * 0.03;
    const path = sample((u) => ({ x: x0 + amp * Math.sin(2 * Math.PI * (u * cycles + phase)) * smooth(0, 0.35, u), y: top - u * length, z: z0 + zAmp * Math.sin(2 * Math.PI * u) }), length);
    strands.push({ kind, path: dress(path, minY, tuft) });
  };
  /** 斜藤：沿窗楣 / 窗框角斜着走 diagLen，带一点弯；方向朝洞内（离边近）或随机（但整条路径不出窗洞 ±0.2 m）。 */
  const diagonal = (o: Opening, k: number) => {
    const west = k % 2 === 0;
    const x0 = west ? o.from + 0.15 + rnd() * 0.5 : o.to - 0.15 - rnd() * 0.5;
    const length = lerp(VINES.diagLen, rnd());
    const ang = rad(lerp(VINES.diagAngle, rnd()));
    const dir = west ? 1 : -1; // 朝洞内走
    const z0 = outer + (rnd() < 0.5 ? VINES.strandZ : VINES.sideZ[0]);
    const bend = (rnd() * 2 - 1) * 0.08;
    const path = sample(
      (u) => ({
        x: x0 + dir * Math.cos(ang) * length * u,
        y: top - Math.sin(ang) * length * u - bend * Math.sin(Math.PI * u) - 0.04 * u * u,
        z: z0,
      }),
      length,
    );
    strands.push({ kind: "diag", path: dress(path, VINES.fringeMinY) });
  };

  for (const o of windowsOf(layout)) {
    // 下垂的流苏：fringeStrands 条在窗洞东侧 85 % 的范围里分层均匀散开（叶影向西漂 1–1.5 m，要遮住台面和光斑南半边就得在这里），
    // 全挂在最前一根横条（z = 外皮 + 1.48：这样台面上才有影，见 layout.ts 的 VINES 注释）；叶子垂到 y ≈ 2.1–2.3，下端攒一簇叶子
    const x0 = o.from + 0.85;
    const slot = (o.to + 0.6 - x0) / VINES.fringeStrands;
    for (let k = 0; k < VINES.fringeStrands; k++) {
      const x = x0 + (k + rnd()) * slot;
      const z = outer + VINES.sideZ[1];
      hanging("fringe", x, z, lerp(VINES.fringeLen, rnd()), VINES.strandMinY, VINES.tuft);
    }
    // 窗洞两侧的长藤：西侧一条在洞内，其余在东缘以外（叶影向西漂）；挂在第 3 / 4 根横条下，垂到 strandMinY
    for (let k = 0; k < VINES.sideStrands; k++) {
      const west = k === 0;
      const x = west ? o.from + lerp(VINES.sideInset, rnd()) : o.to + lerp(VINES.sideEastOut, rnd()) - (k === 1 ? 0.45 : 0);
      const z = outer + VINES.sideZ[k % VINES.sideZ.length]!;
      hanging("side", x, z, lerp(VINES.sideLen, rnd()), VINES.strandMinY, VINES.tuftSide);
    }
    for (let k = 0; k < VINES.diagStrands; k++) diagonal(o, k);
  }
  return { leaves, stems, strands };
}

export const vineLeaves = (layout: Layout): Leaf[] => generate(layout).leaves;
export const vineStems = (layout: Layout): Stem[] => generate(layout).stems;
export const vineStrands = (layout: Layout): Strand[] => generate(layout).strands;

/**
 * 藤架木梁（轴对齐盒）：每扇窗两根托臂从墙里（插入 embed）挑出，托臂顶在横条之下 2 cm 处与横条互相插入 2 cm；
 * 横条沿 x，等距排开，第一根离墙面 2 cm 不接触，最后一根在前沿。
 */
export function trellisBoxes(layout: Layout): Aabb[] {
  const outer = outerZ(layout);
  const [armW, armH] = VINES.arm;
  const top = VINES.y;
  const out: Aabb[] = [];
  for (const r of trellisRects(layout)) {
    const o0 = r.x0;
    const span = r.x1 - r.x0;
    for (let i = 0; i < VINES.arms; i++) {
      const cx = o0 + (span * (i + 0.5)) / VINES.arms;
      out.push({
        min: { x: cx - armW / 2, y: top - 0.02 - armH, z: outer - VINES.embed },
        max: { x: cx + armW / 2, y: top - 0.02, z: outer + VINES.depth },
      });
    }
    for (let k = 0; k < VINES.bars; k++) {
      const cz = outer + 0.04 + ((VINES.depth - 0.06) * k) / (VINES.bars - 1);
      out.push({
        min: { x: r.x0, y: top - VINES.bar, z: cz - VINES.bar / 2 },
        max: { x: r.x1, y: top, z: cz + VINES.bar / 2 },
      });
    }
  }
  return out;
}

/** 藤架（叶子 + 木梁 + 细茎）的世界包围盒：阴影相机要把它并进覆盖范围（env/lights.ts 的 unionBounds）。 */
export function vinesBounds(layout: Layout): Aabb {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const grow = (lo: V3, hi: V3) => {
    for (const k of ["x", "y", "z"] as const) {
      min[k] = Math.min(min[k], lo[k]);
      max[k] = Math.max(max[k], hi[k]);
    }
  };
  for (const b of trellisBoxes(layout)) grow(b.min, b.max);
  const g = generate(layout);
  const r = VINES.stem;
  for (const s of g.stems) grow({ x: Math.min(s.a.x, s.b.x) - r, y: Math.min(s.a.y, s.b.y) - r, z: Math.min(s.a.z, s.b.z) - r }, { x: Math.max(s.a.x, s.b.x) + r, y: Math.max(s.a.y, s.b.y) + r, z: Math.max(s.a.z, s.b.z) + r });
  for (const l of g.leaves) {
    const e = leafExtent(l);
    grow({ x: l.center.x + e.min.x, y: l.center.y + e.min.y, z: l.center.z + e.min.z }, { x: l.center.x + e.max.x, y: l.center.y + e.max.y, z: l.center.z + e.max.z });
  }
  return { min, max };
}

/**
 * 藤的"遮光体积"：每扇窗一个轴对齐盒，包住这扇窗的藤架木梁、叶子和细茎（含垂下的藤条和下端的叶簇），外扩 margin。
 * 着色器（env/cel.ts 的 VINE_MASK）沿阳光方向从地板 / 台面片元出发对这些盒子做解析的射线求交：只有射线穿过藤的体积时，叶影才被打碎成透光斑点；
 * 窗梃、栏杆这类笔直的影子不经过藤，保持干净的带。归属按叶子 / 细茎 / 木梁的中心离哪扇窗的中心近（窗间距 3.3 m，东侧垂藤最多伸出窗洞东缘 0.85 m，不会串窗）。
 */
export function vineVolumes(layout: Layout, margin = 0.05): Aabb[] {
  const wins = windowsOf(layout);
  const cx = (i: number) => (wins[i]!.from + wins[i]!.to) / 2;
  const nearest = (x: number) => {
    let best = 0;
    for (let i = 1; i < wins.length; i++) if (Math.abs(x - cx(i)) < Math.abs(x - cx(best))) best = i;
    return best;
  };
  const boxes = wins.map(() => ({ min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } }));
  const grow = (i: number, lo: V3, hi: V3) => {
    for (const k of ["x", "y", "z"] as const) {
      boxes[i]!.min[k] = Math.min(boxes[i]!.min[k], lo[k]);
      boxes[i]!.max[k] = Math.max(boxes[i]!.max[k], hi[k]);
    }
  };
  for (const b of trellisBoxes(layout)) grow(nearest((b.min.x + b.max.x) / 2), b.min, b.max);
  const g = generate(layout);
  const r = VINES.stem;
  for (const s of g.stems) grow(nearest((s.a.x + s.b.x) / 2), { x: Math.min(s.a.x, s.b.x) - r, y: Math.min(s.a.y, s.b.y) - r, z: Math.min(s.a.z, s.b.z) - r }, { x: Math.max(s.a.x, s.b.x) + r, y: Math.max(s.a.y, s.b.y) + r, z: Math.max(s.a.z, s.b.z) + r });
  for (const l of g.leaves) {
    const e = leafExtent(l);
    grow(nearest(l.center.x), { x: l.center.x + e.min.x, y: l.center.y + e.min.y, z: l.center.z + e.min.z }, { x: l.center.x + e.max.x, y: l.center.y + e.max.y, z: l.center.z + e.max.z });
  }
  return boxes.map((b) => ({ min: { x: b.min.x - margin, y: b.min.y - margin, z: b.min.z - margin }, max: { x: b.max.x + margin, y: b.max.y + margin, z: b.max.z + margin } }));
}

// 登记给地板 / 台面着色器的藤遮罩（env/cel.ts 的 VINE_MASK；那边不能直接 import 这个文件，见 setVineVolumeSource）
setVineVolumeSource(() => vineVolumes(LAYOUT, VINE_MASK.margin));

const boxGeo = (b: Aabb) =>
  new THREE.BoxGeometry(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z).translate((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);

/** 一段细茎：四棱柱（不封端，8 个三角面），两端各多伸 2 mm，转角处不留缝。 */
const stemGeo = (s: Stem) => {
  const a = new THREE.Vector3(s.a.x, s.a.y, s.a.z);
  const b = new THREE.Vector3(s.b.x, s.b.y, s.b.z);
  const len = a.distanceTo(b) + 0.004;
  const g = new THREE.CylinderGeometry((VINES.stem / 2) * Math.SQRT2, (VINES.stem / 2) * Math.SQRT2, len, 4, 1, true).rotateY(Math.PI / 4);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
};

/**
 * 叶子的阴影通道材质：每个顶点带一个"叶心"属性（leafCenter，网格对象空间），顶点着色器把顶点向叶心收缩到 VINES.shadowScale 倍。
 * three r187 的 WebGLShadowMap.getDepthMaterial 对平行光取 object.customDepthMaterial，随后仍按 material.side / shadowSide 设 side
 * （普通材质 FrontSide → 阴影通道渲染 BackSide），所以 lights.ts 里"渲染背面 + 正偏移"的约定对这个材质照样成立；
 * 深度写进深度纹理（PCF），RGBA 打包只是形式上的（depthPacking 不影响深度纹理）。
 */
export function leafShadowMaterial(): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.name = "vine-leaf-shadow";
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uLeafShrink = { value: VINES.shadowScale };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", ["#include <common>", "attribute vec3 leafCenter;", "uniform float uLeafShrink;"].join("\n"))
      .replace("#include <begin_vertex>", ["#include <begin_vertex>", "transformed = leafCenter + (transformed - leafCenter) * uLeafShrink;"].join("\n"));
  };
  m.customProgramCacheKey = () => "vine-leaf-shadow-v1";
  return m;
}

/**
 * 叶子按叶色各合并成一个网格（三个绘制调用，投影、受影）；细茎和木梁各一个（不投影）。不描边：太密，描出来是一团。
 * 木梁不投影：细直的梁影会在地板上画出一格一格的"梯子"，盖过叶影；细茎只有 0.8 cm，薄于投影体的下限。斑驳的光只由叶片产生。
 */
export function buildVines(layout: Layout): THREE.Group {
  const group = new THREE.Group();
  group.name = "vines";

  const unit = leafGeometry();
  const all = vineLeaves(layout);
  const shadowMat = leafShadowMaterial();
  for (const slot of LEAF_SLOTS) {
    const geos = all
      .filter((l) => l.slot === slot)
      .map((l) => {
        const g = unit.clone().applyMatrix4(leafMatrix(l));
        const n = g.getAttribute("position").count;
        const c = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) c.set([l.center.x, l.center.y, l.center.z], i * 3);
        g.setAttribute("leafCenter", new THREE.BufferAttribute(c, 3));
        return g;
      });
    if (!geos.length) continue;
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error(`vines: mergeGeometries failed for ${slot}`);
    const mesh = new THREE.Mesh(merged, celDeferredMaterial(slot));
    mesh.name = `vine-leaves.${slot}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = shadowMat; // 阴影里的叶子缩到 VINES.shadowScale 倍（layout.ts）
    group.add(mesh);
  }

  const stemMerged = mergeGeometries(vineStems(layout).map(stemGeo));
  if (!stemMerged) throw new Error("vines: mergeGeometries failed for stems");
  const stems = new THREE.Mesh(stemMerged, celDeferredMaterial("vineStem"));
  stems.name = "vine-stems";
  stems.castShadow = false;
  stems.receiveShadow = true;

  const beamMerged = mergeGeometries(trellisBoxes(layout).map(boxGeo));
  if (!beamMerged) throw new Error("vines: mergeGeometries failed for beams");
  const beams = new THREE.Mesh(beamMerged, celDeferredFor("woodHoney"));
  beams.name = "vine-beams";
  beams.castShadow = false;
  beams.receiveShadow = true;

  group.add(stems, beams);
  // 藤在窗外，从室内看大半被窗框、窗帘、台面上的东西挡住：推迟到家具和建筑细部之后画（env/renderOrder.ts；材质因此是推迟档的那一份）
  deferToTier("vines", group.children as THREE.Mesh[]);
  return group;
}
