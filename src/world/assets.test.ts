import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it, vi } from "vitest";
import { LAYOUT } from "../layout";
import { isSlotName } from "../env/palette";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { footprints, libraryFromScene, loadFurniture } from "./assets";
import { furniturePlacements } from "./placements";

const GLB = new URL("../../public/assets/models/furniture.glb", import.meta.url);
const MANIFEST = new URL("../../public/assets/models/furniture.manifest.json", import.meta.url);

type GltfNode = { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] };
type Gltf = {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: GltfNode[];
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number }[] }[];
  materials?: { name?: string }[];
  accessors: { count: number; min?: number[]; max?: number[] }[];
  images?: unknown[];
  textures?: unknown[];
  samplers?: unknown[];
};
type Manifest = Record<string, { min: number[]; max: number[]; triangles: number; slots: string[]; seatY?: number }>;

/** 读 GLB 头（12 字节：魔数 glTF、版本、总长）和第一个块（长度 + 类型 JSON）。 */
export function readGlbJson(buf: Uint8Array): { json: Gltf; size: number } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB (magic)");
  if (dv.getUint32(4, true) !== 2) throw new Error("GLB version is not 2");
  const len = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error("first chunk is not JSON");
  return { json: JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + len))) as Gltf, size: buf.length };
}

type Part = { name: string; meshName: string; min: number[]; max: number[]; triangles: number };
type Asset = { id: string; parts: Part[]; min: number[]; max: number[]; triangles: number; root: GltfNode };

/** 把 GLB JSON 摊平成"每件资产一组零件"（零件包围盒来自 POSITION accessor 的 min/max；资产门另查所有节点都没有变换）。 */
function assetsOf(j: Gltf): Asset[] {
  const out: Asset[] = [];
  for (const ri of j.scenes[j.scene ?? 0]!.nodes) {
    const root = j.nodes[ri]!;
    const parts: Part[] = [];
    const visit = (i: number) => {
      const n = j.nodes[i]!;
      if (n.mesh !== undefined) {
        const mesh = j.meshes[n.mesh]!;
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        let tris = 0;
        for (const p of mesh.primitives) {
          const a = j.accessors[p.attributes.POSITION!]!;
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k]!, a.min![k]!);
            hi[k] = Math.max(hi[k]!, a.max![k]!);
          }
          tris += (p.indices !== undefined ? j.accessors[p.indices]!.count : a.count) / 3;
        }
        parts.push({ name: n.name ?? "", meshName: mesh.name ?? "", min: lo, max: hi, triangles: tris });
      }
      for (const c of n.children ?? []) visit(c);
    };
    visit(ri);
    const min = [0, 1, 2].map((k) => Math.min(...parts.map((p) => p.min[k]!)));
    const max = [0, 1, 2].map((k) => Math.max(...parts.map((p) => p.max[k]!)));
    out.push({ id: root.name ?? "", parts, min, max, triangles: parts.reduce((s, p) => s + p.triangles, 0), root });
  }
  return out;
}

const isNoCast = (p: Part) => p.name.endsWith("_nocast") || p.meshName.endsWith("_nocast");
const hasTrs = (n: GltfNode) => !!(n.translation?.some((x) => x !== 0) || n.rotation || n.scale || n.matrix);

/**
 * 资产门：返回所有违规描述（空数组 = 通过）。拆成函数是为了能对 JSON / manifest 的副本做变异，证明每条检查都会咬人。
 */
