import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CAMERA_FAR, CAMERA_NEAR, CEILING_CLEARANCE } from "../camera/math";
import { THIRD_DIST } from "../camera/rig";
import { LAYOUT } from "../layout";
import { buildArchitecture } from "../world/architecture";
import { buildGraybox } from "../world/graybox";
import { createHoverRing } from "../world/hover";
import { buildShell } from "../world/shell";
import { buildVines } from "../world/vines";
import { celDeferredFor, celDeferredMaterial, celFor, celMaterial } from "./cel";
import { SKY_VERT, createOutdoor } from "./outdoor";
import { DEFERRED_TIERS, RENDER_ORDER, deferToTier, reverseTriangles } from "./renderOrder";

/**
 * three r187 不透明队列的排序（WebGLRenderLists.js 的 painterSortStable）：renderOrder → material.id → z → 网格 id。
 * z 是几何体包围球的中心（经 matrixWorld）在裁剪空间的 z（WebGLRenderer.js 的 projectObject），随相机变，不是 mesh.position。
 * 这个模型里 z 由调用方给（zOf；不给就都一样，于是同材质的网格按创建先后）。透明队列在不透明队列之后，这里的透明网格 renderOrder 各不相同，不需要 z。
 */
function drawOrder(root: THREE.Object3D, zOf: (m: THREE.Mesh) => number = () => 0): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  const mat = (m: THREE.Mesh) => m.material as THREE.Material;
  const by = (a: THREE.Mesh, b: THREE.Mesh) => a.renderOrder - b.renderOrder || mat(a).id - mat(b).id || zOf(a) - zOf(b) || a.id - b.id;
  return [...meshes.filter((m) => !mat(m).transparent).sort(by), ...meshes.filter((m) => mat(m).transparent).sort(by)];
}

/** 一个取样点上的深度测试：按先后逐个片元试，LESS 要严格更近才通过，LEQUAL 相等也通过。返回最后留下的片元。 */
type Frag = { mesh: string; tri: number; depth: number; less: boolean; mat: number };
function winner(frags: Frag[]): Frag | null {
  let cur: Frag | null = null;
  for (const f of frags) if (!cur || (f.less ? f.depth < cur.depth : f.depth <= cur.depth)) cur = f;
  return cur;
}
function survivor(frags: Frag[]): string {
  const cur = winner(frags);
  return cur ? `${cur.mesh}#${cur.tri}` : "none";
}

/** 确定性的伪随机数（测试里不用 Math.random）。 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const TRIS = 3;
const triGeo = (n = TRIS) => new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 9), 3));
/** 有索引时第 k 个被画的三角面是原来的第几个。 */
const triOrder = (g: THREE.BufferGeometry): number[] => {
  const n = g.getAttribute("position").count / 3;
  return g.index ? Array.from({ length: g.index.count / 3 }, (_, k) => g.index!.getX(k * 3) / 3) : Array.from({ length: n }, (_, k) => k);
};

