import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { type AssetLibrary, type AssetPart } from "./assets";
import { type Placement } from "./placements";
import { buildPickIndex, pickFurniture, toLocal, type PickHit, type PickIndex } from "./pick";

// 手搭的小资产库：不依赖 GLB。资产 id 借用现成的名字（Placement.asset 的类型要求），几何体与真资产无关。
const box = (w: number, h: number, d: number, x = 0, y = h / 2, z = 0) => {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
  g.deleteAttribute("uv");
  return g;
};
const part = (geometry: THREE.BufferGeometry, slot: AssetPart["slot"] = "woodHoney"): AssetPart => ({ slot, geometry, cast: true });
const lib = (): AssetLibrary =>
  new Map<Placement["asset"], AssetPart[]>([
    // 椅子：座面 + 偏在 −z 一侧的椅背（不对称，yaw 转错了测得出来）
    ["chair_spindle_low", [part(box(0.42, 0.06, 0.42, 0, 0.39, 0)), part(box(0.42, 0.5, 0.04, 0, 0.67, -0.19), "fabricCream")]],
    // 灯：圆柱 + 球（曲面、很多斜的三角面；球故意留成带索引的几何体）
    ["lamp_brass", [part(new THREE.CylinderGeometry(0.05, 0.09, 0.3, 12).toNonIndexed().translate(0, 0.15, 0), "brass"), part(new THREE.IcosahedronGeometry(0.16, 1).translate(0.03, 0.4, 0.02), "glow")]],
    // 台面：又长又扁，偏离原点
    ["counter_window", [part(box(3.2, 0.66, 0.5, 0.4, 0.33, 0.1))]],
  ]);
const pl = (asset: Placement["asset"], x: number, y: number, z: number, yaw: number): Placement => ({ asset, x, y, z, yaw, replaces: null });

/** 可复现的随机数（mulberry32）。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 随机场景：yaw ≠ 0 的、y ≠ 0 的（台面上的摆件）、互相重叠的都有；外加一件库里没有的资产。 */
function scene(): Placement[] {
  const r = rng(7);
  const out: Placement[] = [pl("counter_window", 4, 0, 6, 0.3), pl("counter_window", 5.5, 0, 3, Math.PI / 2), pl("book_stack", 4, 0, 4, 0)];
  for (let i = 0; i < 8; i++) out.push(pl("chair_spindle_low", 2 + r() * 5, 0, 2 + r() * 5, (r() - 0.5) * 2 * Math.PI));
  // 台面上的灯（y = 0.66），和落地的灯
  out.push(pl("lamp_brass", 4.2, 0.66, 6.1, 1.1), pl("lamp_brass", 5.5, 0.66, 3.4, -2.2), pl("lamp_brass", 3, 0, 3, 0.7));
  // 两把椅子叠在同一处（包围盒重叠、三角面互相穿插）
  out.push(pl("chair_spindle_low", 6, 0, 6, 0.5), pl("chair_spindle_low", 6.1, 0.1, 6.05, 2.0));
  return out;
}

type Tri = { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; placement: number };

/** 暴力法的三角面表：每件摆放的每个三角面都摊平到世界坐标（双精度），和批次合并时的变换一致（先绕 Y 转 yaw，再平移）。 */
function flatten(l: AssetLibrary, placements: Placement[]): Tri[] {
  const out: Tri[] = [];
  placements.forEach((p, placement) => {
    const parts = l.get(p.asset);
    if (!parts) return;
    const m = new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
    for (const pt of parts) {
      const g = pt.geometry.index ? pt.geometry.toNonIndexed() : pt.geometry;
      const pos = g.getAttribute("position");
      for (let i = 0; i < pos.count; i += 3) {
        const v = (k: number) => new THREE.Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)).applyMatrix4(m);
        out.push({ a: v(0), b: v(1), c: v(2), placement });
      }
    }
  });
  return out;
}

