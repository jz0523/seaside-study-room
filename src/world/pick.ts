import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type AssetLibrary } from "./assets";
import { type Placement } from "./placements";

/**
 * 家具拾取：逐件摆放的包围盒粗筛 + 该件资产自己的三角面精确求交。
 *
 * 为什么不用 three 的 Raycaster：家具按（槽位 × 是否投影）合并成了批次网格，Raycaster 对批次只能逐个三角面去试
 * （实测一次拾取 1.8–2.1 ms，见 main.ts）。这里把射线变换到资产局部空间，只碰射线穿过其包围盒的那一两件。
 * 语义与对批次网格用 Raycaster 完全相同：只算正面（材质都是 FrontSide）、取最近的一个命中。
 * 不引入 three-mesh-bvh：单件最多几千面，粗筛之后每次只剩一两件。
 */

type Vec3 = { x: number; y: number; z: number };

export type PickIndex = {
  /** 条目数 = 资产在库里、且不是"踩在脚下的东西"（ASSET_SPECS 的 underfoot：地毯）的摆放数。库里没有的资产没有条目，和 buildStaticBatch 跳过的是同一批。 */
  count: number;
  /** 条目 → 在传入的 placements 数组里的下标。 */
  placement: Int32Array;
  /** 传入的 placements 数组的下标 → 那件摆放的 replaces（它取代的座位或障碍物 id；摆件为 null）。拾取据此判断"点中的这件家具是不是能坐的"（world/picking.ts）。 */
  replaces: (string | null)[];
  /** 世界 AABB（资产局部包围盒按 yaw 旋转后取包围，再平移），每条 6 个数：minX, minY, minZ, maxX, maxY, maxZ。 */
  boxes: Float64Array;
  /** 逆变换，每条 5 个数：x, y, z, cos yaw, sin yaw。局部 = 绕 Y 转 −yaw（世界 − (x, y, z)）：局部 x = dx cos − dz sin，局部 z = dx sin + dz cos（pickFurniture 里对射线的起点和方向各做一次）。 */
  inverse: Float64Array;
  /** 条目 → 资产局部包围盒（6 个数，同上顺序）；同种资产的摆放共用同一个数组。 */
  localBoxes: Float64Array[];
  /** 条目 → 资产局部三角面（每面 9 个数：a, b, c 三个顶点）；每种资产只建一次，所有摆放共用。 */
  tris: Float32Array[];
  /** 暂存（pickFurniture 用，调用之间不保留含义）：候选条目和它们的进入距离，按进入距离升序。 */
  order: Int32Array;
  enter: Float64Array;
};

export type PickHit = { distance: number; point: Vec3; placementIndex: number };

/** 包围盒往外放这么多（米）：盒子是双精度变换出来的，求交在局部空间做，两边的舍入不许让贴着盒面的命中被粗筛掉。 */
const PAD = 1e-5;

/** 资产的全部零件 → 一个局部三角面数组（零件之间不分：拾取不关心槽位、是否投影、是否描边）。 */
function assetTriangles(parts: NonNullable<ReturnType<AssetLibrary["get"]>>): Float32Array {
  let n = 0;
  for (const p of parts) n += (p.geometry.index ? p.geometry.index.count : p.geometry.getAttribute("position").count) * 3;
  const out = new Float32Array(n);
  let w = 0;
  for (const p of parts) {
    const pos = p.geometry.getAttribute("position");
    const idx = p.geometry.index;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i++) {
      const v = idx ? idx.getX(i) : i;
      out[w++] = pos.getX(v);
      out[w++] = pos.getY(v);
      out[w++] = pos.getZ(v);
    }
  }
  return out;
}

function boundsOf(tris: Float32Array): Float64Array {
  const b = new Float64Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  for (let i = 0; i < tris.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const v = tris[i + a]!;
      if (v < b[a]!) b[a] = v;
      if (v > b[a + 3]!) b[a + 3] = v;
    }
  for (let a = 0; a < 3; a++) {
    b[a] -= PAD;
    b[a + 3] += PAD;
  }
  return b;
}