describe("RENDER_ORDER (the one table)", () => {
  it("opaque queue runs front to back: content, then trim, vines, shell, ground, and the sky last", () => {
    // 被挡住的片元不该先画：家具挡建筑细部和墙，窗框挡藤，墙和地板挡海和沙，所有东西挡天空
    const { content, trim, vines, shell, ground, sky } = RENDER_ORDER;
    expect([content, trim, vines, shell, ground, sky]).toEqual([...[content, trim, vines, shell, ground, sky]].sort((a, b) => a - b));
    expect(new Set([content, trim, vines, shell, ground, sky]).size).toBe(6);
    expect(content).toBe(0); // 默认值：不设 renderOrder 的网格都在这一档
  });
  it("each deferred tier owns [n, n + 1): the next tier starts at least 1 later", () => {
    const tiers = [...DEFERRED_TIERS.map((t) => RENDER_ORDER[t]), RENDER_ORDER.sky];
    expect(DEFERRED_TIERS).toEqual(["trim", "vines", "shell", "ground"]);
    for (let i = 0; i + 1 < tiers.length; i++) expect(tiers[i + 1]! - tiers[i]!).toBeGreaterThanOrEqual(1);
    expect(RENDER_ORDER.trim - RENDER_ORDER.content).toBeGreaterThanOrEqual(1);
  });
  it("transparent queue: clouds first, hover ring last", () => {
    expect(RENDER_ORDER.clouds).toBeLessThan(RENDER_ORDER.content);
    expect(RENDER_ORDER.hoverRing).toBeGreaterThan(RENDER_ORDER.content);
  });
  it("no other source file assigns a renderOrder that does not come from the table", () => {
    const sources = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
    const files = Object.keys(sources).filter((f) => !/\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(30);
    expect(files).toContain("../world/hover.ts");
    const bad: string[] = [];
    let uses = 0;
    for (const f of files) {
      if (f === "./renderOrder.ts") continue;
      sources[f]!.split("\n").forEach((line, i) => {
        const m = /\brenderOrder\s*[-+*/]?=(?!=)\s*(.*)/.exec(line);
        if (!m) return;
        uses++;
        if (!m[1]!.startsWith("RENDER_ORDER.")) bad.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(bad).toEqual([]);
    expect(uses).toBeGreaterThanOrEqual(3); // 天空、云、悬停圈
  });
});

describe("reverseTriangles", () => {
  it("indexed: reverses the triangle order in the index, keeps each triangle's winding and the vertex data", () => {
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(15), 3));
    g.setIndex([0, 1, 2, 2, 1, 3, 3, 1, 4]);
    expect(reverseTriangles(g)).toBe(g);
    expect(Array.from(g.index!.array)).toEqual([3, 1, 4, 2, 1, 3, 0, 1, 2]);
  });
  it("reverses a geometry only once: a second call leaves it alone (two deferred meshes may share a geometry); a clone is a new geometry", () => {
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(15), 3));
    g.setIndex([0, 1, 2, 2, 1, 3, 3, 1, 4]);
    reverseTriangles(g);
    expect(reverseTriangles(g)).toBe(g);
    reverseTriangles(g);
    expect(Array.from(g.index!.array)).toEqual([3, 1, 4, 2, 1, 3, 0, 1, 2]); // 反转两次 = 没反：不许发生
    // 没有索引的同理：第二次不再动那个倒着数的索引
    const plain = triGeo();
    reverseTriangles(plain);
    reverseTriangles(plain);
    expect(triOrder(plain)).toEqual([2, 1, 0]);
    // 要拿回原来的先后：克隆一份再反转
    expect(Array.from(reverseTriangles(g.clone()).index!.array)).toEqual([0, 1, 2, 2, 1, 3, 3, 1, 4]);
    // 不能反转的几何体不会被记成"反转过"：每次都报错
    const grouped = triGeo();
    grouped.addGroup(0, 3, 0);
    expect(() => reverseTriangles(grouped)).toThrow(/groups/);
    expect(() => reverseTriangles(grouped)).toThrow(/groups/);
  });
  it("non-indexed: adds an index that walks the triangles backwards and leaves every attribute untouched", () => {
    const pos = Float32Array.from({ length: 27 }, (_, i) => i);
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos.slice(), 3));
    reverseTriangles(g);
    expect(Array.from(g.getAttribute("position").array)).toEqual(Array.from(pos));
    expect(Array.from(g.index!.array)).toEqual([6, 7, 8, 3, 4, 5, 0, 1, 2]);
    expect(triOrder(g)).toEqual([2, 1, 0]);
  });
  it("uses a 32-bit index when there are more than 65535 vertices", () => {
    const big = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(65538 * 3), 3));
    reverseTriangles(big);
    expect(big.index!.array).toBeInstanceOf(Uint32Array);
    expect(big.index!.getX(0)).toBe(65535);
    expect(reverseTriangles(triGeo()).index!.array).toBeInstanceOf(Uint16Array);
  });
  it("refuses geometry it cannot reverse as a whole", () => {
    const grouped = triGeo();
    grouped.addGroup(0, 3, 0);
    expect(() => reverseTriangles(grouped)).toThrow(/groups/);
    const odd = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
    expect(() => reverseTriangles(odd)).toThrow(/multiple of 3/);
  });
});