/** 暴力法：逐个三角面求交（three 自己的 Ray.intersectTriangle，剔除背面——和 Raycaster 对 FrontSide 材质的行为相同）。返回每件摆放的最近距离。 */
function brute(tris: Tri[], n: number, origin: THREE.Vector3, dir: THREE.Vector3): { best: number; per: Float64Array } {
  const ray = new THREE.Ray(origin, dir);
  const per = new Float64Array(n).fill(Infinity);
  const hit = new THREE.Vector3();
  let best = Infinity;
  for (const t of tris) {
    if (!ray.intersectTriangle(t.a, t.b, t.c, true, hit)) continue;
    const d = hit.distanceTo(origin);
    if (d < per[t.placement]!) per[t.placement] = d;
    if (d < best) best = d;
  }
  return { best, per };
}

const unit = (r: () => number) => {
  // 球面上均匀
  const z = r() * 2 - 1;
  const a = r() * 2 * Math.PI;
  const s = Math.sqrt(1 - z * z);
  return new THREE.Vector3(s * Math.cos(a), z, s * Math.sin(a));
};

/** 对一批射线逐条核对新拾取和暴力法；返回命中条数。 */
function agree(index: PickIndex, tris: Tri[], n: number, rays: Array<[THREE.Vector3, THREE.Vector3]>): number {
  let hits = 0;
  const out: PickHit = { distance: 0, point: { x: 0, y: 0, z: 0 }, placementIndex: -1 };
  for (const [o, d] of rays) {
    const want = brute(tris, n, o, d);
    const got = pickFurniture(index, o, d, out);
    const where = `ray from (${o.x}, ${o.y}, ${o.z}) along (${d.x}, ${d.y}, ${d.z})`;
    if (want.best === Infinity) {
      expect(got, where).toBeNull();
      continue;
    }
    hits++;
    expect(got, where).not.toBeNull();
    expect(Math.abs(got!.distance - want.best), where).toBeLessThan(1e-6);
    // 命中的那件摆放：暴力法里它自己的最近距离就是全局最近（并列时哪一件都算对）
    expect(want.per[got!.placementIndex]! - want.best, where).toBeLessThan(1e-6);
    const p = o.clone().addScaledVector(d, want.best);
    expect(Math.hypot(got!.point.x - p.x, got!.point.y - p.y, got!.point.z - p.z), where).toBeLessThan(1e-6);
  }
  return hits;
}

