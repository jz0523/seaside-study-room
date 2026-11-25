import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, VINES, type Layout, type Opening, type Rect } from "../layout";
import type { V3 } from "../camera/math";
import { celFor, celMaterial } from "../env/cel";
import { mulberry32 } from "../env/outdoor";
import type { SlotName } from "../env/palette";
import type { Aabb } from "../env/lights";

/**
 * 窗外藤架：每扇南窗上方一个木架（两根托臂 + 几根横条），架上铺一层叶子，前沿垂下细藤，窗洞两侧再各挂几条长藤。
 * 叶子是真实的投影体，烘进那张一次性阴影贴图，地板上就有了透过藤叶的斑驳阳光，运行时不花钱。
 * 所有尺寸在 layout.ts 的 VINES（以及为什么取这些数）；这里只有生成逻辑。
 *
 * 阴影规则（见 env/lights.ts）：叶子是封闭体、最厚处 ≥ 2 cm；叶子飘在木梁之上、离墙面 ≥ 2 cm，不与任何受光面下 1.5 cm 内的面重合；
 * 木梁插进墙里 ≥ 2 cm（托臂）或与墙完全不接触（横条）；细茎只有 1.2 cm，不投影。
 */

/** 叶色槽位：每片叶子按种子随机取一种（颜色见 env/palette.ts）。 */
export const LEAF_SLOTS = ["leafLight", "leaf", "leafOlive"] as const satisfies readonly SlotName[];
export type LeafSlot = (typeof LEAF_SLOTS)[number];

/**
 * 一片叶子：拉长的八面体（局部单位形，见 LEAF_VERTS），尖头朝 +x。局部坐标缩放到半轴 x = 叶长、y = 叶厚、z = 叶宽，
 * 朝向 = 绕 y 的 yaw、绕叶长轴的 tilt、绕叶厚轴的 roll（YXZ 顺序）。
 */
export type Leaf = {
  center: V3;
  half: V3;
  yaw: number;
  tilt: number;
  /** 垂下的藤叶用：把叶长轴转到接近竖直，尖头朝下。 */
  roll: number;
  /** 是否挂在垂下的藤条上（否则铺在藤架顶上）。 */
  strand: boolean;
  slot: LeafSlot;
};

/** 一条垂下的细茎（轴对齐盒，不投影）。 */
export type Stem = Aabb;

// ───────────── 叶子的形状：单位坐标里的凸体 ─────────────
// 两圈四边形截面（x = −0.2 处最宽最厚，x = 0.45 处收窄）加一个尖头（+x）和一个圆钝的基部（−x）：16 个三角面。
// 所有顶点都在单位球内，所以"半轴 = 叶长 / 叶宽 / 叶厚的一半"的椭球永远包得住它（测试和包围盒因此保守）。
// 叶厚：x = −0.2 处全厚 leaf[2]（≥ 3 cm），x = 0.45 处 0.7 倍（≥ 2.2 cm），尖头和基部收成一点。
const RING_A = { x: -0.2, y: 0.979, z: 0.979 };
const RING_B = { x: 0.45, y: 0.7, z: 0.7 }; // 与 RING_A 成比例（0.979 → 0.7）：四边形侧面是平的，整体才是凸体
const TIP: V3 = { x: 1, y: 0, z: 0 };
const BASE: V3 = { x: -0.9, y: 0, z: 0 };
const ring = (r: { x: number; y: number; z: number }): V3[] => [
  { x: r.x, y: r.y, z: 0 },
  { x: r.x, y: 0, z: r.z },
  { x: r.x, y: -r.y, z: 0 },
  { x: r.x, y: 0, z: -r.z },
];
/** 叶子的 6 + 4 + 4 个顶点里去掉重复后的 10 个顶点（局部单位坐标）。 */
export const LEAF_VERTS: readonly V3[] = [TIP, BASE, ...ring(RING_A), ...ring(RING_B)];

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** 叶子的三角面（局部单位坐标，缠绕方向朝外）。 */
function leafTriangles(): Array<[V3, V3, V3]> {
  const A = ring(RING_A);
  const B = ring(RING_B);
  const raw: Array<[V3, V3, V3]> = [];
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    raw.push([BASE, A[k]!, A[k1]!]);
    raw.push([A[k]!, B[k]!, B[k1]!], [A[k]!, B[k1]!, A[k1]!]);
    raw.push([B[k]!, TIP, B[k1]!]);
  }
  // 凸体：内部点（原点附近）到面心的方向与法线同向才是朝外；反了就换两个顶点
  const inside: V3 = { x: -0.1, y: 0, z: 0 };
  return raw.map(([a, b, c]) => {
    const n = cross(sub(b, a), sub(c, a));
    const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 };
    return dot(n, sub(centroid, inside)) >= 0 ? [a, b, c] : [a, c, b];
  });
}
export const LEAF_TRIANGLES = leafTriangles();

