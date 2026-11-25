import * as THREE from "three";
import { describe, expect, it } from "vitest";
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
 * three r187 的排序（WebGLRenderLists.js 的 painterSortStable）：renderOrder → material.id → z → 网格 id。
 * 这里的网格都在原点（z 相同），所以省掉 z。不透明队列先画，透明队列后画，各排各的。
 */
function drawOrder(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  const mat = (m: THREE.Mesh) => m.material as THREE.Material;
  const by = (a: THREE.Mesh, b: THREE.Mesh) => a.renderOrder - b.renderOrder || mat(a).id - mat(b).id || a.id - b.id;
  return [...meshes.filter((m) => !mat(m).transparent).sort(by), ...meshes.filter((m) => mat(m).transparent).sort(by)];
}

/** 一个取样点上的深度测试：按先后逐个片元试，LESS 要严格更近才通过，LEQUAL 相等也通过。返回最后留下的片元。 */
type Frag = { mesh: string; tri: number; depth: number; less: boolean };
function survivor(frags: Frag[]): string {
  let cur: Frag | null = null;
  for (const f of frags) if (!cur || (f.less ? f.depth < cur.depth : f.depth <= cur.depth)) cur = f;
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
    reverseTriangles(g);
    expect(Array.from(g.index!.array)).toEqual([0, 1, 2, 2, 1, 3, 3, 1, 4]);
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
  it("refuses two meshes that share a material but sit at different positions (three would order them by distance to the camera)", () => {
    const m = less();
    const a = new THREE.Mesh(triGeo(), m);
    const b = new THREE.Mesh(triGeo(), m);
    b.position.set(1, 0, 0);
    expect(() => deferToTier("ground", [a, b])).toThrow(/share a material/);
  });

  /**
   * 规则本身：随便摆一个场景（各档若干网格，每个网格几个三角面），在一个取样点上给每个三角面一个深度——深度只取 3 个值，平局很多。
   * "原来"：谁都不设 renderOrder、全是 LEQUAL，材质创建的先后是 ground、shell、vines、trim、content（场景就是按这个先后建的）。
   * "现在"：content 照旧，其余经 deferToTier。两边留下的必须是同一个网格的同一个三角面。
   */
  const TIERS = ["ground", "shell", "vines", "trim", "content"] as const;
  function scenario(seed: number) {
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
    const group = new THREE.Group().add(...meshes.map((m) => m.mesh));
    const frags = (lessOf: (m: THREE.Mesh) => boolean): Frag[] =>
      drawOrder(group).flatMap((mesh) => triOrder(mesh.geometry).map((tri) => ({ mesh: mesh.name, tri, depth: depth.get(mesh)![tri]!, less: lessOf(mesh) })));
    const isLess = (m: THREE.Mesh) => (m.material as THREE.Material).depthFunc === THREE.LessDepth;
    const before = survivor(frags(() => false)); // 原来：默认顺序、全 LEQUAL
    for (const tier of DEFERRED_TIERS) deferToTier(tier, meshes.filter((m) => m.tier === tier).map((m) => m.mesh));
    return { meshes, group, frags, isLess, before };
  }
  const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

  it("deferred tiers leave the same fragment on every sample as the default order did (depth-test model, 400 random tie-heavy scenes)", () => {
    for (const seed of SEEDS) {
      const s = scenario(seed);
      expect(survivor(s.frags(s.isLess)), `seed ${seed}`).toBe(s.before);
    }
  });
  it("each of the three rules is needed: dropping any one changes the survivor in some scene", () => {
    const changed = { lequal: 0, meshOrder: 0, triOrder: 0 };
    for (const seed of SEEDS) {
      const s = scenario(seed);
      // 1. 只挪 renderOrder，仍然 LEQUAL
      if (survivor(s.frags(() => false)) !== s.before) changed.lequal++;
      // 3. 三角面顺序不反（再反一次 = 原样）
      const deferred = s.meshes.filter((m) => m.tier !== "content").map((m) => m.mesh);
      for (const m of deferred) reverseTriangles(m.geometry);
      if (survivor(s.frags(s.isLess)) !== s.before) changed.triOrder++;
      for (const m of deferred) reverseTriangles(m.geometry);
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