describe("buildPickIndex", () => {
  it("one entry per placement whose asset is in the library; placement keeps the index into the array that was passed in", () => {
    const placements = [pl("book_stack", 0, 0, 0, 0), pl("chair_spindle_low", 1, 0, 1, 0), pl("book_stack", 2, 0, 2, 0), pl("lamp_brass", 3, 0, 3, 0)];
    const index = buildPickIndex(lib(), placements);
    expect(index.count).toBe(2);
    expect([...index.placement]).toEqual([1, 3]);
    expect(index.boxes).toHaveLength(12);
    expect(index.inverse).toHaveLength(10);
  });

  it("the world box is the asset's local box rotated by yaw and moved to (x, y, z)", () => {
    const l: AssetLibrary = new Map([["book_stack", [part(box(0.4, 0.8, 0.2))]]]);
    const at = (yaw: number) => [...buildPickIndex(l, [pl("book_stack", 3, 0.66, 5, yaw)]).boxes];
    const close = (got: number[], want: number[]) => got.forEach((v, i) => expect(Math.abs(v - want[i]!), `component ${i}: ${v} vs ${want[i]}`).toBeLessThan(1e-4));
    close(at(0), [2.8, 0.66, 4.9, 3.2, 1.46, 5.1]);
    close(at(Math.PI / 2), [2.9, 0.66, 4.8, 3.1, 1.46, 5.2]); // 转 90°：x 和 z 的跨度互换
    // 转 45°：两个方向的半跨度都是 (0.2 + 0.1) / √2
    const h = 0.3 / Math.SQRT2;
    close(at(Math.PI / 4), [3 - h, 0.66, 5 - h, 3 + h, 1.46, 5 + h]);
  });

  it("the world box contains every triangle of the placement (never tighter than the geometry)", () => {
    const placements = scene();
    const l = lib();
    const index = buildPickIndex(l, placements);
    const tris = flatten(l, placements);
    for (let e = 0; e < index.count; e++) {
      const b = index.boxes.subarray(e * 6, e * 6 + 6);
      for (const t of tris.filter((x) => x.placement === index.placement[e]))
        for (const v of [t.a, t.b, t.c]) {
          expect(v.x >= b[0]! && v.x <= b[3]!).toBe(true);
          expect(v.y >= b[1]! && v.y <= b[4]!).toBe(true);
          expect(v.z >= b[2]! && v.z <= b[5]!).toBe(true);
        }
    }
  });

  it("toLocal undoes the placement transform (translate back, then rotate by −yaw)", () => {
    const placements = scene();
    const index = buildPickIndex(lib(), placements);
    const local = new THREE.Vector3(0.21, 0.92, -0.21); // 椅背的一个角
    const got = { x: 0, y: 0, z: 0 };
    for (let e = 0; e < index.count; e++) {
      const p = placements[index.placement[e]!]!;
      const world = local.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x, p.y, p.z));
      toLocal(index, e, world, got);
      expect(Math.hypot(got.x - local.x, got.y - local.y, got.z - local.z)).toBeLessThan(1e-12);
    }
  });

  it("placements of the same asset share one triangle array (built once per asset)", () => {
    const index = buildPickIndex(lib(), [pl("chair_spindle_low", 0, 0, 0, 0), pl("chair_spindle_low", 2, 0, 0, 1), pl("lamp_brass", 4, 0, 0, 0)]);
    expect(index.tris[0]).toBe(index.tris[1]);
    expect(index.tris[2]).not.toBe(index.tris[0]);
    expect(index.tris[0]).toBeInstanceOf(Float32Array);
    expect(index.tris[0]!.length).toBe(2 * 12 * 9); // 两个盒子、各 12 个三角面、每面 9 个数
    expect(index.tris[2]!.length).toBe((12 * 4 + 80) * 9); // 圆柱 12 段（侧面 24 + 两个盖 24）+ 细分一次的二十面体 80：带索引的几何体也摊平了
  });
});