export function gateViolations(j: Gltf, man: Manifest, size: number): string[] {
  const v: string[] = [];
  // 1 没有贴图 / 图片 / 采样器 / UV
  for (const k of ["images", "textures", "samplers"] as const) if ((j[k]?.length ?? 0) > 0) v.push(`1: ${k} is not empty`);
  for (const m of j.meshes) for (const p of m.primitives) if ("TEXCOORD_0" in p.attributes) v.push(`1: ${m.name} has TEXCOORD_0`);
  // 2 材质名
  for (const m of j.materials ?? []) {
    const n = m.name ?? "";
    const slot = n.startsWith("pal.") ? n.slice(4) : null;
    if (slot === null || !(isSlotName(slot) || slot === "glow")) v.push(`2: material "${n}" is not pal.<slot> or pal.glow`);
  }
  // 3 根节点
  const assets = assetsOf(j);
  const ids = assets.map((a) => a.id).sort();
  const specIds = Object.keys(ASSET_SPECS).sort();
  const manIds = Object.keys(man).sort();
  if (JSON.stringify(ids) !== JSON.stringify(specIds)) v.push(`3: root nodes [${ids}] != ASSET_SPECS [${specIds}]`);
  if (JSON.stringify(manIds) !== JSON.stringify(specIds)) v.push(`3: manifest keys [${manIds}] != ASSET_SPECS [${specIds}]`);
  for (const a of assets) {
    const t = a.root.translation ?? [0, 0, 0];
    if (t.some((x) => x !== 0)) v.push(`3: root ${a.id} translation ${t}`);
  }
  // 约定：Blender 已把所有变换烘进顶点，没有任何节点带 TRS / 矩阵（零件包围盒因此能直接用 accessor 的 min / max）
  j.nodes.forEach((n, i) => {
    if (hasTrs(n)) v.push(`3: node #${i} ${n.name} carries a transform`);
  });
  for (const a of assets) {
    const spec = ASSET_SPECS[a.id as AssetId];
    const m = man[a.id];
    if (!spec || !m) continue;
    // 4 manifest 包围盒 / 规格
    if (Math.abs(m.min[1]!) > 0.002) v.push(`4: ${a.id} min.y ${m.min[1]} is not 0 ±2 mm`);
    for (const k of [0, 2]) if (Math.abs((m.min[k]! + m.max[k]!) / 2) > 0.01 + 1e-6) v.push(`4: ${a.id} axis ${k} is not centred (${m.min[k]}..${m.max[k]})`);
    spec.size.forEach((want, k) => {
      if (want === null) return;
      const got = m.max[k]! - m.min[k]!;
      if (Math.abs(got - want) > spec.tol) v.push(`4: ${a.id} size[${k}] ${got.toFixed(3)} vs ${want} ±${spec.tol}`);
    });
    if (m.triangles > spec.maxTriangles) v.push(`4: ${a.id} ${m.triangles} triangles > ${spec.maxTriangles}`);
    if (spec.maxHeight !== undefined && m.max[1]! > spec.maxHeight) v.push(`4: ${a.id} height ${m.max[1]} > ${spec.maxHeight}`);
    if (spec.seatY !== undefined && m.seatY !== spec.seatY) v.push(`4: ${a.id} manifest seatY ${m.seatY} != spec ${spec.seatY}`);
    // 5 manifest 与 GLB 一致（三角面和包围盒都对一遍）
    if (a.triangles !== m.triangles) v.push(`5: ${a.id} manifest says ${m.triangles} triangles, the GLB has ${a.triangles}`);
    for (let k = 0; k < 3; k++)
      if (Math.abs(a.min[k]! - m.min[k]!) > 1e-4 || Math.abs(a.max[k]! - m.max[k]!) > 1e-4) v.push(`5: ${a.id} manifest bounds differ from the GLB on axis ${k}`);
    // 约定：会投影的零件最薄处 ≥ 2 cm，更薄的必须以 _nocast 结尾
    for (const p of a.parts) {
      const thin = Math.min(...[0, 1, 2].map((k) => p.max[k]! - p.min[k]!));
      if (thin < 0.02 - 1e-6 && !isNoCast(p)) v.push(`nocast: ${p.name} is ${(thin * 1000).toFixed(1)} mm thick but is not named *_nocast`);
    }
    // 朝向约定：座椅的最高零件（椅背横梁）在 −Z 一侧
    if (spec.seatY !== undefined) {
      const top = a.parts.reduce((b, p) => (p.max[1]! > b.max[1]! ? p : b));
      if ((top.min[2]! + top.max[2]!) / 2 >= -0.1) v.push(`orient: ${a.id} highest part ${top.name} is not on the -Z side`);
    }
  }
  // 6 台面尺寸 = 布局障碍物矩形；背板（apron）在 +Z 一侧（贴海那一侧的墙）
  const cm = assets.find((a) => a.id === "counter_window");
  const ob = LAYOUT.obstacles.find((o) => o.id === "counter-window");
  if (cm && ob) {
    if (Math.abs(cm.max[0]! - cm.min[0]! - (ob.rect.x1 - ob.rect.x0)) > 0.01) v.push(`6: counter width ${cm.max[0]! - cm.min[0]!} vs layout ${ob.rect.x1 - ob.rect.x0}`);
    if (Math.abs(cm.max[2]! - cm.min[2]! - (ob.rect.z1 - ob.rect.z0)) > 0.01) v.push(`6: counter depth ${cm.max[2]! - cm.min[2]!} vs layout ${ob.rect.z1 - ob.rect.z0}`);
    const apron = cm.parts.find((p) => p.name.endsWith("_apron"));
    if (!apron || (apron.min[2]! + apron.max[2]!) / 2 <= 0) v.push("orient: counter_window apron (back panel) is not on the +Z side");
  } else v.push("6: counter_window asset or layout obstacle missing");
  // 7 文件大小
  if (size > 1.5 * 1024 * 1024) v.push(`7: file is ${size} bytes > 1.5 MB`);
  return v;
}