/** 叶子凸体的面（局部单位坐标）：n·p ≤ d 为内部。射线求交用（测试里的 hitsLeaf）。 */
export const LEAF_PLANES: ReadonlyArray<{ n: V3; d: number }> = LEAF_TRIANGLES.map(([a, b, c]) => {
  const n0 = cross(sub(b, a), sub(c, a));
  const l = Math.hypot(n0.x, n0.y, n0.z);
  const n = { x: n0.x / l, y: n0.y / l, z: n0.z / l };
  return { n, d: dot(n, a) };
});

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

/** 旋转后的单位球（叶子的外接椭球）在世界三个方向的半尺寸：矩阵每一行（旋转 × 缩放）的模长。 */
function extents(l: Leaf): V3 {
  const m = leafMatrix(l).elements;
  return { x: Math.hypot(m[0]!, m[4]!, m[8]!), y: Math.hypot(m[1]!, m[5]!, m[9]!), z: Math.hypot(m[2]!, m[6]!, m[10]!) };
}

type Generated = { leaves: Leaf[]; stems: Stem[] };

/** 同一个种子得到同一批叶子和茎（纯函数）。 */
function generate(layout: Layout): Generated {
  const rnd = mulberry32(VINES.seed);
  const leaves: Leaf[] = [];
  const stems: Stem[] = [];
  const outer = outerZ(layout);
  const pickSlot = (): LeafSlot => {
    const r = rnd();
    return r < VINES.leafMix[0] ? "leafLight" : r < VINES.leafMix[0] + VINES.leafMix[1] ? "leaf" : "leafOlive";
  };

  // 铺在藤架上的叶子：位置在矩形内均匀，叶层抬在木梁之上，朝向随机，倾角 ±25°
  for (const r of trellisRects(layout)) {
    const n = Math.round(VINES.density * (r.x1 - r.x0) * (r.z1 - r.z0));
    for (let i = 0; i < n; i++) {
      const s = VINES.trellisScale[0] + rnd() * (VINES.trellisScale[1] - VINES.trellisScale[0]); // 叶片大小的随机缩放
      const slot = pickSlot();
      leaves.push({
        center: {
          x: r.x0 + rnd() * (r.x1 - r.x0),
          y: VINES.y + VINES.leafLift[0] + rnd() * (VINES.leafLift[1] - VINES.leafLift[0]),
          z: r.z0 + rnd() * (r.z1 - r.z0),
        },
        half: { x: (LEAF_L / 2) * s, y: LEAF_T / 2, z: (LEAF_W / 2) * s },
        yaw: rnd() * Math.PI * 2,
        tilt: rad((rnd() * 2 - 1) * 25),
        roll: 0,
        strand: false,
        slot,
      });
    }
  }

  /** 一条从横条下沿垂下的藤：x、z 是藤的位置，minY 是叶子最低点的下限，reach 是想垂多长（m）；叶间距 strandStep。 */
  const hang = (x: number, z: number, minY: number, length: number) => {
    const top = VINES.y - 0.04;
    const yEnd = Math.max(top - length, minY);
    let lowest = top;
    for (let y = top; y >= yEnd; y -= VINES.strandStep) {
      const s = VINES.strandScale[0] + rnd() * (VINES.strandScale[1] - VINES.strandScale[0]);
      const leaf: Leaf = {
        center: { x: x + (rnd() - 0.5) * 0.08, y, z: z + (rnd() - 0.5) * 0.08 },
        half: { x: (LEAF_L / 2) * s, y: LEAF_T / 2, z: (LEAF_W / 2) * s },
        yaw: rnd() * Math.PI * 2,
        tilt: rad((rnd() * 2 - 1) * 15),
        // 叶长轴转到接近竖直、尖头朝下（Rz(−90°) 把 +x 转到 −y），再带一点随机的歪
        roll: rad(-(65 + rnd() * 25)),
        strand: true,
        slot: pickSlot(),
      };
      if (leaf.center.y - extents(leaf).y < minY) break;
      leaves.push(leaf);
      lowest = Math.min(lowest, y);
    }
    // 细茎：从横条里（插进 2 cm）一直到最低那片叶子的中心
    const e = VINES.stem / 2;
    stems.push({ min: { x: x - e, y: lowest, z: z - e }, max: { x: x + e, y: VINES.y - 0.02, z: z + e } });
  };

  for (const o of windowsOf(layout)) {
    // 窗边的短流苏，成簇：每扇窗 clumps 个簇心（窗洞内均匀），strands 条藤按簇心 ± clumpSpread 分布；长度随机，最长到 fringeMinY。
    const centers = Array.from({ length: VINES.clumps }, () => o.from + 0.15 + rnd() * (o.to - o.from - 0.3));
    for (let k = 0; k < VINES.strands; k++) {
      const x = centers[k % VINES.clumps]! + (rnd() * 2 - 1) * VINES.clumpSpread;
      const reach = 0.45 + rnd() * 0.55; // 这条藤垂到最大长度的几分之几
      hang(x, outer + VINES.strandZ, VINES.fringeMinY, (VINES.y - 0.04 - VINES.fringeMinY) * reach);
    }
    // 长藤条：挂在窗洞两侧（西、东、再随机一侧），离窗洞边 sideInset，长度 sideLen（受 strandMinY 限制）
    for (let k = 0; k < VINES.sideStrands; k++) {
      const west = k === 0 ? true : k === 1 ? false : rnd() < 0.5;
      const inset = VINES.sideInset[0] + rnd() * (VINES.sideInset[1] - VINES.sideInset[0]);
      const x = west ? o.from + inset : o.to - inset;
      const length = VINES.sideLen[0] + rnd() * (VINES.sideLen[1] - VINES.sideLen[0]);
      hang(x, outer + VINES.strandZ, VINES.strandMinY, length);
    }
  }
  return { leaves, stems };
}