describe("pickFurniture", () => {
  it("returns the nearest hit: distance, world point and which placement", () => {
    const placements = [pl("book_stack", 9, 0, 9, 0), pl("chair_spindle_low", 1, 0, 1, 0), pl("chair_spindle_low", 3, 0, 1, Math.PI / 2)];
    const index = buildPickIndex(lib(), placements);
    // 从正上方看第二把椅子的座面（座面顶在 0.42）
    const hit = pickFurniture(index, { x: 3, y: 3, z: 1 }, { x: 0, y: -1, z: 0 });
    expect(hit).not.toBeNull();
    expect(hit!.placementIndex).toBe(2);
    expect(hit!.distance).toBeCloseTo(3 - 0.42, 6);
    expect(hit!.point.x).toBeCloseTo(3, 9);
    expect(hit!.point.y).toBeCloseTo(0.42, 6);
    expect(hit!.point.z).toBeCloseTo(1, 9);
    // 这把椅子转了 90°：椅背（局部 −z）转到世界 −x 一侧，从上方打到的是椅背顶（0.92），而另一侧打到的是座面
    expect(pickFurniture(index, { x: 3 - 0.19, y: 3, z: 1 }, { x: 0, y: -1, z: 0 })!.point.y).toBeCloseTo(0.92, 6);
    expect(pickFurniture(index, { x: 3 + 0.19, y: 3, z: 1 }, { x: 0, y: -1, z: 0 })!.point.y).toBeCloseTo(0.42, 6);
    // 沿 +x 平射：先碰到第一把椅子
    expect(pickFurniture(index, { x: -2, y: 0.4, z: 1 }, { x: 1, y: 0, z: 0 })!.placementIndex).toBe(1);
  });

  it("no hit -> null: a ray that misses everything, one that points away, and an empty index", () => {
    const index = buildPickIndex(lib(), [pl("chair_spindle_low", 1, 0, 1, 0)]);
    expect(pickFurniture(index, { x: 5, y: 3, z: 5 }, { x: 0, y: -1, z: 0 })).toBeNull();
    expect(pickFurniture(index, { x: 1, y: 3, z: 1 }, { x: 0, y: 1, z: 0 })).toBeNull(); // 家具在身后
    expect(pickFurniture(buildPickIndex(lib(), []), { x: 1, y: 3, z: 1 }, { x: 0, y: -1, z: 0 })).toBeNull();
  });

  it("only front faces count (the same as a Raycaster on a FrontSide material): from inside a box the ray leaves without a hit", () => {
    const l: AssetLibrary = new Map([["book_stack", [part(box(1, 1, 1))]]]);
    const index = buildPickIndex(l, [pl("book_stack", 0, 0, 0, 0)]);
    expect(pickFurniture(index, { x: 0, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 })).toBeNull();
    expect(pickFurniture(index, { x: -3, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 })!.distance).toBeCloseTo(2.5, 6);
  });

  it("writes into the object the caller passes and returns that same object", () => {
    const index = buildPickIndex(lib(), [pl("chair_spindle_low", 1, 0, 1, 0)]);
    const out: PickHit = { distance: 0, point: { x: 0, y: 0, z: 0 }, placementIndex: -1 };
    const point = out.point;
    expect(pickFurniture(index, { x: 1, y: 3, z: 1 }, { x: 0, y: -1, z: 0 }, out)).toBe(out);
    expect(out.point).toBe(point);
    expect(out.placementIndex).toBe(0);
  });

  it("agrees with brute force over every triangle for 2000 random rays (hit or miss the same, distance within 1e-6)", () => {
    const placements = scene();
    const l = lib();
    const index = buildPickIndex(l, placements);
    const tris = flatten(l, placements);
    const r = rng(20261125);
    const rays: Array<[THREE.Vector3, THREE.Vector3]> = [];
    const anywhere = () => new THREE.Vector3(r() * 9, r() * 3, r() * 9);
    for (let i = 0; i < 2000; i++) {
      const o = anywhere();
      if (i % 4 === 0) rays.push([o, unit(r)]); // 方向完全随机：大多落空
      else {
        // 朝某件摆放附近的一点射：大多命中，也有擦边的
        const p = placements[Math.floor(r() * placements.length)]!;
        const target = new THREE.Vector3(p.x + (r() - 0.5) * 0.8, p.y + r() * 0.9, p.z + (r() - 0.5) * 0.8);
        rays.push([o, target.sub(o).normalize()]);
      }
    }
    // 轴对齐的方向（slab 测试里除以 0 的那条路）
    for (const d of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)])
      for (let i = 0; i < 40; i++) rays.push([anywhere(), d]);
    const hits = agree(index, tris, placements.length, rays);
    // 不是空测：命中和落空都要有相当的数量
    expect(hits).toBeGreaterThan(700);
    expect(rays.length - hits).toBeGreaterThan(500);
  });

  it("agrees with brute force when the ray starts inside a placement's box", () => {
    const placements = scene();
    const l = lib();
    const index = buildPickIndex(l, placements);
    const tris = flatten(l, placements);
    const r = rng(42);
    const rays: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (let i = 0; i < 600; i++) {
      const e = Math.floor(r() * index.count);
      const b = index.boxes.subarray(e * 6, e * 6 + 6);
      const o = new THREE.Vector3(b[0]! + r() * (b[3]! - b[0]!), b[1]! + r() * (b[4]! - b[1]!), b[2]! + r() * (b[5]! - b[2]!));
      rays.push([o, unit(r)]);
    }
    const hits = agree(index, tris, placements.length, rays);
    expect(hits).toBeGreaterThan(150);
    expect(rays.length - hits).toBeGreaterThan(100);
  });
});
