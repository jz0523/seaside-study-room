import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { GLOW_FRAG, buildStaticBatch, glowHeights, glowMaterial } from "./batch";
import { type AssetLibrary, type AssetPart } from "./assets";
import { type Placement } from "./placements";
import { PAINT_UNIFORMS, celFor } from "../env/cel";
import { FLAT } from "../env/palette";
import { pickFurniture } from "./pick";

const box = (w: number, h: number, d: number, x = 0, y = h / 2, z = 0) => {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
  g.deleteAttribute("uv");
  return g;
};
const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute("position").count) / 3;
const chairParts = (): AssetPart[] => [
  { slot: "woodHoney", geometry: box(0.4, 0.4, 0.4), cast: true },
  { slot: "woodHoney", geometry: box(0.01, 0.3, 0.01, 0.1, 0.5, 0.1), cast: false },
  { slot: "fabricCream", geometry: box(0.4, 0.05, 0.4, 0, 0.4, 0), cast: true },
];
const lib = (): AssetLibrary =>
  new Map<Placement["asset"], AssetPart[]>([
    ["chair_spindle_low", chairParts()],
    [
      "lamp_brass",
      [
        { slot: "glow", geometry: box(0.1, 0.1, 0.1), cast: true },
        { slot: "brass", geometry: box(0.2, 0.2, 0.2), cast: true },
      ],
    ],
  ]);
const pl = (asset: Placement["asset"], x: number, z: number, yaw = 0, replaces: string | null = null): Placement => ({ asset, x, y: 0, z, yaw, replaces });