describe("deferToTier", () => {
  const less = () => new THREE.MeshBasicMaterial({ depthFunc: THREE.LessDepth });
  it("orders the tier backwards from three's default order (material creation, then mesh creation), whatever order the meshes are passed in", () => {
    const m1 = less();
    const m2 = less();
    const a = new THREE.Mesh(triGeo(), m1);
    const b = new THREE.Mesh(triGeo(), m2);
    const c = new THREE.Mesh(triGeo(), m1); // 和 a 同材质，创建得比 b 晚：默认顺序是 a, c, b
    for (const [mesh, name] of [[a, "a"], [b, "b"], [c, "c"]] as const) mesh.name = name;
    deferToTier("shell", [b, c, a]);
    const group = new THREE.Group().add(a, b, c);
    expect(drawOrder(group).map((m) => m.name)).toEqual(["b", "c", "a"]);
    for (const m of [a, b, c]) {
      expect(m.renderOrder).toBeGreaterThanOrEqual(RENDER_ORDER.shell);
      expect(m.renderOrder).toBeLessThan(RENDER_ORDER.shell + 1);
      expect(triOrder(m.geometry)).toEqual([2, 1, 0]);
    }
    expect(new Set([a, b, c].map((m) => m.renderOrder)).size).toBe(3);
  });
  it("refuses a material that would win depth ties (LEQUAL), is transparent, or does not test / write depth", () => {
    const mesh = (m: THREE.Material) => new THREE.Mesh(triGeo(), m);
    expect(() => deferToTier("shell", [mesh(new THREE.MeshBasicMaterial())])).toThrow(/LessDepth/);
    expect(() => deferToTier("shell", [mesh(new THREE.MeshBasicMaterial({ depthFunc: THREE.LessDepth, transparent: true }))])).toThrow(/LessDepth/);
    expect(() => deferToTier("shell", [mesh(new THREE.MeshBasicMaterial({ depthFunc: THREE.LessDepth, depthWrite: false }))])).toThrow(/LessDepth/);
    expect(() => deferToTier("shell", [mesh(new THREE.MeshBasicMaterial({ depthFunc: THREE.LessDepth, depthTest: false }))])).toThrow(/LessDepth/);
    expect(() => deferToTier("shell", [new THREE.Mesh(triGeo(), [less()])])).toThrow(/material array/);
  });
  it("meshes that share a material are fine wherever they sit: each gets its own renderOrder, so three never gets as far as comparing z", () => {
    const m = less();
    const a: THREE.Mesh = new THREE.Mesh(triGeo(), m);
    const b: THREE.Mesh = new THREE.Mesh(triGeo(), m);
    const c: THREE.Mesh = new THREE.Mesh(triGeo(), m);
    for (const [mesh, name] of [[a, "a"], [b, "b"], [c, "c"]] as const) mesh.name = name;
    b.position.set(40, 0, 0);
    deferToTier("ground", [a, b, c]);
    expect(new Set([a, b, c].map((x) => x.renderOrder)).size).toBe(3);
    const group = new THREE.Group().add(a, b, c);
    // 不管相机在哪（z 怎么排），先后都是创建先后的反序
    for (const z of [[0, 0, 0], [1, 2, 3], [3, 2, 1], [2, 9, 2]]) {
      const zOf = (x: THREE.Mesh) => z[[a, b, c].indexOf(x)]!;
      expect(drawOrder(group, zOf).map((x) => x.name)).toEqual(["c", "b", "a"]);
    }
  });
  it("two meshes of a tier that share one geometry: its triangles are reversed once, not twice", () => {
    const geo = triGeo();
    const a = new THREE.Mesh(geo, less());
    const b = new THREE.Mesh(geo, less());
    deferToTier("trim", [a, b]);
    expect(triOrder(geo)).toEqual([2, 1, 0]);
    // 同一个几何体又出现在另一档里也一样
    deferToTier("vines", [new THREE.Mesh(geo, less())]);
    expect(triOrder(geo)).toEqual([2, 1, 0]);
  });

  /**
   * 规则本身：随便摆一个场景（各档若干网格，每个网格几个三角面），在一个取样点上给每个三角面一个深度——深度只取 3 个值，平局很多。
   * "原来"：谁都不设 renderOrder、全是 LEQUAL，材质创建的先后是 ground、shell、vines、trim、content（场景就是按这个先后建的）。
   * "现在"：content 照旧，其余经 deferToTier。两边留下的必须是同一个网格的同一个三角面。
   * cameraZ = false：所有网格的 z 一样（同材质的网格按创建先后，旧版的先后是固定的）。cameraZ = true：每个网格另给一个随机的 z（只取 3 个值），
   * 模拟"包围球中心离相机多远"——旧版里同材质的网格之间按它排，先后随相机变。
   */
  const TIERS = ["ground", "shell", "vines", "trim", "content"] as const;
  function scenario(seed: number, cameraZ = false) {
    const rand = rng(seed);
    const meshes: Array<{ mesh: THREE.Mesh; tier: (typeof TIERS)[number] }> = [];
    for (const tier of TIERS) {
      const nMats = 1 + Math.floor(rand() * 2);
      const tierMats = Array.from({ length: nMats }, () => new THREE.MeshBasicMaterial({ depthFunc: tier === "content" ? THREE.LessEqualDepth : THREE.LessDepth }));
      const count = 1 + Math.floor(rand() * 3);
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(triGeo(), tierMats[Math.floor(rand() * nMats)]!);
        mesh.name = `${tier}${i}`;
        meshes.push({ mesh, tier });
      }
    }
    const depth = new Map<THREE.Mesh, number[]>(meshes.map(({ mesh }) => [mesh, Array.from({ length: TRIS }, () => 1 + Math.floor(rand() * 3))]));
    const z = new Map<THREE.Mesh, number>(meshes.map(({ mesh }) => [mesh, cameraZ ? Math.floor(rand() * 3) : 0]));
    const group = new THREE.Group().add(...meshes.map((m) => m.mesh));
    const frags = (lessOf: (m: THREE.Mesh) => boolean): Frag[] =>
      drawOrder(group, (m) => z.get(m)!).flatMap((mesh) =>
        triOrder(mesh.geometry).map((tri) => ({ mesh: mesh.name, tri, depth: depth.get(mesh)![tri]!, less: lessOf(mesh), mat: (mesh.material as THREE.Material).id })),
      );
    const isLess = (m: THREE.Mesh) => (m.material as THREE.Material).depthFunc === THREE.LessDepth;
    const legacy = winner(frags(() => false)); // 原来：默认顺序、全 LEQUAL
    const before = survivor(frags(() => false));
    for (const tier of DEFERRED_TIERS) deferToTier(tier, meshes.filter((m) => m.tier === tier).map((m) => m.mesh));
    return { meshes, group, frags, isLess, before, legacy };
  }
  const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

  it("deferred tiers leave the same fragment on every sample as the default order did (depth-test model, 400 random tie-heavy scenes)", () => {
    for (const seed of SEEDS) {
      const s = scenario(seed);
      expect(survivor(s.frags(s.isLess)), `seed ${seed}`).toBe(s.before);
    }
  });
  it("meshes that share a material: the old order among them followed the camera (three sorts them by the depth of their bounding-sphere centre), the deferred order is fixed. What survives is still that material at that depth", () => {
    let otherMesh = 0;
    for (const seed of SEEDS) {
      const s = scenario(seed, true);
      const now = winner(s.frags(s.isLess))!;
      expect(now.mat, `seed ${seed}`).toBe(s.legacy!.mat);
      expect(now.depth, `seed ${seed}`).toBe(s.legacy!.depth);
      if (survivor(s.frags(s.isLess)) !== s.before) otherMesh++;
    }
    // 留下的可以是同材质的另一个网格（或它的另一个三角面）：旧版里这一处的胜负本来就不固定，新版固定为"创建得晚的赢"
    expect(otherMesh).toBeGreaterThan(5);
    expect(otherMesh).toBeLessThan(SEEDS.length / 2);
  });
  it("each of the three rules is needed: dropping any one changes the survivor in some scene", () => {
    const changed = { lequal: 0, meshOrder: 0, triOrder: 0 };
    for (const seed of SEEDS) {
      const s = scenario(seed);
      // 1. 只挪 renderOrder，仍然 LEQUAL
      if (survivor(s.frags(() => false)) !== s.before) changed.lequal++;
      // 3. 三角面顺序不反（reverseTriangles 对同一个几何体只反一次，所以换上一份克隆、反转克隆 = 原来的先后；量完换回来）
      const deferred = s.meshes.filter((m) => m.tier !== "content").map((m) => m.mesh);
      const kept = deferred.map((m) => m.geometry);
      for (const m of deferred) m.geometry = reverseTriangles(m.geometry.clone());
      if (survivor(s.frags(s.isLess)) !== s.before) changed.triOrder++;
      deferred.forEach((m, i) => (m.geometry = kept[i]!));
      // 2. 档内网格顺序不反
      for (const m of deferred) m.renderOrder = Math.floor(m.renderOrder) + (0.999 - (m.renderOrder - Math.floor(m.renderOrder)));
      if (survivor(s.frags(s.isLess)) !== s.before) changed.meshOrder++;
    }
    expect(changed.lequal).toBeGreaterThan(20);
    expect(changed.meshOrder).toBeGreaterThan(20);
    expect(changed.triOrder).toBeGreaterThan(20);
  });
});