export const vineLeaves = (layout: Layout): Leaf[] => generate(layout).leaves;
export const vineStems = (layout: Layout): Stem[] => generate(layout).stems;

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
  for (const b of g.stems) grow(b.min, b.max);
  for (const l of g.leaves) {
    const e = extents(l);
    grow({ x: l.center.x - e.x, y: l.center.y - e.y, z: l.center.z - e.z }, { x: l.center.x + e.x, y: l.center.y + e.y, z: l.center.z + e.z });
  }
  return { min, max };
}

const boxGeo = (b: Aabb) =>
  new THREE.BoxGeometry(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z).translate((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);

/**
 * 叶子按叶色各合并成一个网格（三个绘制调用，投影、受影）；细茎和木梁各一个（不投影）。不描边：太密，描出来是一团。
 * 木梁不投影：细直的梁影会在地板上画出一格一格的"梯子"，盖过叶影；细茎只有 1.2 cm，薄于投影体的下限。斑驳的光只由叶片产生。
 */
export function buildVines(layout: Layout): THREE.Group {
  const group = new THREE.Group();
  group.name = "vines";

  const unit = leafGeometry();
  const all = vineLeaves(layout);
  for (const slot of LEAF_SLOTS) {
    const geos = all.filter((l) => l.slot === slot).map((l) => unit.clone().applyMatrix4(leafMatrix(l)));
    if (!geos.length) continue;
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error(`vines: mergeGeometries failed for ${slot}`);
    const mesh = new THREE.Mesh(merged, celMaterial(slot));
    mesh.name = `vine-leaves.${slot}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const stemMerged = mergeGeometries(vineStems(layout).map(boxGeo));
  if (!stemMerged) throw new Error("vines: mergeGeometries failed for stems");
  const stems = new THREE.Mesh(stemMerged, celMaterial("leafOlive"));
  stems.name = "vine-stems";
  stems.castShadow = false;
  stems.receiveShadow = true;

  const beamMerged = mergeGeometries(trellisBoxes(layout).map(boxGeo));
  if (!beamMerged) throw new Error("vines: mergeGeometries failed for beams");
  const beams = new THREE.Mesh(beamMerged, celFor("woodHoney"));
  beams.name = "vine-beams";
  beams.castShadow = false;
  beams.receiveShadow = true;

  group.add(stems, beams);
  return group;
}