describe("buildStaticBatch", () => {
  it("two slots, three placements -> two meshes; triangle count is conserved", () => {
    const l: AssetLibrary = new Map([["chair_spindle_low", [chairParts()[0]!, chairParts()[2]!]]]);
    const b = buildStaticBatch(l, [pl("chair_spindle_low", 0, 0), pl("chair_spindle_low", 1, 0), pl("chair_spindle_low", 2, 0)]);
    expect(b.meshes).toHaveLength(2);
    expect(b.meshes.map((m) => m.name).sort()).toEqual(["batch.fabricCream", "batch.woodHoney"]);
    expect(b.meshes.reduce((s, m) => s + tris(m.geometry), 0)).toBe(3 * (12 + 12));
    expect(b.meshes.find((m) => m.name === "batch.woodHoney")!.material).toBe(celFor("woodHoney"));
    expect(b.meshes.find((m) => m.name === "batch.fabricCream")!.material).toBe(celFor("fabricCream"));
  });

  it("sheer-slot parts (curtain gauze) never cast shadows and are left out of the outline hull, even when the part says cast: true", () => {
    const l: AssetLibrary = new Map([
      [
        "curtain_l",
        [
          { slot: "fabricSheer", geometry: box(0.3, 2, 0.14), cast: true },
          { slot: "fabricSage", geometry: box(0.1, 0.1, 0.1), cast: true },
        ],
      ],
    ]);
    const b = buildStaticBatch(l, [pl("curtain_l", 0, 0)]);
    const sheer = b.meshes.find((m) => m.name === "batch.fabricSheer")!;
    expect(sheer.castShadow).toBe(false);
    expect(sheer.receiveShadow).toBe(true);
    expect(sheer.material).toBe(celFor("fabricSheer"));
    expect(b.meshes.find((m) => m.name === "batch.fabricSage")!.castShadow).toBe(true);
    // 外壳只含 sage 那个盒子（12 个三角面），不含纱
    expect(tris(b.outline!.geometry)).toBe(12);
    // 只有纱：没有外壳
    expect(buildStaticBatch(new Map([["curtain_l", [{ slot: "fabricSheer", geometry: box(0.3, 2, 0.14), cast: true }]]]), [pl("curtain_l", 0, 0)]).outline).toBeNull();
  });

  it("a part with line: false (object name contains _noline) is rendered and still casts, but is left out of the outline hull", () => {
    const l: AssetLibrary = new Map([
      [
        "counter_window",
        [
          { slot: "woodHoney", geometry: box(0.3, 0.3, 0.3), cast: true },
          { slot: "woodPanel", geometry: box(0.5, 0.5, 0.5), cast: true, line: false },
        ],
      ],
    ]);
    const b = buildStaticBatch(l, [pl("counter_window", 0, 0)]);
    const panel = b.meshes.find((m) => m.name === "batch.woodPanel")!;
    expect(tris(panel.geometry)).toBe(12); // 渲染了
    expect(panel.castShadow).toBe(true); // 仍然投影
    expect(panel.material).toBe(celFor("woodPanel"));
    expect(tris(b.outline!.geometry)).toBe(12); // 外壳只有 woodHoney 那个盒子
    // 只有 _noline 零件：没有外壳；line 缺省 / true 的零件照常描边
    expect(buildStaticBatch(new Map([["counter_window", [{ slot: "woodPanel", geometry: box(0.5, 0.5, 0.5), cast: true, line: false }]]]), [pl("counter_window", 0, 0)]).outline).toBeNull();
    expect(buildStaticBatch(new Map([["counter_window", [{ slot: "woodPanel", geometry: box(0.5, 0.5, 0.5), cast: true, line: true }]]]), [pl("counter_window", 0, 0)]).outline).not.toBeNull();
  });

  it("yaw = pi/2 swaps the x and z extents of the geometry", () => {
    const l: AssetLibrary = new Map([["book_stack", [{ slot: "paper", geometry: box(0.24, 0.1, 0.18), cast: true }]]]);
    const size = (yaw: number) => {
      const b = buildStaticBatch(l, [pl("book_stack", 0, 0, yaw)]);
      b.meshes[0]!.geometry.computeBoundingBox();
      return b.meshes[0]!.geometry.boundingBox!.getSize(new THREE.Vector3());
    };
    const a = size(0);
    const r = size(Math.PI / 2);
    expect(a.x).toBeCloseTo(0.24, 5);
    expect(r.x).toBeCloseTo(0.18, 5);
    expect(r.z).toBeCloseTo(0.24, 5);
  });

  it("geometry is translated to (x, y, z)", () => {
    const l: AssetLibrary = new Map([["book_stack", [{ slot: "paper", geometry: box(0.2, 0.1, 0.2), cast: true }]]]);
    const b = buildStaticBatch(l, [{ asset: "book_stack", x: 3, y: 0.66, z: 5, yaw: 0, replaces: null }]);
    b.meshes[0]!.geometry.computeBoundingBox();
    const c = b.meshes[0]!.geometry.boundingBox!.getCenter(new THREE.Vector3());
    expect([c.x, c.y, c.z].map((v) => +v.toFixed(5))).toEqual([3, 0.71, 5]);
  });

  it("cast: false parts form their own group with castShadow === false", () => {
    const b = buildStaticBatch(lib(), [pl("chair_spindle_low", 0, 0)]);
    const wood = b.meshes.filter((m) => m.name === "batch.woodHoney");
    expect(wood).toHaveLength(2);
    expect(wood.filter((m) => !m.castShadow)).toHaveLength(1);
    expect(wood.filter((m) => m.castShadow)).toHaveLength(1);
    for (const m of b.meshes.filter((x) => x.name !== "batch.glow")) expect(m.receiveShadow).toBe(true);
  });

  it("the glow group is unlit, never casts, and uses FLAT.lampGlow", () => {
    const b = buildStaticBatch(lib(), [pl("lamp_brass", 0, 0)]);
    const g = b.meshes.find((m) => m.name === "batch.glow")!;
    expect(g.castShadow).toBe(false);
    expect(g.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect((g.material as THREE.MeshBasicMaterial).color.getHex()).toBe(new THREE.Color(0xfae8a8).getHex());
  });

  it("the glow group carries a faint vertical gradient: glowT runs 0 (bottom) to 1 (top) over each shade, the colour goes from FLAT.lampGlow at the top to the slightly deeper, more orange FLAT.lampGlowLow at the bottom, and it is part of the watercolour layer (x uPaint: flat colour with the layer off)", () => {
    const b = buildStaticBatch(lib(), [pl("lamp_brass", 0, 0), { asset: "lamp_brass", x: 3, y: 0.66, z: 2, yaw: 1, replaces: null }]);
    const g = b.meshes.find((m) => m.name === "batch.glow")!;
    expect(g.material).toBe(glowMaterial());
    const t = g.geometry.getAttribute("glowT");
    const pos = g.geometry.getAttribute("position");
    expect(t.count).toBe(pos.count);
    // 每盏灯各自从 0 到 1：两盏灯在不同高度，最低点都是 0、最高点都是 1
    for (const [lo, hi] of [[-1, 1.5], [1.5, 5]] as const) {
      const idx = Array.from({ length: pos.count }, (_, i) => i).filter((i) => pos.getX(i) >= lo && pos.getX(i) < hi);
      const ys = idx.map((i) => pos.getY(i));
      const ts = idx.map((i) => t.getX(i));
      expect(Math.min(...ts)).toBe(0);
      expect(Math.max(...ts)).toBeCloseTo(1, 6);
      expect(ts[ys.indexOf(Math.max(...ys))]).toBeCloseTo(1, 6);
      expect(ts[ys.indexOf(Math.min(...ys))]).toBe(0);
    }
    // 其它组没有这个属性（合并要求同组属性一致；描边外壳只有 position + outlineNormal）
    for (const m of b.meshes.filter((x) => x.name !== "batch.glow")) expect(m.geometry.getAttribute("glowT")).toBeUndefined();
    expect(b.outline!.geometry.getAttribute("glowT")).toBeUndefined();
    // 颜色：下沿比上沿略深、略橙，差得很轻（亮度差 5–20）
    const c = (hex: number) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 });
    const luma = (hex: number) => 0.299 * c(hex).r + 0.587 * c(hex).g + 0.114 * c(hex).b;
    expect(luma(FLAT.lampGlow) - luma(FLAT.lampGlowLow)).toBeGreaterThanOrEqual(5);
    expect(luma(FLAT.lampGlow) - luma(FLAT.lampGlowLow)).toBeLessThanOrEqual(20);
    expect(c(FLAT.lampGlowLow).r - c(FLAT.lampGlowLow).b, "more orange at the bottom").toBeGreaterThan(c(FLAT.lampGlow).r - c(FLAT.lampGlow).b);
    // 着色器：在两色之间按 glowT 插值，乘 uPaint；编译时确实注入了
    expect(GLOW_FRAG).toBe("diffuseColor.rgb = mix(diffuseColor.rgb, uGlowLow, (1.0 - clamp(vGlowT, 0.0, 1.0)) * uPaint);");
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: "#include <common>\nvoid main() {\n#include <begin_vertex>\n}", fragmentShader: "#include <common>\nvoid main() {\n#include <color_fragment>\n}" };
    glowMaterial().onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain("attribute float glowT;");
    expect(shader.vertexShader).toContain("vGlowT = glowT;");
    expect(shader.fragmentShader).toContain(GLOW_FRAG);
    expect(shader.uniforms.uPaint).toBe(PAINT_UNIFORMS.uPaint);
    expect((shader.uniforms.uGlowLow!.value as THREE.Color).getHex()).toBe(FLAT.lampGlowLow);
    // glowHeights 对一个盒子：底面 0、顶面 1
    const box = glowHeights(new THREE.BoxGeometry(1, 2, 1).translate(0, 5, 0));
    const bt = box.getAttribute("glowT");
    for (let i = 0; i < bt.count; i++) expect(bt.getX(i)).toBeCloseTo(box.getAttribute("position").getY(i) > 5 ? 1 : 0, 6);
  });

  it("the outline hull never casts, never receives, is never picked, and has the triangles of everything", () => {
    const b = buildStaticBatch(lib(), [pl("chair_spindle_low", 0, 0), pl("lamp_brass", 1, 1)]);
    expect(b.outline).not.toBeNull();
    expect(b.outline!.castShadow).toBe(false);
    expect(b.outline!.receiveShadow).toBe(false);
    const hits: THREE.Intersection[] = [];
    b.outline!.raycast(new THREE.Raycaster(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0)), hits);
    expect(hits).toHaveLength(0);
    expect(tris(b.outline!.geometry)).toBe(b.meshes.reduce((s, m) => s + tris(m.geometry), 0));
    expect(b.meshes).not.toContain(b.outline);
  });

  it("an asset missing from the library is skipped with one warning per asset, and is not in covered", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = buildStaticBatch(lib(), [pl("chair_spindle_low", 0, 0, 0, "win-1"), pl("counter_window", 0, 0, 0, "counter-window"), pl("counter_window", 1, 0, 0, "x")]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect([...b.covered]).toEqual(["win-1"]);
    warn.mockRestore();
  });

  it("no placements -> no meshes and no outline", () => {
    const b = buildStaticBatch(lib(), []);
    expect(b.meshes).toHaveLength(0);
    expect(b.outline).toBeNull();
    expect(b.pick.count).toBe(0);
  });

  it("pick covers exactly the placements that went into the batch (assets missing from the library have no entry)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = buildStaticBatch(lib(), [pl("counter_window", 0, 0), pl("chair_spindle_low", 1, 0), pl("lamp_brass", 2, 0), pl("counter_window", 3, 0)]);
    expect([...b.pick.placement]).toEqual([1, 2]);
    warn.mockRestore();
  });

  // 拾取换了实现（world/pick.ts），语义不许变：对同一批摆放，b.pick 的最近命中 = 对批次网格用 Raycaster 的第一个命中。
  // 批次的顶点是变换后再存成单精度的世界坐标，所以距离只要求差 < 1e-4 m（与双精度暴力法的 1e-6 比对在 pick.test.ts）。
  it("pick gives the same first hit as a Raycaster over the batch meshes (all parts: glow, no-cast and no-outline ones too)", () => {
    const l = lib();
    l.set("counter_window", [
      { slot: "woodHoney", geometry: box(1.6, 0.66, 0.5), cast: true },
      { slot: "woodPanel", geometry: box(1.5, 0.3, 0.02, 0, 0.2, -0.26), cast: false, line: false },
    ]);
    l.set("curtain_l", [{ slot: "fabricSheer", geometry: box(0.5, 2, 0.1), cast: true }]);
    const placements: Placement[] = [
      pl("counter_window", 2, 2, 0.4),
      { asset: "lamp_brass", x: 2.2, y: 0.66, z: 2.1, yaw: 1.3, replaces: null },
      pl("curtain_l", 1, 3.5, -0.8),
      pl("chair_spindle_low", 2, 1.2, 2.5),
      pl("chair_spindle_low", 3.1, 1.4, -1.1),
      pl("chair_spindle_low", 0.8, 1.6, 0.2),
    ];
    const b = buildStaticBatch(l, placements);
    const ray = new THREE.Raycaster();
    let seed = 12345;
    const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    let hits = 0;
    let misses = 0;
    for (let i = 0; i < 1500; i++) {
      const o = new THREE.Vector3(r() * 4, r() * 2.5, r() * 4);
      const p = placements[Math.floor(r() * placements.length)]!;
      const d = new THREE.Vector3(p.x + (r() - 0.5) * 1.2, p.y + r() * 1.2, p.z + (r() - 0.5) * 1.2).sub(o).normalize();
      ray.set(o, d);
      const want = ray.intersectObjects(b.meshes, false)[0];
      const got = pickFurniture(b.pick, o, d);
      if (!want) {
        misses++;
        expect(got).toBeNull();
        continue;
      }
      hits++;
      expect(got).not.toBeNull();
      expect(Math.abs(got!.distance - want.distance)).toBeLessThan(1e-4);
    }
    expect(hits).toBeGreaterThan(500);
    expect(misses).toBeGreaterThan(200);
  });
});