/**
 * 建拾取索引。摆放的变换与 buildStaticBatch 相同：先绕 Y 转 yaw，再平移到 (x, y, z)。
 * 库里没有的资产跳过（不警告：批次那边已经警告过一次）。
 * 地毯（ASSET_SPECS[...].underfoot）也跳过：射线穿过它打到下面的地板，点地毯 = 走到那里；否则它是"一件点不出座位的家具"，整块地毯都点不动。
 * 头顶的东西（ASSET_SPECS[...].overhead：阳伞、椰子树）同样跳过：点伞面 = 点伞下的躺椅或地板。
 */
export function buildPickIndex(lib: AssetLibrary, placements: readonly Placement[]): PickIndex {
  const perAsset = new Map<AssetId, { tris: Float32Array; box: Float64Array }>();
  const which: number[] = [];
  for (let i = 0; i < placements.length; i++) if (lib.has(placements[i]!.asset) && !ASSET_SPECS[placements[i]!.asset]?.underfoot && !ASSET_SPECS[placements[i]!.asset]?.overhead) which.push(i);
  const count = which.length;
  const index: PickIndex = {
    count,
    placement: Int32Array.from(which),
    replaces: placements.map((p) => p.replaces),
    boxes: new Float64Array(count * 6),
    inverse: new Float64Array(count * 5),
    localBoxes: [],
    tris: [],
    order: new Int32Array(count),
    enter: new Float64Array(count),
  };
  for (let e = 0; e < count; e++) {
    const p = placements[which[e]!]!;
    let a = perAsset.get(p.asset);
    if (!a) {
      const tris = assetTriangles(lib.get(p.asset)!);
      perAsset.set(p.asset, (a = { tris, box: boundsOf(tris) }));
    }
    index.tris.push(a.tris);
    index.localBoxes.push(a.box);
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    index.inverse.set([p.x, p.y, p.z, c, s], e * 5);
    // 局部盒的四个水平角转到世界（rotateY：x' = x cos + z sin，z' = −x sin + z cos），取包围
    const b = a.box;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < 4; k++) {
      const lx = b[k & 1 ? 3 : 0]!;
      const lz = b[k & 2 ? 5 : 2]!;
      const wx = lx * c + lz * s;
      const wz = -lx * s + lz * c;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
    }
    index.boxes.set([p.x + minX, p.y + b[1]!, p.z + minZ, p.x + maxX, p.y + b[4]!, p.z + maxZ], e * 6);
  }
  return index;
}

/**
 * 射线对 AABB 的 slab 测试。返回进入距离（起点在盒内为 0）；不相交或盒子整个在身后返回 −1。
 * 方向分量为 0 时不做除法（0 × ∞ 会出 NaN）：只看起点在不在那一对面之间。
 */
function slab(b: Float64Array, k: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  let t0 = 0;
  let t1 = Infinity;
  if (dx !== 0) {
    const a = (b[k]! - ox) / dx;
    const c = (b[k + 3]! - ox) / dx;
    if (a < c) {
      if (a > t0) t0 = a;
      if (c < t1) t1 = c;
    } else {
      if (c > t0) t0 = c;
      if (a < t1) t1 = a;
    }
    if (t0 > t1) return -1;
  } else if (ox < b[k]! || ox > b[k + 3]!) return -1;
  if (dy !== 0) {
    const a = (b[k + 1]! - oy) / dy;
    const c = (b[k + 4]! - oy) / dy;
    if (a < c) {
      if (a > t0) t0 = a;
      if (c < t1) t1 = c;
    } else {
      if (c > t0) t0 = c;
      if (a < t1) t1 = a;
    }
    if (t0 > t1) return -1;
  } else if (oy < b[k + 1]! || oy > b[k + 4]!) return -1;
  if (dz !== 0) {
    const a = (b[k + 2]! - oz) / dz;
    const c = (b[k + 5]! - oz) / dz;
    if (a < c) {
      if (a > t0) t0 = a;
      if (c < t1) t1 = c;
    } else {
      if (c > t0) t0 = c;
      if (a < t1) t1 = a;
    }
    if (t0 > t1) return -1;
  } else if (oz < b[k + 2]! || oz > b[k + 5]!) return -1;
  return t0;
}