const buf = readFileSync(GLB);
const { json, size } = readGlbJson(buf);
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("asset gate: public/assets/models/furniture.glb", () => {
  it("passes all seven checks plus the nocast and orientation conventions", () => {
    expect(gateViolations(json, manifest, size)).toEqual([]);
  });

  it("only has POSITION and NORMAL attributes", () => {
    const attrs = new Set(json.meshes.flatMap((m) => m.primitives.flatMap((p) => Object.keys(p.attributes))));
    expect([...attrs].sort()).toEqual(["NORMAL", "POSITION"]);
  });

  it("the chair's back rail sits on -Z, so a seat with yaw 0 (facing +z, the sea) uses it unrotated", () => {
    const chair = assetsOf(json).find((a) => a.id === "chair_spindle_low")!;
    const rail = chair.parts.find((p) => p.name.endsWith("_rail"))!;
    expect(rail.max[2]!).toBeLessThan(-0.1);
    expect(chair.max[2]!).toBeGreaterThan(0.15);
  });

  it("every window chair, once placed, has its back (highest part) behind its seat", () => {
    const chair = assetsOf(json).find((a) => a.id === "chair_spindle_low")!;
    const top = chair.parts.reduce((b, p) => (p.max[1]! > b.max[1]! ? p : b));
    const cx = (top.min[0]! + top.max[0]!) / 2;
    const cz = (top.min[2]! + top.max[2]!) / 2;
    const ps = furniturePlacements(LAYOUT).filter((p) => p.asset === "chair_spindle_low");
    expect(ps).toHaveLength(8);
    for (const p of ps) {
      // 与 BufferGeometry.rotateY(yaw) 同一个公式
      const wx = p.x + (cx * Math.cos(p.yaw) + cz * Math.sin(p.yaw));
      const wz = p.z + (-cx * Math.sin(p.yaw) + cz * Math.cos(p.yaw));
      const seat = LAYOUT.seats.find((s) => s.id === p.replaces)!;
      const along = (wx - seat.pos.x) * Math.sin(seat.yaw) + (wz - seat.pos.z) * Math.cos(seat.yaw); // 沿座位前方的偏移：背在身后 = 负
      expect(along, p.replaces!).toBeLessThan(-0.1);
    }
  });

  it("the counter's back panel, once placed, touches the sea-side wall's room face", () => {
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    const p = furniturePlacements(LAYOUT).find((q) => q.asset === "counter_window")!;
    const wall = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    expect(p.z + cm.max[2]!).toBeCloseTo(wall.at - 0.2 / 2, 3); // DIMS.wallThickness / 2：墙的室内一侧
  });
});

describe("asset gate mutations: each check bites", () => {
  const base = () => ({ j: clone(json), m: clone(manifest) });
  const fails = (j: Gltf, m: Manifest, re: RegExp, sz = size) => gateViolations(j, m, sz).some((s) => re.test(s));

  it("1: a texture or a TEXCOORD_0 is flagged", () => {
    const { j, m } = base();
    j.textures = [{}];
    expect(fails(j, m, /^1:/)).toBe(true);
    const b = base();
    b.j.meshes[0]!.primitives[0]!.attributes.TEXCOORD_0 = 0;
    expect(fails(b.j, b.m, /TEXCOORD_0/)).toBe(true);
  });

  it("2: a material renamed to an unknown slot is flagged, pal.glow is accepted", () => {
    const { j, m } = base();
    expect(j.materials!.some((x) => x.name === "pal.glow")).toBe(true);
    j.materials![0]!.name = "pal.notASlot";
    expect(fails(j, m, /^2:.*pal\.notASlot/)).toBe(true);
    const b = base();
    b.j.materials![0]!.name = "Material.001";
    expect(fails(b.j, b.m, /^2:/)).toBe(true);
  });

  it("3: an extra root, a missing manifest entry and a moved root are flagged", () => {
    const a = base();
    a.j.nodes[a.j.scenes[0]!.nodes[0]!]!.name = "stray_root";
    expect(fails(a.j, a.m, /^3:/)).toBe(true);
    const b = base();
    delete b.m.lamp_brass;
    expect(fails(b.j, b.m, /^3:/)).toBe(true);
    const c = base();
    c.j.nodes[c.j.scenes[0]!.nodes[0]!]!.translation = [0, 0.5, 0];
    expect(fails(c.j, c.m, /^3:/)).toBe(true);
  });

  it("4: an asset lifted off the ground, too tall or with the wrong seat height is flagged", () => {
    const a = base();
    a.m.vase_hydrangea!.min[1] = 0.01;
    expect(fails(a.j, a.m, /^4: vase_hydrangea min\.y/)).toBe(true);
    const b = base();
    b.m.chair_spindle_low!.max[1] = 0.9;
    expect(fails(b.j, b.m, /^4: chair_spindle_low height/)).toBe(true);
    const c = base();
    c.m.chair_spindle_low!.seatY = 0.45;
    expect(fails(c.j, c.m, /^4: chair_spindle_low manifest seatY/)).toBe(true);
  });

  it("5: a stale triangle count in the manifest is flagged", () => {
    const { j, m } = base();
    m.lamp_brass!.triangles += 12;
    expect(fails(j, m, /^5: lamp_brass/)).toBe(true);
  });

  it("6: a counter that no longer matches the layout rectangle is flagged", () => {
    const { j, m } = base();
    const top = j.meshes.find((x) => x.name === "counter_window_top")!;
    const acc = j.accessors[top.primitives[0]!.attributes.POSITION!]!;
    acc.max![0] = acc.max![0]! + 0.5;
    m.counter_window!.max[0] = m.counter_window!.max[0]! + 0.5;
    expect(fails(j, m, /^6: counter width/)).toBe(true);
  });

  it("7: a file over 1.5 MB is flagged", () => {
    const { j, m } = base();
    expect(fails(j, m, /^7:/, 1.6 * 1024 * 1024)).toBe(true);
  });

  it("nocast: a spindle without the _nocast suffix is flagged", () => {
    const { j, m } = base();
    const n = j.nodes.find((x) => x.name === "chair_spindle_low_spindle0_nocast")!;
    n.name = "chair_spindle_low_spindle0";
    j.meshes[n.mesh!]!.name = "chair_spindle_low_spindle0";
    expect(fails(j, m, /^nocast:.*spindle0/)).toBe(true);
  });

  it("orientation: a chair turned the wrong way round (back on +Z) is flagged", () => {
    const { j, m } = base();
    const chair = j.nodes.find((x) => x.name === "chair_spindle_low")!;
    for (const ci of chair.children!) {
      const acc = j.accessors[j.meshes[j.nodes[ci]!.mesh!]!.primitives[0]!.attributes.POSITION!]!;
      const [lo, hi] = [acc.min![2]!, acc.max![2]!];
      acc.min![2] = -hi;
      acc.max![2] = -lo;
    }
    expect(fails(j, m, /^orient: chair_spindle_low/)).toBe(true);
  });
});

