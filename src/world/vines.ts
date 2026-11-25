import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, VINES, type Layout, type Opening, type Rect } from "../layout";
import type { V3 } from "../camera/math";
import { celFor, celMaterial } from "../env/cel";
import { mulberry32 } from "../env/outdoor";
import type { Aabb } from "../env/lights";

/**
 * 窗外藤架：每扇南窗上方一个木架（两根托臂 + 几根横条），架上铺一层叶子，前沿垂下几条藤。
 * 叶子是真实的投影体，烘进那张一次性阴影贴图，地板上就有了透过藤叶的斑驳阳光，运行时不花钱。
 * 所有尺寸在 layout.ts 的 VINES（以及为什么取这些数）；这里只有生成逻辑。
 *
 * 阴影规则（见 env/lights.ts）：叶子是封闭体、最薄处 ≥ 2 cm；叶子飘在木梁之上、离墙面 ≥ 2 cm，不与任何受光面下 1.5 cm 内的面重合；
 * 木梁插进墙里 ≥ 2 cm（托臂）或与墙完全不接触（横条）。
 */

/** 一片叶子：椭球，半轴 x = 叶长、y = 叶厚、z = 叶宽（局部坐标），朝向 = 绕 y 的 yaw、绕叶长轴的 tilt、绕叶厚轴的 roll（YXZ 顺序）。 */
export type Leaf = {
  center: V3;
  half: V3;
  yaw: number;
  tilt: number;
  /** 垂下的藤叶用：把叶长轴转到接近竖直。 */
  roll: number;
  /** 是否挂在垂下的藤条上（否则铺在藤架顶上）。 */
  strand: boolean;
};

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

/** 每扇窗上铺叶子的藤架矩形：x 取窗洞宽加两侧的 pad，z 从离墙面 leafFrom（≥ 叶子最大半长 0.094 + 2 cm 间隙）到挑出的前沿。 */
export function trellisRects(layout: Layout): Rect[] {
  const z0 = outerZ(layout) + VINES.leafFrom;
  return windowsOf(layout).map((o) => ({ x0: o.from + VINES.pad[0], x1: o.to + VINES.pad[1], z0, z1: outerZ(layout) + VINES.depth }));
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const [LEAF_L, LEAF_W, LEAF_T] = VINES.leaf;

/** 同一个种子得到同一批叶子（纯函数）。 */
export function vineLeaves(layout: Layout): Leaf[] {
  const rnd = mulberry32(VINES.seed);
  const out: Leaf[] = [];
  const outer = outerZ(layout);

  // 铺在藤架上的叶子：位置在矩形内均匀，叶层抬在木梁之上，朝向随机，倾角 ±25°
  for (const r of trellisRects(layout)) {
    const n = Math.round(VINES.density * (r.x1 - r.x0) * (r.z1 - r.z0));
    for (let i = 0; i < n; i++) {
      const s = 0.85 + rnd() * 0.4; // 叶片大小的随机缩放
      out.push({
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
      });
    }
  }

  // 垂下的藤条，成簇：每扇窗 clumps 个簇心（窗洞内均匀），strands 条藤按簇心 ± clumpSpread 分布；
  // 每条藤从藤架前沿往下，每 strandStep 一片叶，长度随机（最长到 strandMinY，叶子最低点不低于它）。成簇比均匀散布更像垂挂的枝叶。
  for (const o of windowsOf(layout)) {
    const centers = Array.from({ length: VINES.clumps }, () => o.from + 0.15 + rnd() * (o.to - o.from - 0.3));
    for (let k = 0; k < VINES.strands; k++) {
      const x = centers[k % VINES.clumps]! + (rnd() * 2 - 1) * VINES.clumpSpread;
      const z = outer + VINES.strandZ;
      const reach = 0.45 + rnd() * 0.55; // 这条藤垂到最大长度的几分之几
      const yEnd = VINES.y - (VINES.y - 0.04 - VINES.strandMinY) * reach;
      for (let y = VINES.y - 0.04; y >= yEnd; y -= VINES.strandStep) {
        const s = VINES.strandScale[0] + rnd() * (VINES.strandScale[1] - VINES.strandScale[0]);
        const leaf: Leaf = {
          center: { x: x + (rnd() - 0.5) * 0.1, y, z: z + (rnd() - 0.5) * 0.1 },
          half: { x: (LEAF_L / 2) * s, y: LEAF_T / 2, z: (LEAF_W / 2) * s },
          yaw: rnd() * Math.PI * 2,
          tilt: rad((rnd() * 2 - 1) * 15),
          roll: rad((rnd() < 0.5 ? -1 : 1) * (65 + rnd() * 25)),
          strand: true,
        };
        if (leaf.center.y - extentY(leaf) < VINES.strandMinY) break;
        out.push(leaf);
      }
    }
  }
  return out;
}

/** 旋转后的椭球在世界 y 方向的半高：矩阵第二行（旋转 × 缩放）的模长。 */
function extentY(l: Leaf): number {
  const m = leafMatrix(l).elements;
  return Math.hypot(m[1]!, m[5]!, m[9]!);
}
/** 旋转后的椭球在世界三个方向的半尺寸。 */
function extents(l: Leaf): V3 {
  const m = leafMatrix(l).elements;
  return { x: Math.hypot(m[0]!, m[4]!, m[8]!), y: Math.hypot(m[1]!, m[5]!, m[9]!), z: Math.hypot(m[2]!, m[6]!, m[10]!) };
}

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

/** 藤架（叶子 + 木梁）的世界包围盒：阴影相机要把它并进覆盖范围（env/lights.ts 的 unionBounds）。 */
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
  for (const l of vineLeaves(layout)) {
    const e = extents(l);
    grow({ x: l.center.x - e.x, y: l.center.y - e.y, z: l.center.z - e.z }, { x: l.center.x + e.x, y: l.center.y + e.y, z: l.center.z + e.z });
  }
  return { min, max };
}

/** 叶子和木梁各合并成一个网格（两个绘制调用）。不描边：太密，描出来是一团。 */
export function buildVines(layout: Layout): THREE.Group {
  const group = new THREE.Group();
  group.name = "vines";

  // 低面数椭球：八面体细分一次（32 个三角面）；顶点落在三条轴上，所以叶厚在叶心处恰为 VINES.leaf[2]
  const unit = new THREE.OctahedronGeometry(1, 1);
  const leafGeos = vineLeaves(layout).map((l) => unit.clone().applyMatrix4(leafMatrix(l)));
  const leafMerged = mergeGeometries(leafGeos);
  if (!leafMerged) throw new Error("vines: mergeGeometries failed for leaves");
  const leaves = new THREE.Mesh(leafMerged, celMaterial("leaf"));
  leaves.name = "vine-leaves";
  leaves.castShadow = true;
  leaves.receiveShadow = true;

  const beamGeos = trellisBoxes(layout).map((b) =>
    new THREE.BoxGeometry(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z).translate(
      (b.min.x + b.max.x) / 2,
      (b.min.y + b.max.y) / 2,
      (b.min.z + b.max.z) / 2,
    ),
  );
  const beamMerged = mergeGeometries(beamGeos);
  if (!beamMerged) throw new Error("vines: mergeGeometries failed for beams");
  const beams = new THREE.Mesh(beamMerged, celFor("woodHoney"));
  beams.name = "vine-beams";
  // 木梁不投影：细直的梁影会在地板上画出一格一格的"梯子"，盖过叶影。斑驳的光只由叶片产生。
  beams.castShadow = false;
  beams.receiveShadow = true;

  group.add(leaves, beams);
  return group;
}