describe("the scene's draw order", () => {
  const scene = new THREE.Scene();
  createOutdoor(scene);
  const shell = buildShell(LAYOUT, { planks: true });
  const vines = buildVines(LAYOUT);
  const arch = buildArchitecture(LAYOUT);
  const gray = buildGraybox(LAYOUT);
  // 家具批次的替身：用共享（非推迟）材质的网格，和真的批次一样不设 renderOrder
  const furniture = new THREE.Mesh(triGeo(), celFor("woodHoney"));
  furniture.name = "furniture";
  scene.add(shell.group, vines, arch, gray.mesh, gray.outline, furniture, createHoverRing());
  const order = drawOrder(scene);
  const names = order.map((m) => m.name);
  const tierOf = (m: THREE.Mesh) => Math.floor(m.renderOrder);

  it("content, then trims, vines, floors / ceilings / walls, sea, sand, sky; then the transparent queue with clouds first and the hover ring last", () => {
    const opaque = order.filter((m) => !(m.material as THREE.Material).transparent);
    expect(opaque.map(tierOf)).toEqual([...opaque.map(tierOf)].sort((a, b) => a - b));
    const group = (m: THREE.Mesh) => (m.parent === arch ? "trim" : m.parent === vines ? "vines" : m.parent === shell.group ? "shell" : m.name === "sea" || m.name === "sand" ? "ground" : m.name === "sky" ? "sky" : "content");
    for (const m of opaque) expect(tierOf(m), m.name).toBe(RENDER_ORDER[group(m)]);
    expect(opaque.filter((m) => group(m) === "content").map((m) => m.name).sort()).toEqual(["furniture", "graybox", "outline"]);
    expect(names.slice(-6)).toEqual(["walls-plaster", "sea", "sand", "sky", "clouds", "hover-ring"]);
    expect(names.filter((n) => n.startsWith("floor-") || n === "ceilings" || n.startsWith("walls-"))).toEqual(["floor-terrace", "floor-lounge", "floor-library", "ceilings", "walls-rail", "walls-plaster"]);
    expect(names.filter((n) => n.startsWith("vine-"))).toEqual(["vine-beams", "vine-stems", "vine-leaves.leafOlive", "vine-leaves.leaf", "vine-leaves.leafLight"]);
    // 建筑细部：woodHoney 的材质是藤架先创建的，原来它最先画，所以现在最后画
    expect(names.filter((n) => n.startsWith("arch-"))).toEqual(["arch-cork", "arch-brass-nocast", "arch-woodDark", "arch-woodWainscot", "arch-woodHoney"]);
  });
  it("every deferred mesh loses depth ties (LESS) and has its triangles reversed; nothing else uses LESS", () => {
    for (const m of order) {
      const mat = m.material as THREE.Material;
      const deferred = tierOf(m) >= RENDER_ORDER.trim && tierOf(m) < RENDER_ORDER.sky && !mat.transparent;
      expect(mat.depthFunc, m.name).toBe(deferred ? THREE.LessDepth : THREE.LessEqualDepth);
      if (!deferred) continue;
      const g = m.geometry;
      expect(g.index, m.name).not.toBeNull();
      // 倒着走：最先画的三角面用的是最后一批顶点（PlaneGeometry / BoxGeometry 的索引本来是递增的）
      expect(g.index!.getX(0), m.name).toBeGreaterThan(g.index!.getX(g.index!.count - 3));
    }
  });
  it("the sky is drawn at the far plane and passes only where nothing else was drawn", () => {
    const sky = order.find((m) => m.name === "sky")!;
    const mat = sky.material as THREE.ShaderMaterial;
    expect(sky.renderOrder).toBe(RENDER_ORDER.sky);
    expect(mat.vertexShader).toBe(SKY_VERT);
    expect(SKY_VERT.replace(/\s+/g, " ")).toContain("gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w;");
    // 清屏深度是 1：LEQUAL 才能通过（LESS 的话天空一个像素也画不上）；不写深度，后面的云照常画在它上面
    expect(mat.depthTest).toBe(true);
    expect(mat.depthFunc).toBe(THREE.LessEqualDepth);
    expect(mat.depthWrite).toBe(false);
    expect(mat.transparent).toBe(false);
  });
  it("nothing opaque comes near the far plane, where the sky is drawn: the far corners of the sea and the sand stay well inside it from anywhere the camera can be", () => {
    // 天空 z = w（深度 1）+ LEQUAL："只在没画过东西的地方通过"成立，靠的是别的不透明片元的深度都严格小于 1。
    // 海和沙是最远的不透明物体；它们若伸到远平面附近（或之外被裁掉），天空就会盖住它们 / 露出一条缝。
    // 相机到得了的地方（保守地取大）：所有房间的外包矩形，四周和上下各放宽第三人称的最大镜头距离。
    const reach = THIRD_DIST[1];
    const xs = LAYOUT.rooms.flatMap((r) => [r.rect.x0, r.rect.x1]);
    const zs = LAYOUT.rooms.flatMap((r) => [r.rect.z0, r.rect.z1]);
    const box = new THREE.Box3(
      new THREE.Vector3(Math.min(...xs) - reach, -reach, Math.min(...zs) - reach),
      new THREE.Vector3(Math.max(...xs) + reach, Math.max(CEILING_CLEARANCE, ...LAYOUT.rooms.map((r) => r.ceiling ?? 0)) + reach, Math.max(...zs) + reach),
    );
    scene.updateMatrixWorld(true);
    let farthest = 0;
    const v = new THREE.Vector3();
    for (const name of ["sea", "sand"]) {
      const mesh = order.find((m) => m.name === name)!;
      const pos = mesh.geometry.getAttribute("position");
      expect(pos.count, name).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        // 点到盒子里最远一点的距离：每根轴上取离得远的那一头
        farthest = Math.max(farthest, Math.hypot(Math.max(v.x - box.min.x, box.max.x - v.x), Math.max(v.y - box.min.y, box.max.y - v.y), Math.max(v.z - box.min.z, box.max.z - v.z)));
      }
    }
    expect(farthest).toBeGreaterThan(300); // 确实量到了海的远角，不是 0
    // 余量 5 %：远在深度量化之外。24 位深度下，深度被量化成 1 的距离是 far / (1 + 2^-24 × (far − near) / near)，离远平面不到半米
    expect(farthest).toBeLessThan(CAMERA_FAR * 0.95);
    const quantisedToOne = CAMERA_FAR / (1 + 2 ** -24 * ((CAMERA_FAR - CAMERA_NEAR) / CAMERA_NEAR));
    expect(CAMERA_FAR - quantisedToOne).toBeLessThan(1);
    expect(farthest).toBeLessThan(quantisedToOne);
  });
  it("every deferred mesh has a renderOrder of its own, so their order never depends on material ids or on the camera", () => {
    const deferred = order.filter((m) => tierOf(m) >= RENDER_ORDER.trim && tierOf(m) < RENDER_ORDER.sky && !(m.material as THREE.Material).transparent);
    expect(deferred.length).toBeGreaterThanOrEqual(16);
    expect(new Set(deferred.map((m) => m.renderOrder)).size).toBe(deferred.length);
  });
});