describe("runtime loader (libraryFromScene on the real GLB, parsed by GLTFLoader)", () => {
  const parse = (buf: Uint8Array) =>
    new Promise<THREE.Object3D>((res, rej) => {
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      new GLTFLoader().parse(ab, "", (g) => res(g.scene), rej);
    });

  it("returns all seven assets with position + normal only, non-indexed, and the glTF triangle counts", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    expect([...lib.keys()].sort()).toEqual(Object.keys(ASSET_SPECS).sort());
    for (const a of assetsOf(json)) {
      let tris = 0;
      for (const p of lib.get(a.id as AssetId)!) {
        expect(Object.keys(p.geometry.attributes).sort()).toEqual(["normal", "position"]);
        expect(p.geometry.index).toBeNull();
        tris += p.geometry.getAttribute("position").count / 3;
      }
      expect(tris, a.id).toBe(a.triangles);
    }
  });

  it("the _nocast suffix survives GLTFLoader's node-name sanitising: exactly the seven spindles and the book covers do not cast", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const noCast = (id: AssetId) => lib.get(id)!.filter((p) => !p.cast).length;
    expect(noCast("chair_spindle_low")).toBe(7);
    expect(noCast("book_stack")).toBe(6);
    expect(noCast("counter_window")).toBe(0);
    const expectNoCastParts = assetsOf(json).flatMap((a) => a.parts.filter(isNoCast)).length;
    expect([...lib.values()].flat().filter((p) => !p.cast).length).toBe(expectNoCastParts);
  });

  it("slots come from pal.<slot>; the lamp bulb is glow; the footprint of the counter matches the layout rectangle", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    expect(lib.get("lamp_brass")!.map((p) => p.slot).sort()).toEqual(["brass", "brass", "glow"]);
    expect(new Set(lib.get("chair_spindle_low")!.map((p) => p.slot))).toEqual(new Set(["woodHoney", "fabricCream"]));
    const f = footprints(lib).get("counter_window")!;
    const o = LAYOUT.obstacles.find((q) => q.id === "counter-window")!.rect;
    expect(f.maxX - f.minX).toBeCloseTo(o.x1 - o.x0, 2);
    expect(f.maxZ - f.minZ).toBeCloseTo(o.z1 - o.z0, 2);
  });

  it("an unknown material name falls back to placeholder with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const root = new THREE.Group();
    const a = new THREE.Group();
    a.name = "book_stack";
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial({ name: "pal.notASlot" }));
    a.add(m);
    root.add(a);
    expect(libraryFromScene(root).get("book_stack")![0]!.slot).toBe("placeholder");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("forceFail rejects without touching the network (?assets=fail)", async () => {
    await expect(loadFurniture("/never-fetched.glb", { forceFail: true })).rejects.toThrow(/on purpose/);
  });
});