/** 不传 out 时结果写在这里：下一次调用会覆盖它，要留着就自己传 out。 */
const scratch: PickHit = { distance: 0, point: { x: 0, y: 0, z: 0 }, placementIndex: -1 };

/**
 * 射线（origin，单位向量 dir，世界坐标）打到的最近的家具表面；没有返回 null。只算正面（三角面逆时针的一面朝着射线来的方向）。
 * placementIndex 是建索引时传入的 placements 数组的下标。
 * 分配：源码里循环不创建任何对象，结果写进 out 并返回它。引擎层面不保证是零——slab 返回的进入距离是 double，V8 没有把 slab 内联进来时，
 * 射线每穿过一个包围盒就装箱一个 HeapNumber（没穿过时返回的 −1 是小整数，不装箱）。审查实测（2026-11-25，Node 22，真实的家具库和摆放，100 万次拾取）
 * 约 58 字节 / 次。悬停每 3 帧拾取一次，60 fps 下约 1.2 kB / s，新生代几十分钟才多回收一次，可以接受；
 * 把 slab 手工内联进两个调用点能去掉它，代价是 40 行重复两遍，没有做。
 */
export function pickFurniture(index: PickIndex, origin: Vec3, dir: Vec3, out: PickHit = scratch): PickHit | null {
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z;
  const { boxes, order, enter, inverse } = index;

  // 粗筛：射线穿过哪些世界包围盒；候选按进入距离插入排序（候选通常只有几个）
  let n = 0;
  for (let e = 0; e < index.count; e++) {
    const t = slab(boxes, e * 6, ox, oy, oz, dx, dy, dz);
    if (t < 0) continue;
    let j = n++;
    while (j > 0 && enter[j - 1]! > t) {
      enter[j] = enter[j - 1]!;
      order[j] = order[j - 1]!;
      j--;
    }
    enter[j] = t;
    order[j] = e;
  }

  let best = Infinity;
  let bestEntry = -1;
  for (let i = 0; i < n; i++) {
    if (enter[i]! >= best) break; // 已有更近的命中：这个盒子和它后面的都更远
    const e = order[i]!;
    // 射线变到资产局部空间（刚体变换：距离不变，t 可以直接和世界里的比）
    const k = e * 5;
    const c = inverse[k + 3]!;
    const s = inverse[k + 4]!;
    const wx = ox - inverse[k]!;
    const wz = oz - inverse[k + 2]!;
    const lox = wx * c - wz * s;
    const loy = oy - inverse[k + 1]!;
    const loz = wx * s + wz * c;
    const ldx = dx * c - dz * s;
    const ldz = dx * s + dz * c;
    // 局部包围盒比转过的世界盒紧（斜放的长家具）：再筛一次
    const tl = slab(index.localBoxes[e]!, 0, lox, loy, loz, ldx, dy, ldz);
    if (tl < 0 || tl >= best) continue;
    // Möller–Trumbore，剔除背面（det ≤ 0 = 背面或平行）
    const tris = index.tris[e]!;
    for (let q = 0, len = tris.length; q < len; q += 9) {
      const ax = tris[q]!;
      const ay = tris[q + 1]!;
      const az = tris[q + 2]!;
      const e1x = tris[q + 3]! - ax;
      const e1y = tris[q + 4]! - ay;
      const e1z = tris[q + 5]! - az;
      const e2x = tris[q + 6]! - ax;
      const e2y = tris[q + 7]! - ay;
      const e2z = tris[q + 8]! - az;
      const px = dy * e2z - ldz * e2y;
      const py = ldz * e2x - ldx * e2z;
      const pz = ldx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det <= 0) continue;
      const tx = lox - ax;
      const ty = loy - ay;
      const tz = loz - az;
      const u = tx * px + ty * py + tz * pz;
      if (u < 0 || u > det) continue;
      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;
      const v = ldx * qx + dy * qy + ldz * qz;
      if (v < 0 || u + v > det) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (t < 0 || t >= best) continue;
      best = t;
      bestEntry = e;
    }
  }
  if (bestEntry < 0) return null;
  out.distance = best;
  out.point.x = ox + dx * best;
  out.point.y = oy + dy * best;
  out.point.z = oz + dz * best;
  out.placementIndex = index.placement[bestEntry]!;
  return out;
}