describe("deferred cel materials", () => {
  it("are separate instances with depthFunc = LESS; the shared ones keep LEQUAL", () => {
    const d = celDeferredMaterial("wall");
    expect(d).toBe(celDeferredMaterial("wall"));
    expect(d).not.toBe(celMaterial("wall"));
    expect(d.depthFunc).toBe(THREE.LessDepth);
    expect(celMaterial("wall").depthFunc).toBe(THREE.LessEqualDepth);
    expect(celDeferredFor("woodHoney")).toBe(celDeferredMaterial("woodHoney", "wood"));
    expect(celDeferredFor("woodHoney").depthFunc).toBe(THREE.LessDepth);
    expect(celFor("woodHoney").depthFunc).toBe(THREE.LessEqualDepth);
  });
  it("shade exactly like the shared material: same name, same defines, same program cache key, same palette uniforms", () => {
    for (const [slot, variant] of [["floor", "planks"], ["wall", "plain"], ["woodWainscot", "wainscot"], ["leaf", "plain"]] as const) {
      const d = celDeferredMaterial(slot, variant);
      const s = celMaterial(slot, variant);
      expect(d.name).toBe(s.name);
      expect(d.defines).toEqual(s.defines);
      expect(d.customProgramCacheKey()).toBe(s.customProgramCacheKey());
      for (const k of ["uLit", "uShade", "uDeep"] as const) expect(d.userData.cel.uniforms[k].value.getHex()).toBe(s.userData.cel.uniforms[k].value.getHex());
    }
  });
  it("create the shared twin first, so the furniture batch's materials keep their creation order (= their draw order)", () => {
    // 槽位选一个别的测试和场景都没用过的，才看得出"先创建共享的那一份"
    const d = celDeferredMaterial("bookBlue");
    const s = celMaterial("bookBlue");
    expect(s.id).toBeLessThan(d.id);
    expect(d.id - s.id).toBe(1);
  });
});
