import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it, vi } from "vitest";
import { AVATAR_BASE, BAR_DECOR_MAX, BOARDS, CHAIR_WINDSOR_TOP, DIMS, LAYOUT, PALM, SHELF, TERRACE, TRIM, WALL_SHELF } from "../layout";
import { hairFit } from "../avatar/base";
import { SHEER_FOLD } from "../env/cel";
import { isSlotName } from "../env/palette";
import { beachHeight } from "../env/shore";
import { sunDir } from "../env/sun";
import { architectureBoxes } from "./architecture";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { contactFootprints, footprints, libraryFromScene, loadFurniture } from "./assets";
import { contactPatches } from "./contact";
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
type Manifest = Record<string, { min: number[]; max: number[]; triangles: number; slots: string[]; seatY?: number; head?: { y0: number; y1: number } }>;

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

const isNoCast = (p: Part) => p.name.includes("_nocast") || p.meshName.includes("_nocast");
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
    // 4 manifest 包围盒 / 规格。原点：缺省在占地中心的地面上；"pot" / "wall" 的资产改查它的花盆 / 背板（assetSpecs.ts 的 origin）
    const origin = spec.origin ?? "floor";
    if (origin === "floor") {
      if (Math.abs(m.min[1]!) > 0.002) v.push(`4: ${a.id} min.y ${m.min[1]} is not 0 ±2 mm`);
      for (const k of [0, 2]) if (Math.abs((m.min[k]! + m.max[k]!) / 2) > 0.01 + 1e-6) v.push(`4: ${a.id} axis ${k} is not centred (${m.min[k]}..${m.max[k]})`);
    } else if (origin === "worn") {
      // 戴在头上的东西：原点是戴它的小人（候选 A）脚下，它自己悬在头的范围里——不低于 A 的下巴，比头顶高出不到 12 cm，左右前后不比头宽出 10 cm 以上
      const chin = DIMS.avatarHeight - AVATAR_BASE.hairHead;
      if (m.min[1]! < chin - 1e-6) v.push(`4: ${a.id} hangs below the chin (${m.min[1]} < ${chin})`);
      if (m.max[1]! < DIMS.avatarHeight || m.max[1]! > DIMS.avatarHeight + 0.12) v.push(`4: ${a.id} top ${m.max[1]} is not within 12 cm above the crown ${DIMS.avatarHeight}`);
      const half = AVATAR_BASE.hairHead / 2 + 0.1;
      for (const k of [0, 2]) if (m.min[k]! < -half || m.max[k]! > half) v.push(`4: ${a.id} axis ${k} reaches ${m.min[k]}..${m.max[k]}, more than 10 cm outside the head`);
    } else {
      // 锚零件的名字可以带 _nocast / _noline 标记（椰子树整棵都带）
      const tag = origin === "pot" ? "pot" : origin === "base" ? "base" : "plate";
      const anchor = a.parts.find((p) => p.name.replace(/_nocast|_noline/g, "") === `${a.id}_${tag}`);
      if (!anchor) v.push(`4: ${a.id} has origin "${origin}" but no _${tag} part`);
      else {
        const mid = (k: number) => (anchor.min[k]! + anchor.max[k]!) / 2;
        if (Math.abs(mid(0)) > 0.01 + 1e-6) v.push(`4: ${a.id} ${anchor.name} is not centred on x (${mid(0)})`);
        if (origin === "pot" || origin === "base") {
          if (Math.abs(anchor.min[1]!) > 0.002) v.push(`4: ${a.id} pot bottom ${anchor.min[1]} is not 0 ±2 mm`);
          if (Math.abs(mid(2)) > 0.01 + 1e-6) v.push(`4: ${a.id} pot is not centred on z (${mid(2)})`);
        } else {
          // 背板中心在 y = 0；整块背板在安装平面（z = 0）后面，埋进去至少 TRIM.embed
          if (Math.abs(mid(1)) > 0.01 + 1e-6) v.push(`4: ${a.id} plate centre is not at y = 0 (${mid(1)})`);
          if (anchor.max[2]! > 1e-6 || anchor.min[2]! > -TRIM.embed + 1e-6) v.push(`4: ${a.id} plate spans z ${anchor.min[2]}..${anchor.max[2]}, want it behind the mounting plane and embedded >= ${TRIM.embed}`);
        }
      }
    }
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
      // 坐垫顶 = 座面高（小人坐下时的 y）：零件 <id>_cushion
      const cushion = a.parts.find((p) => p.name === `${a.id}_cushion`);
      if (!cushion || Math.abs(cushion.max[1]! - spec.seatY) > 0.005) v.push(`seat: ${a.id} cushion top ${cushion?.max[1]} is not seatY ${spec.seatY} ±5 mm`);
    }
  }
  // 6 台面尺寸 = 布局障碍物矩形；背板（apron）在 +Z 一侧（贴海那一侧的墙）
  const cm = assets.find((a) => a.id === "counter_window");
  const ob = LAYOUT.obstacles.find((o) => o.id === "counter-window");
  if (cm && ob) {
    if (Math.abs(cm.max[0]! - cm.min[0]! - (ob.rect.x1 - ob.rect.x0)) > 0.01) v.push(`6: counter width ${cm.max[0]! - cm.min[0]!} vs layout ${ob.rect.x1 - ob.rect.x0}`);
    // 后沿（+Z，贴墙一侧）比布局矩形多伸出 TRIM.embed 插进墙里；前沿（-Z）与矩形前沿齐平；原点在矩形中心
    const halfD = (ob.rect.z1 - ob.rect.z0) / 2;
    if (Math.abs(cm.max[2]! - (halfD + TRIM.embed)) > 0.002) v.push(`6: counter back is at +${cm.max[2]!.toFixed(4)}, want the rectangle's back +${halfD} plus TRIM.embed ${TRIM.embed}`);
    if (Math.abs(cm.min[2]! + halfD) > 0.002) v.push(`6: counter front is at ${cm.min[2]!.toFixed(4)}, want flush with the rectangle's front ${-halfD}`);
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

  it("the counter's top and back panel, once placed, are embedded in the sea-side wall by TRIM.embed (2 cm): no seam at the wall", () => {
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    const p = furniturePlacements(LAYOUT).find((q) => q.asset === "counter_window")!;
    const wall = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    const face = wall.at - DIMS.wallThickness / 2; // 墙的室内一侧
    for (const name of ["_top", "_apron"]) {
      const part = cm.parts.find((q) => q.name.endsWith(name))!;
      expect(p.z + part.max[2]! - face, name).toBeCloseTo(TRIM.embed, 3);
    }
    expect(p.z + cm.max[2]! - face).toBeCloseTo(TRIM.embed, 3);
    // 前沿仍与布局矩形齐平
    expect(p.z + cm.min[2]!).toBeCloseTo(LAYOUT.obstacles.find((o) => o.id === "counter-window")!.rect.z0, 3);
  });

  const slotOf = (j: Gltf, partName: string) => {
    const n = j.nodes.find((x) => x.name === partName)!;
    return j.materials![j.meshes[n.mesh!]!.primitives[0]!.material!]!.name!.slice(4);
  };

  it("the counter: boards (woodPanel) for the back panel, honey top and corbels; corbels are 8 cm wide and embedded >= 2 cm into the panel and the top", () => {
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    expect(slotOf(json, "counter_window_apron")).toBe("woodPanel");
    expect(slotOf(json, "counter_window_top")).toBe("woodCounter");
    const top = cm.parts.find((q) => q.name === "counter_window_top")!;
    const apron = cm.parts.find((q) => q.name === "counter_window_apron")!;
    // glTF：背板（靠墙）在 +Z，人坐的一侧是 -Z；背板前面 = apron.min.z
    const corbels = cm.parts.filter((q) => /_bracket\d+$/.test(q.name));
    expect(corbels.length).toBeGreaterThanOrEqual(6);
    for (const c of corbels) {
      expect(slotOf(json, c.name)).toBe("woodHoney");
      expect(c.max[0]! - c.min[0]!, c.name).toBeCloseTo(0.08, 2);
      expect(c.max[1]!, `${c.name} into the top`).toBeGreaterThanOrEqual(top.min[1]! + TRIM.embed - 1e-6);
      expect(c.max[1]!, `${c.name} stays inside the top`).toBeLessThanOrEqual(top.max[1]!);
      expect(c.max[2]!, `${c.name} into the panel`).toBeGreaterThanOrEqual(apron.min[2]! + TRIM.embed - 1e-6);
      expect(c.max[2]!, `${c.name} stays inside the panel`).toBeLessThanOrEqual(apron.max[2]!);
      expect(c.min[2]!, `${c.name} reaches out into the room`).toBeLessThan(apron.min[2]! - 0.15);
      expect(c.max[1]! - c.min[1]!, `${c.name} height`).toBeGreaterThan(0.2);
    }
  });

  it("BOARDS (layout.ts) matches the real joints: the back panel's boards start at counterPanel.x0, the first batten sits one pitch later, and the top's board rows start at the counter rect's z0", () => {
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    const o = LAYOUT.obstacles.find((q) => q.id === "counter-window")!.rect;
    const cx = (o.x0 + o.x1) / 2;
    const apron = cm.parts.find((q) => q.name === "counter_window_apron")!;
    const bat = cm.parts.find((q) => q.name.startsWith("counter_window_battens"))!;
    expect(cx + apron.min[0]!).toBeCloseTo(BOARDS.counterPanel.x0, 4);
    expect(apron.min[0]! + (o.x1 - o.x0) / 2).toBeCloseTo(BOARDS.counterPanel.inset, 4);
    // 第一条板缝压条（宽 1.2 cm）的中心 = x0 + pitch：压条的最小 x = 它的中心 − 0.6 cm
    expect(cx + bat.min[0]! + 0.006).toBeCloseTo(BOARDS.counterPanel.x0 + BOARDS.counterPanel.pitch, 4);
    expect(BOARDS.counterTop.z0).toBe(o.z0);
    expect(BOARDS.counterTop.depth).toBeCloseTo(o.z1 - o.z0, 9);
  });

  it("no coplanar tops at the window counter: parts that overlap in plan (panel, strip, corbels, and the wainscot battens buried in the panel) end at heights at least 2 mm apart", () => {
    // 共面的两个面谁盖住谁只看绘制先后，而批次内部的先后会随新增的槽位和资产变（env/renderOrder.ts）。这些顶面都埋在台面里，互相错开 1 cm。
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    const pl = furniturePlacements(LAYOUT).find((q) => q.asset === "counter_window")!;
    expect(pl.yaw).toBe(0); // 下面直接平移零件的包围盒
    type B = { name: string; min: number[]; max: number[] };
    const world = (q: Part): B => ({ name: q.name, min: [q.min[0]! + pl.x, q.min[1]! + pl.y, q.min[2]! + pl.z], max: [q.max[0]! + pl.x, q.max[1]! + pl.y, q.max[2]! + pl.z] });
    const part = (re: RegExp) => cm.parts.filter((q) => re.test(q.name)).map(world);
    const apron = part(/_apron$/);
    const solids: B[] = [...apron, ...part(/_apronStrip$/), ...part(/_bracket\d+$/)];
    expect(solids).toHaveLength(2 + 8);
    const overlap = (a: B, b: B, k: number) => Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!);
    const inPlan = (a: B, b: B) => overlap(a, b, 0) > 1e-3 && overlap(a, b, 2) > 1e-3;
    const battens: B[] = architectureBoxes(LAYOUT)
      .filter((b) => b.part === "wainscot-batten")
      .map((b) => ({ name: b.part, min: [...b.min], max: [...b.max] }))
      .filter((b) => inPlan(b, apron[0]!));
    expect(battens.length).toBeGreaterThan(10); // 台面后面的那些板条
    const all = [...solids, ...battens];
    let pairs = 0;
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i]!, all[j]!];
        if (!inPlan(a, b)) continue;
        pairs++;
        expect(Math.abs(a.max[1]! - b.max[1]!), `tops of ${a.name} (${a.max[1]!.toFixed(3)}) and ${b.name} (${b.max[1]!.toFixed(3)})`).toBeGreaterThanOrEqual(0.002 - 1e-9);
      }
    expect(pairs).toBeGreaterThanOrEqual(1 + 8 + 8 + battens.length); // 背板↔压条、背板↔托架、压条↔托架、背板↔每根板条
  });

  it("the counter back panel: woodPanel boards, a 13 cm woodDark strip under the top (1.5 cm proud, embedded 5 cm), and a dark 1.2 cm batten every 0.30 m (non-casting, no outline, 5 mm proud, embedded 2 cm)", () => {
    const cm = assetsOf(json).find((a) => a.id === "counter_window")!;
    const apron = cm.parts.find((q) => q.name === "counter_window_apron")!;
    const top = cm.parts.find((q) => q.name === "counter_window_top")!;
    const strip = cm.parts.find((q) => q.name === "counter_window_apronStrip")!;
    expect(slotOf(json, strip.name)).toBe("woodDark");
    expect(isNoCast(strip)).toBe(false); // 厚 6.5 cm，会投影
    // 台面底 = top.min.y；可见高 12–15 cm，顶端插进台面 >= 2 cm
    expect(top.min[1]! - strip.min[1]!).toBeGreaterThanOrEqual(0.12);
    expect(top.min[1]! - strip.min[1]!).toBeLessThanOrEqual(0.15);
    expect(strip.max[1]!).toBeGreaterThanOrEqual(top.min[1]! + TRIM.embed - 1e-6);
    // glTF：背板前面 = apron.min.z（朝房间）；压条凸出 1–2 cm，向里埋进 >= 2 cm；两端缩进（不与背板端面共面）
    expect(apron.min[2]! - strip.min[2]!).toBeGreaterThanOrEqual(0.01 - 1e-6);
    expect(apron.min[2]! - strip.min[2]!).toBeLessThanOrEqual(0.02 + 1e-6);
    expect(strip.max[2]!).toBeGreaterThanOrEqual(apron.min[2]! + TRIM.embed);
    expect(apron.max[0]! - strip.max[0]!).toBeGreaterThanOrEqual(0.003);
    // 板缝压条
    const bat = cm.parts.find((q) => q.name.startsWith("counter_window_battens"))!;
    expect(slotOf(json, bat.name)).toBe("woodDark");
    expect(isNoCast(bat)).toBe(true);
    expect(bat.name.includes("_noline")).toBe(true);
    const n = bat.triangles / 12; // 每条是一个 12 面的盒子
    expect(Number.isInteger(n)).toBe(true);
    const pw = apron.max[0]! - apron.min[0]!;
    expect(Math.abs(n - pw / 0.3)).toBeLessThanOrEqual(1.5);
    expect(apron.min[2]! - bat.min[2]!).toBeGreaterThanOrEqual(0.003 - 1e-6); // 凸出 >= 3 mm
    expect(bat.max[2]!).toBeGreaterThanOrEqual(apron.min[2]! + TRIM.embed - 1e-6); // 埋进背板 >= 2 cm
    expect(bat.max[1]!).toBeGreaterThanOrEqual(strip.min[1]! + TRIM.embed); // 顶端埋进压条
    expect(bat.min[1]!).toBeLessThanOrEqual(0.001); // 一直到地面
  });

  it("the hydrangea florets are all _noline (and _nocast); the smooth cores are _noline too, the lumpy silhouette sphere carries the head's ink line (outlined, _nocast)", () => {
    const vase = assetsOf(json).find((a) => a.id === "vase_hydrangea")!;
    const florets = vase.parts.filter((q) => q.name.includes("_florets_"));
    expect(florets.length).toBeGreaterThanOrEqual(3);
    for (const q of florets) {
      expect(q.name.includes("_noline"), q.name).toBe(true);
      expect(isNoCast(q), q.name).toBe(true);
    }
    for (let h = 0; h < 3; h++) {
      expect(vase.parts.find((q) => q.name.startsWith(`vase_hydrangea_head${h}_noline`)), `core ${h}`).toBeTruthy(); // 光滑核心球不再描边
      const sil = vase.parts.find((q) => q.name.startsWith(`vase_hydrangea_head${h}_silhouette`))!;
      expect(sil, `silhouette ${h}`).toBeTruthy();
      expect(sil.name.includes("_noline"), sil.name).toBe(false); // 轮廓球描边：墨线沿它的凹凸外形
      expect(isNoCast(sil), sil.name).toBe(true);
    }
  });

  it("the lamp shade is ribbed: 32 segments (8 ribs x 4), still R 16 cm", () => {
    const shade = assetsOf(json).find((a) => a.id === "lamp_brass")!.parts.find((q) => q.name === "lamp_brass_shade")!;
    expect(shade.triangles).toBeGreaterThanOrEqual(400);
  });

  it("the long table: plan size = the layout's table-a rectangle (table-b is the same size), top at tableHeight in the woodTable slot, >= 0.52 m of knee room under the apron, no stretcher between the long sides", () => {
    const t = assetsOf(json).find((a) => a.id === "table_long")!;
    const [ta, tb] = ["table-a", "table-b"].map((id) => LAYOUT.obstacles.find((o) => o.id === id)!.rect);
    expect(tb!.x1 - tb!.x0).toBeCloseTo(ta!.x1 - ta!.x0, 9);
    expect(tb!.z1 - tb!.z0).toBeCloseTo(ta!.z1 - ta!.z0, 9);
    expect(Math.abs(t.max[0]! - t.min[0]! - (ta!.x1 - ta!.x0))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(t.max[2]! - t.min[2]! - (ta!.z1 - ta!.z0))).toBeLessThanOrEqual(0.005);
    const top = t.parts.find((q) => q.name === "table_long_top")!;
    expect(slotOf(json, top.name)).toBe("woodTable"); // 桌面板的着色变体只认这个槽位
    expect(Math.abs(top.max[1]! - DIMS.tableHeight)).toBeLessThanOrEqual(0.005);
    expect(BOARDS.tableTop.depth).toBeCloseTo(top.max[2]! - top.min[2]!, 3); // 板行从桌面的北沿起量、铺满整个进深
    // 桌下净高：腿伸得进去（座高 0.40 + 0.12）。除了四条腿（和腿上段的方块），没有任何零件低于它
    const low = t.parts.filter((q) => !/_leg(Block)?\d$/.test(q.name) && q.min[1]! < DIMS.seatHeight + 0.12 - 1e-6);
    expect(low.map((q) => q.name)).toEqual([]);
    expect(t.parts.filter((q) => /_leg\d$/.test(q.name))).toHaveLength(4);
  });

  it("the windsor chair: a bow back (no top rail, no ears) with 7 casting spindles, a cream cushion, back no higher than CHAIR_WINDSOR_TOP; the armchair: sage upholstery, cream cushion, back on -Z", () => {
    const chair = assetsOf(json).find((a) => a.id === "chair_windsor")!;
    const sp = chair.parts.filter((q) => /_spindle\d$/.test(q.name));
    expect(sp).toHaveLength(7);
    for (const q of sp) expect(isNoCast(q), q.name).toBe(false);
    expect(chair.parts.some((q) => /_rail$|_ear\d$/.test(q.name))).toBe(false);
    const bow = chair.parts.find((q) => q.name === "chair_windsor_bow")!;
    expect(bow.max[1]!).toBe(chair.max[1]!); // 最高的零件是弓
    expect(chair.max[1]!).toBeLessThanOrEqual(CHAIR_WINDSOR_TOP);
    expect(chair.max[1]!).toBeGreaterThan(CHAIR_WINDSOR_TOP - 0.03); // 高背：不是又一把矮椅
    expect(slotOf(json, "chair_windsor_cushion")).toBe("fabricCream");
    const arm = assetsOf(json).find((a) => a.id === "armchair_reading")!;
    expect(slotOf(json, "armchair_reading_back")).toBe("fabricSage");
    expect(slotOf(json, "armchair_reading_cushion")).toBe("fabricCream");
    expect(arm.parts.find((q) => q.name === "armchair_reading_back")!.max[1]!).toBe(arm.max[1]!);
  });

  it("the bookshelf bay: the five board tops are SHELF.levels (board0 = the cabinet's counter), a darker back panel, both side panels run floor to top with finished outer faces, the cornice and counter end 2 mm short of the bay", () => {
    const bay = assetsOf(json).find((a) => a.id === "bookshelf_bay")!;
    SHELF.levels.forEach((y, k) => {
      const b = bay.parts.find((q) => q.name === `bookshelf_bay_board${k}`)!;
      expect(b, `board${k}`).toBeTruthy();
      expect(Math.abs(b.max[1]! - y), `board${k} top ${b.max[1]}`).toBeLessThanOrEqual(0.003);
    });
    expect(bay.parts.filter((q) => /_board\d$/.test(q.name))).toHaveLength(SHELF.levels.length);
    expect(slotOf(json, "bookshelf_bay_back")).toBe("woodDark"); // M2b 第 1 轮：格子要有深处（原来是 woodPanel，只比立板暗 14 级）
    for (const n of ["side0", "side1"]) {
      const s = bay.parts.find((q) => q.name === `bookshelf_bay_${n}`)!;
      expect(s.min[1]!).toBeLessThanOrEqual(0.001);
      expect(s.max[1]!).toBeGreaterThan(SHELF.height - 0.05);
      expect(s.max[0]! - s.min[0]!).toBeCloseTo(SHELF.side - 0.0025, 3); // M2b 第 1 轮：外侧面比跨的边界退进 2.5 mm（相邻两跨之间一道 5 mm 的真缝，描边落在缝里），内侧面不动
      expect(Math.min(Math.abs(s.min[0]!), Math.abs(s.max[0]!))).toBeCloseTo(SHELF.bay / 2 - SHELF.side, 3);
    }
    expect(SHELF.bay / 2 - Math.max(...bay.parts.map((q) => q.max[0]!))).toBeGreaterThanOrEqual(0.002 - 1e-6); // 没有零件够到跨的边界：最宽的是檐口和台口（各短 2 mm）
    expect(SHELF.bay / 2 - Math.max(...bay.parts.map((q) => q.max[0]!))).toBeLessThanOrEqual(0.003);
    for (const n of ["cornice", "board0"]) {
      const q = bay.parts.find((x) => x.name === `bookshelf_bay_${n}`)!;
      expect(SHELF.bay / 2 - q.max[0]!, n).toBeGreaterThanOrEqual(0.002 - 1e-6); // 不与立板的外侧面共面
      expect(q.max[2]!, `${n} reaches the front plane`).toBeCloseTo(SHELF.depth / 2, 3);
    }
    // 层间净高放得下一排书（0.34）
    const b1 = bay.parts.find((q) => q.name === "bookshelf_bay_board1")!;
    expect(b1.min[1]! - SHELF.levels[0]).toBeGreaterThanOrEqual(0.34 + 0.05);
  });

  const ROW_IDS = ["book_row_a", "book_row_b", "book_row_c", "book_row_d", "book_row_e", "book_row_f"] as const;
  it("the book rows fit a shelf (width <= SHELF.row.width, depth <= SHELF.row.depth, height <= 0.34), every part is both _nocast and _noline, a-d are full rows and e-f half rows, and every row's spine plane sits at the same z", () => {
    const front = new Set<string>();
    for (const id of ROW_IDS) {
      const r = assetsOf(json).find((a) => a.id === id)!;
      expect(r.max[0]! - r.min[0]!, id).toBeLessThanOrEqual(SHELF.row.width + 1e-6);
      expect(r.max[2]! - r.min[2]!, id).toBeLessThanOrEqual(SHELF.row.depth + 1e-6);
      expect(r.max[1]!, id).toBeLessThanOrEqual(0.34);
      expect(r.parts.length, id).toBeLessThanOrEqual(6); // 同色的书合并成一个零件
      for (const q of r.parts) {
        expect(isNoCast(q), q.name).toBe(true);
        expect(q.name.includes("_noline"), q.name).toBe(true);
      }
      const full = id <= "book_row_d";
      if (full) expect(r.max[0]! - r.min[0]!, id).toBeGreaterThanOrEqual(1.15);
      else expect(r.max[0]! - r.min[0]!, id).toBeLessThanOrEqual(SHELF.row.width * 0.7);
      front.add(r.max[2]!.toFixed(4));
    }
    expect(front.size).toBe(1); // 书脊的前口平面（glTF +Z）对每一排都在同一个 z：摆放时不用逐排查包围盒
  });

  it("the sconce: exactly one pal.glow part (the shade); its back plate reaches 2 cm into the bookshelf's side panel when the origin is on the bay's front plane; the ladder's footprint is the layout's ladder rectangle and its top leans to -Z (the north wall)", () => {
    const sconce = assetsOf(json).find((a) => a.id === "sconce_wall")!;
    expect(sconce.parts.filter((q) => slotOf(json, q.name) === "glow").map((q) => q.name)).toEqual(["sconce_wall_shade"]);
    const plate = sconce.parts.find((q) => q.name === "sconce_wall_plate")!;
    const side = assetsOf(json).find((a) => a.id === "bookshelf_bay")!.parts.find((q) => q.name === "bookshelf_bay_side0")!;
    const face = side.max[2]! - SHELF.depth / 2; // 立板正面相对书架正面平面的位置（负 = 退进）
    expect(face).toBeLessThan(0);
    expect(plate.min[2]!).toBeLessThanOrEqual(face - TRIM.embed + 1e-6); // 埋进立板 >= 2 cm
    expect(plate.max[2]!).toBeGreaterThanOrEqual(face + 0.002); // 背板正面凸出立板（不共面）
    expect(plate.max[0]! - plate.min[0]!).toBeLessThanOrEqual(2 * SHELF.side); // 放得进跨缝处两块立板拼成的 8 cm
    const ladder = assetsOf(json).find((a) => a.id === "ladder_library")!;
    const lr = LAYOUT.obstacles.find((o) => o.id === "ladder")!;
    expect(Math.abs(ladder.max[0]! - ladder.min[0]! - (lr.rect.x1 - lr.rect.x0))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(ladder.max[2]! - ladder.min[2]! - (lr.rect.z1 - lr.rect.z0))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(ladder.max[1]! - lr.height)).toBeLessThanOrEqual(0.005);
    const top = ladder.parts.reduce((b, q) => (q.max[1]! > b.max[1]! ? q : b));
    expect((top.min[2]! + top.max[2]!) / 2).toBeLessThan(-0.2);
  });

  it("the trailing plant hangs on the +Z (room) side below its pot, and its vines and leaves neither cast nor are outlined", () => {
    const plant = assetsOf(json).find((a) => a.id === "plant_trailing")!;
    expect(plant.min[1]!).toBeLessThan(-0.3);
    const hanging = plant.parts.filter((q) => q.min[1]! < -0.01);
    expect(hanging.length).toBeGreaterThanOrEqual(2);
    for (const q of hanging) {
      expect(isNoCast(q), q.name).toBe(true);
      expect(q.name.includes("_noline"), q.name).toBe(true);
      expect(q.max[2]!, q.name).toBeGreaterThan(0.1);
    }
  });

  it("the monstera: footprint <= 0.9 x 0.9 and no leaf more than 0.25 m outside the layout's plant-monstera rectangle, clear of the west wall at yaw 0, fullest on +Z, leaves and stems all _nocast, a ceramic pot with dark soil", () => {
    const plant = assetsOf(json).find((a) => a.id === "plant_monstera")!;
    const o = LAYOUT.obstacles.find((q) => q.id === "plant-monstera")!;
    const [hx, hz] = [(o.rect.x1 - o.rect.x0) / 2, (o.rect.z1 - o.rect.z0) / 2];
    expect(plant.max[0]! - plant.min[0]!).toBeLessThanOrEqual(0.9);
    expect(plant.max[2]! - plant.min[2]!).toBeLessThanOrEqual(0.9);
    expect(Math.max(plant.max[0]!, -plant.min[0]!)).toBeLessThanOrEqual(hx + 0.25);
    expect(Math.max(plant.max[2]!, -plant.min[2]!)).toBeLessThanOrEqual(hz + 0.25);
    // 摆在矩形中心、yaw 0：西墙的室内面在 −x 一侧；叶子离它至少 5 cm
    const west = LAYOUT.walls.find((w) => w.id === "lib-w")!;
    const face = west.at + DIMS.wallThickness / 2;
    expect((o.rect.x0 + o.rect.x1) / 2 + plant.min[0]! - face).toBeGreaterThanOrEqual(0.05);
    expect(Math.abs(plant.max[1]! - o.height)).toBeLessThanOrEqual(0.1); // 布局里障碍物的高度（看海规则用它）
    const pot = plant.parts.find((q) => q.name === "plant_monstera_pot")!;
    expect(slotOf(json, pot.name)).toBe("ceramic");
    expect(pot.max[0]! - pot.min[0]!).toBeLessThanOrEqual(o.rect.x1 - o.rect.x0); // 盆在矩形里
    expect(pot.max[1]!).toBeCloseTo(0.38, 2);
    const green = plant.parts.filter((q) => /_leaves_|_stems/.test(q.name));
    expect(green.length).toBeGreaterThanOrEqual(4); // 三种叶色 + 叶柄
    for (const q of green) expect(isNoCast(q), q.name).toBe(true);
    expect(plant.parts.filter((q) => !/_leaves_|_stems/.test(q.name)).map((q) => q.name).sort()).toEqual(["plant_monstera_pot", "plant_monstera_soil"]);
    expect(new Set(green.map((q) => slotOf(json, q.name)))).toEqual(new Set(["leaf", "leafLight", "leafOlive", "vineStem"]));
    // 最茂盛的一面朝 +Z：叶片的三角面多数在 z > 0 一侧（按零件包围盒的中心粗估：主色叶的中心偏 +Z）
    const main = plant.parts.find((q) => q.name.startsWith("plant_monstera_leaves_leaf_"))!;
    expect((main.min[2]! + main.max[2]!) / 2).toBeGreaterThan(-0.05);
    expect(plant.max[2]!).toBeGreaterThan(0.35);
  });

  const CURTAIN_IDS = ["curtain_l", "curtain_r"] as const;
  it("the curtains: a cloth in ONE sheer slot, a _noline fabricSheerFold tie, a brass hook, 0.665 wide, 2.32 tall, mirrored l / r", () => {
    const bx = (id: string) => assetsOf(json).find((a) => a.id === id)!;
    for (const id of CURTAIN_IDS) {
      const c = bx(id);
      const cloth = c.parts.find((q) => q.name === `${id}_cloth`)!;
      const slots = json.meshes.find((m) => m.name === cloth.meshName)!.primitives.map((p) => json.materials![p.material!]!.name);
      expect(slots).toEqual(["pal.fabricSheer"]); // 单一材质槽：褶的明暗由纱着色器按法线算，不再逐面换色（第 3 轮评审）
      const tie = c.parts.find((q) => q.name.startsWith(`${id}_tie`))!;
      expect(tie.name.includes("_noline")).toBe(true);
      expect(slotOf(json, tie.name)).toBe("fabricSheerFold");
      expect(Math.min(tie.max[0]! - tie.min[0]!, tie.max[1]! - tie.min[1]!, tie.max[2]! - tie.min[2]!)).toBeGreaterThanOrEqual(0.02);
      const hooks = c.parts.filter((q) => q.name.includes("_hook"));
      expect(hooks.length).toBeGreaterThanOrEqual(2);
      for (const q of hooks) expect(slotOf(json, q.name), q.name).toBe("brass");
      expect(c.max[0]! - c.min[0]!).toBeCloseTo(0.665, 2);
      expect(c.max[1]!).toBeCloseTo(2.32, 3);
      expect(c.min[1]!).toBeLessThanOrEqual(0.002);
      expect(c.max[2]! - c.min[2]!).toBeGreaterThanOrEqual(0.02); // 厚度
    }
    const l = bx("curtain_l");
    const r = bx("curtain_r");
    expect(r.min[0]!).toBeCloseTo(-l.max[0]!, 4);
    expect(r.max[0]!).toBeCloseTo(-l.min[0]!, 4);
    expect(r.triangles).toBe(l.triangles);
  });

  it("the tie hangs about 6 cm lower in the middle than at its ends (sag), at about 30 % of the height", () => {
    // 系带是一条弧：整体高度跨度 = 椭圆截面 5 cm + 下垂 6 cm = 约 11 cm；位置在 0.30 × 2.32 = 0.70 附近
    for (const id of CURTAIN_IDS) {
      const tie = assetsOf(json).find((a) => a.id === id)!.parts.find((q) => q.name.startsWith(`${id}_tie`))!;
      const span = tie.max[1]! - tie.min[1]!;
      expect(span).toBeGreaterThan(0.1);
      expect(span).toBeLessThan(0.12);
      const mid = (tie.min[1]! + tie.max[1]!) / 2;
      expect(mid / 2.32).toBeGreaterThan(0.27);
      expect(mid / 2.32).toBeLessThan(0.33);
    }
  });

  it("the chair has exactly 5 casting spindles of >= 2.2 cm, 6 cm apart, a turned bead on each leg and an ear at each end of the top rail", () => {
    const chair = assetsOf(json).find((a) => a.id === "chair_spindle_low")!;
    const sp = chair.parts.filter((q) => /_spindle\d+/.test(q.name)).sort((a, b) => a.min[0]! - b.min[0]!);
    expect(sp).toHaveLength(5);
    for (const q of sp) {
      expect(isNoCast(q), q.name).toBe(false);
      expect(Math.min(q.max[0]! - q.min[0]!, q.max[2]! - q.min[2]!), q.name).toBeGreaterThanOrEqual(0.022 - 1e-4);
    }
    for (let i = 1; i < sp.length; i++) {
      const pitch = (sp[i]!.min[0]! + sp[i]!.max[0]!) / 2 - (sp[i - 1]!.min[0]! + sp[i - 1]!.max[0]!) / 2;
      expect(pitch).toBeCloseTo(0.06, 3);
    }
    expect(chair.parts.filter((q) => /_bead\d$/.test(q.name))).toHaveLength(4);
    expect(chair.parts.filter((q) => /_ear\d$/.test(q.name))).toHaveLength(2);
    expect(chair.max[1]!).toBeLessThanOrEqual(DIMS.tableHeight);
  });

  it("the lamp: a glowing shade (R 16 cm, 12 cm) with a brass rim and finial, brass stem and base, 0.48 m tall", () => {
    const lamp = assetsOf(json).find((a) => a.id === "lamp_brass")!;
    expect(slotOf(json, "lamp_brass_shade")).toBe("glow");
    for (const n of ["base", "rim", "finial"]) expect(slotOf(json, `lamp_brass_${n}`), n).toBe("brass");
    const shade = lamp.parts.find((q) => q.name === "lamp_brass_shade")!;
    expect((shade.max[0]! - shade.min[0]!) / 2).toBeCloseTo(0.16, 2);
    expect(shade.max[1]! - shade.min[1]!).toBeCloseTo(0.12, 2);
    expect(lamp.max[1]!).toBeCloseTo(0.48, 1);
    const rim = lamp.parts.find((q) => q.name === "lamp_brass_rim")!;
    expect(rim.max[0]! - rim.min[0]!).toBeGreaterThan(shade.max[0]! - shade.min[0]!); // 圈比灯罩宽
    expect(rim.min[1]!).toBeLessThan(shade.min[1]! + 0.001); // 在灯罩下沿
  });

  it("the hydrangea: 3 heads of 22-28 florets each (one colour per floret, three petal slots, blue on the downward ones), 8-9 cm radius, mostly white / blue / blue, 6 large leaves", () => {
    const vase = assetsOf(json).find((a) => a.id === "vase_hydrangea")!;
    const mostly: string[] = [];
    const allSlots = new Set<string>();
    for (let h = 0; h < 3; h++) {
      const fl = vase.parts.filter((q) => q.name.startsWith(`vase_hydrangea_head${h}_florets_`));
      expect(fl.length, `head ${h}: one object per slot`).toBeGreaterThanOrEqual(3); // 蓝 / 白 / 淡紫三种颜色，每个花头都有
      expect(fl.length).toBeLessThanOrEqual(3);
      for (const q of fl) {
        expect(isNoCast(q), q.name).toBe(true);
        allSlots.add(slotOf(json, q.name));
      }
      expect(new Set(fl.map((q) => slotOf(json, q.name))), `head ${h} tones`).toEqual(new Set(["petalBlue", "petalWhite", "petalLilac"]));
      const n = fl.reduce((t, q) => t + q.triangles, 0) / 16; // 每朵 16 个三角面
      expect(Number.isInteger(n)).toBe(true);
      expect(n, `florets in head ${h}`).toBeGreaterThanOrEqual(22);
      expect(n).toBeLessThanOrEqual(28);
      const main = fl.reduce((b, q) => (q.triangles > b.triangles ? q : b));
      mostly.push(slotOf(json, main.name));
      // 蓝色小花不止一两朵：每个花头至少 3 朵蓝（朝下的蓝在花头下半的暗带里，是"第二种蓝"）
      const blue = fl.find((q) => slotOf(json, q.name) === "petalBlue")!;
      expect(blue.triangles / 16, `blue florets in head ${h}`).toBeGreaterThanOrEqual(3);
      // 核心球（会投影、不描边）和轮廓球（描边、不投影）都与多数色同槽位；核心球 + 轮廓球 + 小花的外包 = 花头，半径 8–9 cm
      const core = vase.parts.find((q) => q.name.startsWith(`vase_hydrangea_head${h}_noline`))!;
      const sil = vase.parts.find((q) => q.name.startsWith(`vase_hydrangea_head${h}_silhouette`))!;
      expect(isNoCast(core)).toBe(false);
      expect(slotOf(json, core.name)).toBe(slotOf(json, main.name));
      expect(slotOf(json, sil.name)).toBe(slotOf(json, main.name));
      // 轮廓球：比核心球大、比小花壳小（藏在花瓣里，只有描边外壳凸出来）；半径 7–8.3 cm
      const rSil = (sil.max[0]! - sil.min[0]!) / 2;
      expect(rSil, `head ${h} silhouette radius`).toBeGreaterThanOrEqual(0.07);
      expect(rSil).toBeLessThanOrEqual(0.083);
      expect(rSil).toBeGreaterThan((core.max[0]! - core.min[0]!) / 2);
      // 花头下面一圈故意没有小花（被花梗和别的花头遮住），所以半径只按水平方向（x、z 中的前后左右，glTF 的 x 与 z）量
      const lo = [0, 2].map((k) => Math.min(core.min[k]!, ...fl.map((q) => q.min[k]!)));
      const hi = [0, 2].map((k) => Math.max(core.max[k]!, ...fl.map((q) => q.max[k]!)));
      const r = Math.min(...[0, 1].map((k) => (hi[k]! - lo[k]!) / 2));
      expect(r, `head ${h} radius`).toBeGreaterThanOrEqual(0.08);
      expect(r).toBeLessThanOrEqual(0.09);
      expect(rSil, `head ${h}: silhouette hides under the florets`).toBeLessThan(r);
    }
    expect(allSlots).toEqual(new Set(["petalBlue", "petalWhite", "petalLilac"]));
    expect(mostly.sort()).toEqual(["petalBlue", "petalBlue", "petalWhite"]);
    const leaves = vase.parts.filter((q) => /_leaf\d/.test(q.name));
    expect(leaves).toHaveLength(6);
    for (const q of leaves) {
      expect(isNoCast(q), q.name).toBe(true);
      expect(Math.max(q.max[0]! - q.min[0]!, q.max[2]! - q.min[2]!), q.name).toBeGreaterThanOrEqual(0.08); // 大叶：长约 14 cm（朝向不同，水平跨度至少 8 cm）
    }
    expect(new Set(leaves.map((q) => slotOf(json, q.name)))).toEqual(new Set(["leaf", "leafOlive"]));
    expect(vase.max[1]! - vase.min[1]!).toBeGreaterThan(0.45);
    expect(vase.max[1]! - vase.min[1]!).toBeLessThan(0.52);
  });
});

// M2c 批次 A：休息室的资产。通用的七项检查在上面；这里是每件自己的约定（尺寸来自布局、座高、朝向、标记）。
describe("M2c lounge assets", () => {
  const A = (id: string) => assetsOf(json).find((a) => a.id === id)!;
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const slotOf = (partName: string) => {
    const n = json.nodes.find((x) => x.name === partName)!;
    return json.meshes[n.mesh!]!.primitives.map((p) => json.materials![p.material!]!.name!.slice(4));
  };
  const seatH = (fixture: string) => {
    const hs = new Set(LAYOUT.seats.filter((s) => s.fixture === fixture).map((s) => s.seatHeight));
    expect(hs.size, fixture).toBe(1);
    return [...hs][0]!;
  };

  it("the counters and tables match their layout obstacle: width, depth and height of the tea counter, the bar counter and the coffee table within 5 mm; the floor lamp is as tall as its obstacle and fits inside its rectangle", () => {
    for (const [id, asset] of [["tea-counter", "tea_counter"], ["bar-counter", "bar_counter"], ["coffee-table", "coffee_table"]] as const) {
      const [a, o] = [A(asset), ob(id)];
      expect(Math.abs(a.max[0]! - a.min[0]! - (o.rect.x1 - o.rect.x0)), `${asset} width`).toBeLessThanOrEqual(0.005);
      expect(Math.abs(a.max[2]! - a.min[2]! - (o.rect.z1 - o.rect.z0)), `${asset} depth`).toBeLessThanOrEqual(0.005);
      expect(Math.abs(a.max[1]! - o.height), `${asset} height`).toBeLessThanOrEqual(0.005);
      // 最高的零件是台面，顶面是平的（放东西的 y = 障碍物的高度）
      const top = a.parts.find((q) => q.name === `${asset}_top`)!;
      expect(top.max[1]!).toBe(a.max[1]!);
    }
    const [lamp, lo] = [A("lamp_floor"), ob("floor-lamp")];
    expect(Math.abs(lamp.max[1]! - lo.height)).toBeLessThanOrEqual(0.005);
    expect(lamp.max[0]! - lamp.min[0]!).toBeLessThanOrEqual(lo.rect.x1 - lo.rect.x0);
    expect(lamp.max[2]! - lamp.min[2]!).toBeLessThanOrEqual(lo.rect.z1 - lo.rect.z0);
    expect(lamp.parts.filter((q) => slotOf(q.name)[0] === "glow").map((q) => q.name)).toEqual(["lamp_floor_shade"]); // 发光的只有灯罩
    for (const q of lamp.parts.filter((x) => x.name !== "lamp_floor_shade")) expect(slotOf(q.name), q.name).toEqual(["brass"]);
  });

  it("the sofa: fits the layout's sofa-a box and, turned a quarter, sofa-b's; two cream seat cushions whose tops are the sofa seats' height, a linen body whose back is the highest part, a sea-cloth and a coral pillow below the back's top, six wooden feet", () => {
    const sofa = A("sofa_two");
    const [a, b] = [ob("sofa-a"), ob("sofa-b")];
    const [w, d] = [sofa.max[0]! - sofa.min[0]!, sofa.max[2]! - sofa.min[2]!];
    expect(w).toBeLessThanOrEqual(a.rect.x1 - a.rect.x0 + 1e-6);
    expect(d).toBeLessThanOrEqual(a.rect.z1 - a.rect.z0 + 1e-6);
    expect(w).toBeLessThanOrEqual(b.rect.z1 - b.rect.z0 + 1e-6); // 转 90° 后宽沿 z
    expect(d).toBeLessThanOrEqual(b.rect.x1 - b.rect.x0 + 1e-6);
    expect(w).toBeGreaterThan(a.rect.x1 - a.rect.x0 - 0.05); // 不是缩了一圈的
    expect(d).toBeGreaterThan(a.rect.z1 - a.rect.z0 - 0.05);
    expect(sofa.max[1]!).toBeLessThanOrEqual(a.height);
    const h = seatH("sofa");
    const cushions = sofa.parts.filter((q) => /_cushion(R)?$/.test(q.name));
    expect(cushions).toHaveLength(2);
    for (const q of cushions) {
      expect(Math.abs(q.max[1]! - h), q.name).toBeLessThanOrEqual(0.005);
      expect(slotOf(q.name), q.name).toEqual(["fabricCream"]);
    }
    // 每个沙发座位都落在一块坐垫上：座位离沙发中线 ±0.5（沿宽度），前后偏 0–0.1
    for (const sx of [-0.5, 0.5]) for (const sz of [0, 0.1]) expect(cushions.some((q) => sx > q.min[0]! && sx < q.max[0]! && sz > q.min[2]! && sz < q.max[2]!), `seat at ${sx}, ${sz}`).toBe(true);
    const back = sofa.parts.find((q) => q.name === "sofa_two_back")!;
    expect(back.max[1]!).toBe(sofa.max[1]!);
    for (const n of ["back", "base", "arm0", "arm1", "armRoll0", "armRoll1"]) expect(slotOf(`sofa_two_${n}`), n).toEqual(["linen"]);
    expect(slotOf("sofa_two_pillow0")).toEqual(["seaCloth"]);
    expect(slotOf("sofa_two_pillow1")).toEqual(["fabricCoral"]);
    for (const n of ["pillow0", "pillow1"]) expect(sofa.parts.find((q) => q.name === `sofa_two_${n}`)!.max[1]!, n).toBeLessThan(back.max[1]!);
    expect(sofa.parts.filter((q) => /_foot\d$/.test(q.name))).toHaveLength(6);
  });

  it("the bar stool: its cushion top is the stool seats' height and the highest point; a brass foot ring; four legs", () => {
    const stool = A("stool_bar");
    const h = seatH("stool");
    const cushion = stool.parts.find((q) => q.name === "stool_bar_cushion")!;
    expect(Math.abs(cushion.max[1]! - h)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(stool.max[1]! - h)).toBeLessThanOrEqual(0.005);
    expect(slotOf("stool_bar_cushion")).toEqual(["seaCloth"]);
    expect(slotOf("stool_bar_ring")).toEqual(["brass"]);
    expect(stool.parts.filter((q) => /_leg\d$/.test(q.name))).toHaveLength(4);
    // 凳面比吧台台面的底低 ≥ 0.2 m：腿伸得进去
    const barTop = A("bar_counter").parts.find((q) => q.name === "bar_counter_top")!;
    expect(barTop.min[1]! - h).toBeGreaterThanOrEqual(0.2);
  });

  it("the bar counter is open toward the stools (-Z): apart from the top and the three uprights, everything (the two rails) sits on the +Z half", () => {
    const bar = A("bar_counter");
    expect(bar.parts.filter((q) => /_panel\d$/.test(q.name))).toHaveLength(3);
    const rails = bar.parts.filter((q) => /_rail/.test(q.name));
    expect(rails.length).toBeGreaterThanOrEqual(1);
    for (const q of rails) expect(q.min[2]!, q.name).toBeGreaterThan(0.05);
    expect(bar.parts.filter((q) => !/_panel\d$|_rail|_top$/.test(q.name)).map((q) => q.name)).toEqual([]);
    // 摆放后凳子确实在敞开的那一侧
    const p = furniturePlacements(LAYOUT).find((q) => q.replaces === "bar-counter")!;
    expect(p.yaw).toBe(0);
    for (const s of LAYOUT.seats.filter((q) => q.fixture === "stool")) expect(s.pos.z, s.id).toBeLessThan(p.z + bar.min[2]!);
  });

  it("the tea counter: four door frames (_noline) on the +Z face (toward the room), dark door lines that neither cast nor are outlined, four brass knobs, a dark recessed kick; its back is flush with the layout rectangle (the north wall's face)", () => {
    const tea = A("tea_counter");
    const frames = tea.parts.filter((q) => /_doorFrame\d/.test(q.name));
    expect(frames).toHaveLength(4);
    for (const q of frames) {
      expect(q.name.includes("_noline"), q.name).toBe(true);
      expect((q.min[2]! + q.max[2]!) / 2, q.name).toBeGreaterThan(0.2);
    }
    const lines = tea.parts.find((q) => q.name.startsWith("tea_counter_doorLines"))!;
    expect(isNoCast(lines) && lines.name.includes("_noline")).toBe(true);
    expect(slotOf(lines.name)).toEqual(["woodDark"]);
    expect(tea.parts.filter((q) => /_knob\d/.test(q.name) && slotOf(q.name)[0] === "brass")).toHaveLength(4);
    const kick = tea.parts.find((q) => q.name === "tea_counter_kick")!;
    expect(slotOf(kick.name)).toEqual(["woodDark"]);
    expect(frames[0]!.max[2]! - kick.max[2]!).toBeGreaterThanOrEqual(0.04); // 踢脚退进
    const o = ob("tea-counter");
    const p = furniturePlacements(LAYOUT).find((q) => q.replaces === "tea-counter")!;
    const face = LAYOUT.walls.find((w) => w.id === "lounge-n")!.at + DIMS.wallThickness / 2;
    expect(o.rect.z0).toBe(face);
    expect(p.z + tea.min[2]!).toBeCloseTo(face, 3);
  });

  it("the wall shelf: the hidden plate is the origin; the board's top is WALL_SHELF.rise above it and reaches WALL_SHELF.depth out from the wall; board and brackets are embedded TRIM.embed into the wall", () => {
    const shelf = A("shelf_wall");
    const board = shelf.parts.find((q) => q.name === "shelf_wall_board")!;
    expect(board.max[1]!).toBeCloseTo(WALL_SHELF.rise, 3);
    expect(board.max[1]!).toBe(shelf.max[1]!);
    expect(board.max[2]!).toBeCloseTo(WALL_SHELF.depth, 3);
    expect(board.min[2]!).toBeCloseTo(-TRIM.embed, 3);
    const brackets = shelf.parts.filter((q) => /_bracket\d$/.test(q.name));
    expect(brackets).toHaveLength(2);
    for (const q of brackets) {
      expect(q.min[2]!, q.name).toBeCloseTo(-TRIM.embed, 3);
      expect(q.max[1]!, `${q.name} into the board`).toBeGreaterThanOrEqual(board.min[1]! + TRIM.embed - 1e-6);
      expect(q.max[2]!, `${q.name} stays under the board`).toBeLessThan(board.max[2]!);
    }
    // 挂板整个在墙里、不与墙面共面（退 2 mm）
    const plate = shelf.parts.find((q) => q.name === "shelf_wall_plate")!;
    expect(plate.max[2]!).toBeLessThanOrEqual(-0.002 + 1e-6);
  });

  it("the rug: one thin slab (2 cm) in two colours (sea cloth field, cream border and stripes), neither casting nor outlined", () => {
    const rug = A("rug_lounge");
    expect(rug.parts).toHaveLength(1);
    const body = rug.parts[0]!;
    expect(isNoCast(body) && body.name.includes("_noline")).toBe(true);
    expect(slotOf(body.name).sort()).toEqual(["fabricCream", "seaCloth"]);
    expect(rug.max[1]!).toBeCloseTo(0.02, 4);
    expect(ASSET_SPECS.rug_lounge.underfoot).toBe(true);
  });

  it("the small things: the single tea cup and the snack plate are not outlined at all and the cup is no taller than BAR_DECOR_MAX; the tea set is a dark tray with a ceramic pot and three cups, everything inside the tray's footprint", () => {
    for (const id of ["tea_cup", "snack_plate"]) for (const q of A(id).parts) expect(q.name.includes("_noline"), q.name).toBe(true);
    expect(A("tea_cup").max[1]!).toBeLessThanOrEqual(BAR_DECOR_MAX);
    const set = A("tea_set");
    const tray = set.parts.find((q) => q.name === "tea_set_tray")!;
    expect(slotOf(tray.name)).toEqual(["woodDark"]);
    expect(set.parts.filter((q) => /_cup\d$/.test(q.name))).toHaveLength(3);
    for (const q of set.parts.filter((x) => x !== tray)) {
      expect(slotOf(q.name), q.name).toEqual(["ceramic"]);
      for (const k of [0, 2]) {
        expect(q.min[k]!, q.name).toBeGreaterThanOrEqual(tray.min[k]! - 1e-6);
        expect(q.max[k]!, q.name).toBeLessThanOrEqual(tray.max[k]! + 1e-6);
      }
    }
  });

  it("the second monstera (lounge, turned half a turn) stays clear of the east and north walls and within 0.25 m of its rectangle", () => {
    const plant = A("plant_monstera");
    const o = ob("plant-lounge");
    const p = furniturePlacements(LAYOUT).find((q) => q.replaces === "plant-lounge")!;
    expect(p.yaw).toBe(Math.PI);
    // 转 180°：世界 x = p.x − 本地 x，世界 z = p.z − 本地 z
    const world = { x0: p.x - plant.max[0]!, x1: p.x - plant.min[0]!, z0: p.z - plant.max[2]!, z1: p.z - plant.min[2]! };
    const east = LAYOUT.walls.find((w) => w.id === "lounge-e")!.at - DIMS.wallThickness / 2;
    const north = LAYOUT.walls.find((w) => w.id === "lounge-n")!.at + DIMS.wallThickness / 2;
    expect(east - world.x1).toBeGreaterThanOrEqual(0.05);
    expect(world.z0 - north).toBeGreaterThanOrEqual(0.05);
    expect(Math.max(o.rect.x0 - world.x0, world.x1 - o.rect.x1, o.rect.z0 - world.z0, world.z1 - o.rect.z1)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(plant.max[1]! - o.height)).toBeLessThanOrEqual(0.1);
  });
});

// M2c 批次 B：露台与室外的资产。
describe("M2c terrace and outdoor assets", () => {
  const A = (id: string) => assetsOf(json).find((a) => a.id === id)!;
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const slotOf = (partName: string) => {
    const n = json.nodes.find((x) => x.name === partName)!;
    return json.meshes[n.mesh!]!.primitives.map((p) => json.materials![p.material!]!.name!.slice(4));
  };
  const has = (q: Part, mark: string) => q.name.includes(mark) || q.meshName.includes(mark);

  it("the lounger: inside the layout's lounger rectangle (all three are the same size) and no taller than TERRACE.loungerTop; three linen cushion segments, the seat segment's top is the lounger seats' height and lies under each seat point; the back is on -Z (head north, feet to the sea); a sea-cloth towel with two cream stripes on a honey-wood frame", () => {
    const l = A("lounger_deck");
    const [w, d] = [l.max[0]! - l.min[0]!, l.max[2]! - l.min[2]!];
    const seats = LAYOUT.seats.filter((s) => s.fixture === "lounger");
    expect(seats).toHaveLength(3);
    const cushion = l.parts.find((q) => q.name === "lounger_deck_cushion")!;
    for (const s of seats) {
      const o = ob(s.id); // 躺椅的障碍物和座位同名
      expect(w, s.id).toBeLessThanOrEqual(o.rect.x1 - o.rect.x0 + 1e-6);
      expect(d, s.id).toBeLessThanOrEqual(o.rect.z1 - o.rect.z0 + 1e-6);
      expect(w, s.id).toBeGreaterThan(o.rect.x1 - o.rect.x0 - 0.05);
      expect(d, s.id).toBeGreaterThan(o.rect.z1 - o.rect.z0 - 0.05);
      expect(Math.abs(cushion.max[1]! - s.seatHeight), s.id).toBeLessThanOrEqual(0.005);
      // 座位在资产局部坐标里的位置（摆放 = 矩形中心、yaw 0）落在坐段里，离它的边 ≥ 10 cm
      const [lx, lz] = [s.pos.x - (o.rect.x0 + o.rect.x1) / 2, s.pos.z - (o.rect.z0 + o.rect.z1) / 2];
      expect(lx - cushion.min[0]!, s.id).toBeGreaterThanOrEqual(0.1);
      expect(cushion.max[0]! - lx, s.id).toBeGreaterThanOrEqual(0.1);
      expect(lz - cushion.min[2]!, s.id).toBeGreaterThanOrEqual(0.1);
      expect(cushion.max[2]! - lz, s.id).toBeGreaterThanOrEqual(0.1);
      expect(furniturePlacements(LAYOUT).find((p) => p.replaces === s.id)!.yaw, s.id).toBe(s.yaw);
    }
    expect(l.max[1]!).toBeLessThanOrEqual(TERRACE.loungerTop);
    expect(l.max[1]!).toBeGreaterThan(0.55); // 靠背确实斜起来了
    const cushions = l.parts.filter((q) => /_cushion(Foot|Back)?$/.test(q.name));
    expect(cushions).toHaveLength(3);
    for (const q of cushions) expect(slotOf(q.name), q.name).toEqual(["linen"]);
    const back = l.parts.find((q) => q.name === "lounger_deck_cushionBack")!;
    expect(back.max[1]!).toBe(l.max[1]!);
    expect((back.min[2]! + back.max[2]!) / 2).toBeLessThan(-0.4);
    const foot = l.parts.find((q) => q.name === "lounger_deck_cushionFoot")!;
    expect((foot.min[2]! + foot.max[2]!) / 2).toBeGreaterThan(0.4);
    const towel = l.parts.filter((q) => /_towel/.test(q.name));
    expect(towel.map((q) => slotOf(q.name)[0]).sort()).toEqual(["fabricCream", "fabricCream", "seaCloth"]);
    for (const q of towel) expect(has(q, "_nocast"), q.name).toBe(true);
    for (const q of l.parts.filter((x) => !/_cushion|_towel/.test(x.name))) expect(slotOf(q.name), q.name).toEqual(["woodHoney"]);
    expect(l.parts.filter((q) => /_leg\d$/.test(q.name))).toHaveLength(4);
  });

  it("the patio table matches its obstacle (diameter and height within 5 mm), stands on three legs and has no central column, so the parasol pole passes through its centre", () => {
    const [t, o] = [A("table_patio"), ob("patio-table")];
    expect(Math.abs(t.max[0]! - t.min[0]! - (o.rect.x1 - o.rect.x0))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(t.max[2]! - t.min[2]! - (o.rect.z1 - o.rect.z0))).toBeLessThanOrEqual(0.005);
    expect(Math.abs(t.max[1]! - o.height)).toBeLessThanOrEqual(0.005);
    expect(t.parts.map((q) => q.name).sort()).toEqual(["table_patio_leg0", "table_patio_leg1", "table_patio_leg2", "table_patio_ring", "table_patio_top"]);
    // 三条腿的包围盒都不含轴线周围 6 cm（杆的半径 2.5 cm）；横档是一个圈，圈的内径远大于杆
    for (const q of t.parts.filter((x) => /_leg\d$/.test(x.name))) {
      const dx = Math.max(q.min[0]!, -q.max[0]!, 0);
      const dz = Math.max(q.min[2]!, -q.max[2]!, 0);
      expect(Math.hypot(dx, dz), q.name).toBeGreaterThanOrEqual(0.06);
    }
    // 阳伞摆在桌心，桌上的茶杯不碰杆、也不出桌沿
    const umbrella = LAYOUT.decor.find((q) => q.asset === "parasol")!;
    expect(umbrella.pos).toEqual({ x: (o.rect.x0 + o.rect.x1) / 2, z: (o.rect.z0 + o.rect.z1) / 2 });
    expect(umbrella.y).toBe(0);
    const cup = LAYOUT.decor.find((q) => q.id === "patio-cup")!;
    const cr = (manifest.tea_cup!.max[0]! - manifest.tea_cup!.min[0]!) / 2;
    const off = Math.hypot(cup.pos.x - umbrella.pos.x, cup.pos.z - umbrella.pos.z);
    expect(cup.y).toBe(o.height);
    expect(off - cr).toBeGreaterThanOrEqual(TERRACE.parasol.pole / 2 + 0.03);
    expect(off + cr).toBeLessThanOrEqual((o.rect.x1 - o.rect.x0) / 2);
  });

  it("the parasol: the pole is TERRACE.parasol.pole thick and stands on the origin; everything else (canopy, ribs, hub, finial) is above TERRACE.parasol.clear; the canopy is one un-outlined mesh in linen and sea cloth that casts; placed, the canopy clears the glass wall and stays over the terrace", () => {
    const p = A("parasol");
    const pole = p.parts.find((q) => q.name === "parasol_pole")!;
    for (const k of [0, 2]) {
      expect(pole.max[k]! - pole.min[k]!, `pole axis ${k}`).toBeLessThanOrEqual(TERRACE.parasol.pole + 1e-6);
      expect(pole.max[k]! - pole.min[k]!, `pole axis ${k}`).toBeGreaterThan(TERRACE.parasol.pole * 0.9);
      expect(Math.abs(pole.min[k]! + pole.max[k]!)).toBeLessThan(1e-6);
    }
    expect(pole.min[1]!).toBeCloseTo(0, 6);
    for (const q of p.parts.filter((x) => x !== pole)) expect(q.min[1]!, q.name).toBeGreaterThanOrEqual(TERRACE.parasol.clear);
    const canopy = p.parts.find((q) => q.name.startsWith("parasol_canopy"))!;
    expect(slotOf(canopy.name).sort()).toEqual(["linen", "seaCloth"]);
    expect(has(canopy, "_noline")).toBe(true);
    expect(has(canopy, "_nocast")).toBe(false);
    expect(canopy.max[1]! - canopy.min[1]!).toBeGreaterThan(0.2); // 是伞形，不是一块平板
    for (const k of [0, 2]) expect((canopy.max[k]! - canopy.min[k]!) / 2).toBeCloseTo(TERRACE.parasol.radius, 3);
    const ribs = p.parts.find((q) => q.name.startsWith("parasol_ribs"))!;
    expect(has(ribs, "_nocast") && has(ribs, "_noline")).toBe(true);
    // 头顶的东西不进拾取索引（world/pick.ts）：点伞面 = 点伞下的躺椅或地板
    expect(ASSET_SPECS.parasol.overhead).toBe(true);
    expect(ASSET_SPECS.palm_tree.overhead).toBe(true);
    // 摆放后：伞面北沿离落地玻璃那面墙的室外面 ≥ 5 cm，整个伞面在露台的范围里
    const d = LAYOUT.decor.find((q) => q.asset === "parasol")!;
    const wall = LAYOUT.walls.find((q) => q.id === "lounge-s")!;
    const terrace = LAYOUT.rooms.find((q) => q.id === "terrace")!.rect;
    expect(d.pos.z + canopy.min[2]! - (wall.at + DIMS.wallThickness / 2)).toBeGreaterThanOrEqual(0.05);
    expect(d.pos.x + canopy.min[0]!).toBeGreaterThan(terrace.x0 + DIMS.wallThickness / 2);
    expect(d.pos.x + canopy.max[0]!).toBeLessThan(terrace.x1);
    expect(d.pos.z + canopy.max[2]!).toBeLessThan(terrace.z1);
  });

  it("the planter: fits the layout's planter rectangle and stays under TERRACE.planterTop; a white wooden box (outlined, casting) on four feet with dark soil; four flower heads; florets, leaves and the leaf mound neither cast nor are outlined", () => {
    const [pl, o] = [A("planter_hydrangea"), ob("planter")];
    expect(pl.max[0]! - pl.min[0]!).toBeLessThanOrEqual(o.rect.x1 - o.rect.x0 + 1e-6);
    expect(pl.max[2]! - pl.min[2]!).toBeLessThanOrEqual(o.rect.z1 - o.rect.z0 + 1e-6);
    expect(pl.max[1]!).toBeLessThanOrEqual(TERRACE.planterTop);
    expect(o.height).toBe(TERRACE.planterTop);
    for (const n of ["box", "rim", "foot0", "foot1", "foot2", "foot3"]) {
      const q = pl.parts.find((x) => x.name === `planter_hydrangea_${n}`)!;
      expect(slotOf(q.name), n).toEqual(["woodWhite"]);
      expect(has(q, "_nocast") || has(q, "_noline"), n).toBe(false);
    }
    expect(slotOf("planter_hydrangea_soil")).toEqual(["woodDark"]);
    const heads = pl.parts.filter((q) => /_head\d_noline$/.test(q.name));
    expect(heads).toHaveLength(4);
    const soft = pl.parts.filter((q) => /_florets_|_leaves_|_mound/.test(q.name));
    expect(soft.length).toBeGreaterThanOrEqual(5);
    for (const q of soft) expect(has(q, "_nocast") && has(q, "_noline"), q.name).toBe(true);
    expect(pl.parts.filter((q) => /_florets_/.test(q.name)).map((q) => slotOf(q.name)[0]).sort()).toEqual(["petalBlue", "petalLilac", "petalWhite"]);
    // 花头都在箱口以上
    const rim = pl.parts.find((q) => q.name === "planter_hydrangea_rim")!;
    for (const q of heads) expect(q.min[1]!, q.name).toBeGreaterThan(rim.max[1]!);
  });

  it("the palm: its origin is the foot (the base part); every part is _nocast and _noline; trunk and base stay inside the PALM box (leaning to +X by PALM.lean); fronds, crown and coconuts all hang above PALM.frondMin; three leaf slots; placed, both feet are sunk 5 cm into the sand east of the terrace rail", () => {
    const palm = A("palm_tree");
    for (const q of palm.parts) expect(has(q, "_nocast") && has(q, "_noline"), q.name).toBe(true);
    const low = palm.parts.filter((q) => /_trunk|_base/.test(q.name));
    expect(low).toHaveLength(2);
    for (const q of low) {
      expect(slotOf(q.name), q.name).toEqual(["palmTrunk"]);
      expect(q.min[0]!, q.name).toBeGreaterThanOrEqual(-PALM.trunkRadius);
      expect(q.max[0]!, q.name).toBeLessThanOrEqual(PALM.lean + PALM.trunkRadius);
      expect(q.min[2]!, q.name).toBeGreaterThanOrEqual(-PALM.trunkRadius);
      expect(q.max[2]!, q.name).toBeLessThanOrEqual(PALM.trunkRadius);
    }
    const trunk = low.find((q) => /_trunk/.test(q.name))!;
    expect(trunk.max[0]!).toBeGreaterThan(PALM.lean); // 确实是斜的
    expect(trunk.max[1]!).toBeGreaterThan(4);
    const high = palm.parts.filter((q) => !low.includes(q));
    for (const q of high) expect(q.min[1]!, q.name).toBeGreaterThanOrEqual(PALM.frondMin);
    const fronds = high.filter((q) => /_fronds_/.test(q.name));
    expect(fronds.map((q) => slotOf(q.name)[0]).sort()).toEqual(["leaf", "leafLight", "leafOlive"]);
    expect(Math.max(...fronds.map((q) => q.max[0]! - q.min[0]!))).toBeGreaterThan(3); // 树冠有 3 m 多宽
    // 摆放：两棵都在露台东栏杆以东至少 1 m 的沙地上，树脚比沙面低 5 cm（沙面 = SHORE 的剖面）
    const rail = LAYOUT.walls.find((w) => w.id === "rail-e")!.at;
    const trees = LAYOUT.decor.filter((d) => d.asset === "palm_tree");
    expect(trees.map((d) => d.id)).toEqual(["palm-a", "palm-b"]);
    for (const d of trees) {
      expect(d.pos.x - rail, d.id).toBeGreaterThanOrEqual(1);
      expect(d.y, d.id).toBeCloseTo(beachHeight(d.pos.z) - 0.05, 3);
    }
    expect(trees[0]!.yaw).not.toBe(trees[1]!.yaw);
  });

  it("the sailboat: bow on +Z (the jib ahead of the mast, the mainsail and the cabin behind it), a white hull under a wooden deck, linen sails; it is in no placement (env/boat.ts draws it as its own mesh)", () => {
    const b = A("sailboat");
    const part = (n: string) => b.parts.find((q) => q.name === `sailboat_${n}`)!;
    const mid = (q: Part, k: number) => (q.min[k]! + q.max[k]!) / 2;
    expect(mid(part("sailJib"), 2)).toBeGreaterThan(mid(part("mast"), 2));
    expect(mid(part("sailMain"), 2)).toBeLessThan(mid(part("mast"), 2));
    expect(mid(part("cabin"), 2)).toBeLessThan(mid(part("mast"), 2));
    expect(part("hull").max[2]!).toBeCloseTo(2.5, 2);
    expect(slotOf("sailboat_hull")).toEqual(["woodWhite"]);
    expect(slotOf("sailboat_deck")).toEqual(["woodHoney"]);
    for (const n of ["sailMain", "sailJib"]) expect(slotOf(`sailboat_${n}`), n).toEqual(["linen"]);
    expect(part("mast").max[1]!).toBe(b.max[1]!);
    expect(part("deck").max[0]!).toBeGreaterThan(part("hull").max[0]!); // 甲板比船身宽：侧面看是一道木色的舷边
    expect(furniturePlacements(LAYOUT).filter((p) => p.asset === "sailboat")).toEqual([]);
  });
});

describe("M3 avatar base candidates", () => {
  const A = (id: string) => assetsOf(json).find((a) => a.id === id)!;
  const prims = (partName: string) => {
    const n = json.nodes.find((x) => x.name === partName)!;
    return json.meshes[n.mesh!]!.primitives.map((p) => ({ slot: json.materials![p.material!]!.name!.slice(4), min: json.accessors[p.attributes.POSITION!]!.min!, max: json.accessors[p.attributes.POSITION!]!.max! }));
  };
  const BASES = [["avatar_a", "a"], ["avatar_b", "b"]] as const;

  it("both candidates are DIMS.avatarHeight tall (± 2 cm), at most 5 000 triangles, and their head (chin to crown, from the manifest) is the layout's head height ± 3 cm: 2.5 heads for a, 3 heads for b", () => {
    for (const [id, key] of BASES) {
      const a = A(id);
      expect(Math.abs(a.max[1]! - a.min[1]! - DIMS.avatarHeight), id).toBeLessThanOrEqual(0.02);
      expect(a.triangles, id).toBeLessThanOrEqual(5000);
      const head = manifest[id]!.head!;
      expect(Math.abs(head.y1 - head.y0 - AVATAR_BASE[key].headHeight), `${id} head height`).toBeLessThanOrEqual(0.03);
      expect(Math.abs(head.y1 - a.max[1]!), `${id} crown is the top`).toBeLessThanOrEqual(0.005);
    }
    expect(DIMS.avatarHeight / AVATAR_BASE.a.headHeight).toBeCloseTo(2.5, 1);
    expect(DIMS.avatarHeight / AVATAR_BASE.b.headHeight).toBeCloseTo(3.0, 1);
  });

  it("the origin is on the floor between the feet: the shoes (the woodWhite primitive of the body) stand on y = 0, are centred on x within 5 mm and straddle z = 0 by at least 3 cm on both sides", () => {
    for (const [id] of BASES) {
      const shoes = prims(`${id}_body`).find((p) => p.slot === "woodWhite")!;
      expect(Math.abs(shoes.min[1]!), id).toBeLessThanOrEqual(0.002);
      expect(shoes.max[1]!, `${id} shoe top`).toBeLessThan(0.16);
      expect(Math.abs((shoes.min[0]! + shoes.max[0]!) / 2), id).toBeLessThanOrEqual(0.005);
      expect(shoes.min[2]!, id).toBeLessThan(-0.03);
      expect(shoes.max[2]!, id).toBeGreaterThan(0.03);
      expect(shoes.max[2]!, `${id}: toes point to +Z`).toBeGreaterThan(-shoes.min[2]!);
    }
  });

  it("one continuous body mesh in four slots (skin, cream top, mist-blue trousers, white shoes) in an A-pose (hands 0.6-0.8 m apart, below the shoulders), plus three face patches (ink, shine, blush) on the +Z side of the head that neither cast nor are outlined; the eyes sit in the lower half of the head", () => {
    for (const [id] of BASES) {
      const a = A(id);
      expect(a.parts.map((p) => p.name).sort(), id).toEqual([`${id}_body`, `${id}_faceBlush_noline_nocast`, `${id}_faceInk_noline_nocast`, `${id}_faceShine_noline_nocast`]);
      const body = prims(`${id}_body`);
      expect(body.map((p) => p.slot).sort(), id).toEqual(["clothCream", "clothMist", "skin", "woodWhite"]);
      const skin = body.find((p) => p.slot === "skin")!;
      expect(skin.max[0]! - skin.min[0]!, `${id} hand span`).toBeGreaterThan(0.6);
      expect(skin.max[0]! - skin.min[0]!, `${id} hand span`).toBeLessThan(0.8);
      const top = body.find((p) => p.slot === "clothCream")!;
      const bottom = body.find((p) => p.slot === "clothMist")!;
      expect(bottom.max[1]!, `${id}: the hem overlaps the trousers`).toBeLessThan(top.min[1]! + 0.01);
      expect(bottom.min[1]!, `${id}: trousers reach the shoes`).toBeLessThan(0.13);
      const head = manifest[id]!.head!;
      const mid = (head.y0 + head.y1) / 2;
      const slots = { faceInk: "faceInk", faceShine: "ceramic", faceBlush: "blush" } as const;
      for (const [name, slot] of Object.entries(slots)) {
        const p = prims(`${id}_${name}_noline_nocast`);
        expect(p.map((q) => q.slot), `${id} ${name}`).toEqual([slot]);
        expect(p[0]!.min[2]!, `${id} ${name} is on the front of the head`).toBeGreaterThan(0.1);
        expect(p[0]!.max[1]!, `${id} ${name} is in the lower half of the head`).toBeLessThan(mid + 0.02);
        expect(p[0]!.min[1]!, `${id} ${name} is above the chin`).toBeGreaterThan(head.y0 + 0.05);
      }
    }
  });

  it("the temporary hair: one hairBrown part of at most 800 triangles modelled on head a; scaled about the crown by hairFit it stays inside each candidate's head range (never below the chin) and its bangs end above the eyes", () => {
    const hair = A("hair_short");
    expect(hair.parts.map((p) => p.name)).toEqual(["hair_short_hair"]);
    expect(prims("hair_short_hair").map((p) => p.slot)).toEqual(["hairBrown"]);
    expect(hair.triangles).toBeLessThanOrEqual(800);
    for (const [id, key] of BASES) {
      const fit = hairFit(key);
      expect(fit.scale).toBeCloseTo(AVATAR_BASE[key].headHeight / AVATAR_BASE.hairHead, 9);
      expect(DIMS.avatarHeight * fit.scale + fit.lift).toBeCloseTo(DIMS.avatarHeight, 9); // 头顶不动
      const head = manifest[id]!.head!;
      const lowest = hair.min[1]! * fit.scale + fit.lift;
      expect(lowest, `${id}: hair stays above the chin`).toBeGreaterThan(head.y0 + 0.05);
      const eyes = prims(`${id}_faceInk_noline_nocast`)[0]!;
      // 眼睛的最高点（墨色零件的顶：嘴在它下面）以上还要留出头发的下沿：刘海只到前额。头发在正面（+Z）最低能到哪，运行时库的测试里按顶点量
      expect(eyes.max[1]!, `${id}: eyes are below the hairline height`).toBeLessThan(head.y0 + 0.5 * (head.y1 - head.y0));
    }
  });

  it("none of the three is in the default page's placements (they are only built for the lineup and for ?avatar=a / b), so the default frame and budgets do not change", () => {
    const ids = new Set(furniturePlacements(LAYOUT).map((p) => p.asset));
    for (const id of ["avatar_a", "avatar_b", "hair_short"] as const) expect(ids.has(id), id).toBe(false);
    expect(LAYOUT.decor.filter((d) => /^(avatar_|hair_)/.test(d.asset))).toEqual([]);
  });

  it("at runtime (GLB parsed by GLTFLoader): with the hair fitted to each head, no hair vertex in front of the face hangs lower than 1 cm above the top of the eyes", async () => {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().parseAsync(ab, "");
    const lib = libraryFromScene(gltf.scene);
    const hair = lib.get("hair_short")![0]!.geometry.getAttribute("position");
    for (const [id, key] of BASES) {
      const fit = hairFit(key);
      const parts = lib.get(id)!;
      expect(parts.filter((p) => p.line === false).length, `${id}: three face patches are not outlined`).toBe(3);
      expect(parts.filter((p) => p.line !== false).length, `${id}: the four body primitives are outlined`).toBe(4);
      const ink = parts.find((p) => p.slot === "faceInk")!.geometry;
      ink.computeBoundingBox();
      const eyeTop = ink.boundingBox!.max.y;
      const eyeHalf = Math.max(Math.abs(ink.boundingBox!.min.x), ink.boundingBox!.max.x);
      let low = Infinity;
      for (let i = 0; i < hair.count; i++) {
        const [x, y, z] = [hair.getX(i) * fit.scale, hair.getY(i) * fit.scale + fit.lift, hair.getZ(i) * fit.scale];
        if (z > 0.15 * fit.scale && Math.abs(x) < eyeHalf) low = Math.min(low, y);
      }
      expect(low, `${id}: bangs`).toBeGreaterThan(eyeTop + 0.01);
    }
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

  it("6: a counter whose back is no longer embedded by TRIM.embed (flush with the wall again), or whose front moved, is flagged", () => {
    const flush = base();
    flush.m.counter_window!.max[2] = flush.m.counter_window!.max[2]! - TRIM.embed;
    for (const nm of ["counter_window_top", "counter_window_apron"]) {
      const acc = flush.j.accessors[flush.j.meshes.find((x) => x.name === nm)!.primitives[0]!.attributes.POSITION!]!;
      acc.max![2] = acc.max![2]! - TRIM.embed;
    }
    expect(fails(flush.j, flush.m, /^6: counter back/)).toBe(true);
    const deeper = base();
    const acc = deeper.j.accessors[deeper.j.meshes.find((x) => x.name === "counter_window_top")!.primitives[0]!.attributes.POSITION!]!;
    acc.min![2] = acc.min![2]! - 0.05;
    deeper.m.counter_window!.min[2] = deeper.m.counter_window!.min[2]! - 0.05;
    expect(fails(deeper.j, deeper.m, /^6: counter front/)).toBe(true);
  });

  it("7: a file over 1.5 MB is flagged", () => {
    const { j, m } = base();
    expect(fails(j, m, /^7:/, 1.6 * 1024 * 1024)).toBe(true);
  });

  it("nocast: a thin book cover without the _nocast suffix is flagged", () => {
    const { j, m } = base();
    const n = j.nodes.find((x) => x.name === "book_stack_coverTop0_nocast")!;
    n.name = "book_stack_coverTop0";
    j.meshes[n.mesh!]!.name = "book_stack_coverTop0";
    expect(fails(j, m, /^nocast:.*coverTop0/)).toBe(true);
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

  it("returns every asset with position + normal only, non-indexed, and the glTF triangle counts", async () => {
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

  it("the vase is a smooth lathe: 28 segments round the axis, at least 10 rings along the profile, smooth normals (one normal per vertex position on the belly); the petals have smooth normals too (round, not folded paper)", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const vase = lib.get("vase_hydrangea")!.find((p) => p.slot === "ceramic")!;
    const pos = vase.geometry.getAttribute("position");
    const nor = vase.geometry.getAttribute("normal");
    const key = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => v.toFixed(4)).join(",");
    const byPos = new Map<string, Set<string>>();
    for (let i = 0; i < pos.count; i++) {
      const k = key(i);
      if (!byPos.has(k)) byPos.set(k, new Set());
      byPos.get(k)!.add([nor.getX(i), nor.getY(i), nor.getZ(i)].map((v) => v.toFixed(3)).join(","));
    }
    const ys = new Set<string>();
    let rMax = 0;
    for (const k of byPos.keys()) {
      const [x, y, z] = k.split(",").map(Number) as [number, number, number];
      ys.add(y.toFixed(4));
      rMax = Math.max(rMax, Math.hypot(x, z));
    }
    expect(ys.size, "rings along the profile").toBeGreaterThanOrEqual(10);
    let yBelly = "";
    let rBest = -1;
    for (const k of byPos.keys()) {
      const [x, y, z] = k.split(",").map(Number) as [number, number, number];
      if (Math.hypot(x, z) > rBest) {
        rBest = Math.hypot(x, z);
        yBelly = y.toFixed(4);
      }
    }
    const belly = [...byPos.keys()].filter((k) => Number(k.split(",")[1]).toFixed(4) === yBelly);
    expect(belly.length, "28 segments at the widest ring").toBe(28);
    for (const k of belly) expect(byPos.get(k)!.size, `smooth normal at ${k}`).toBe(1);
    // 瓣：小花的每个顶点只有一个法线（平滑）
    for (const p of lib.get("vase_hydrangea")!.filter((q) => q.slot.startsWith("petal") && q.geometry.getAttribute("position").count > 100)) {
      const pp = p.geometry.getAttribute("position");
      const nn = p.geometry.getAttribute("normal");
      const m = new Map<string, Set<string>>();
      for (let i = 0; i < pp.count; i++) {
        const k = [pp.getX(i), pp.getY(i), pp.getZ(i)].map((v) => v.toFixed(5)).join(",");
        if (!m.has(k)) m.set(k, new Set());
        m.get(k)!.add([nn.getX(i), nn.getY(i), nn.getZ(i)].map((v) => v.toFixed(3)).join(","));
      }
      // 平滑：每个顶点位置最多两个法线（上表面一个、下表面一个）；折叠着色时花心顶点有 8 个
      expect(Math.max(...[...m.values()].map((v) => v.size)), `${p.slot} florets are smooth-shaded`).toBeLessThanOrEqual(2);
    }
  });

  it("curtain pleats run on into the upper half: 15-25 cm below the rod the cloth is still folded by >= 1 cm front-to-back (it used to fade to flat there), and the top 3 cm stays flat where the rod passes", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const cloth = lib.get("curtain_l")!.find((p) => p.slot === "fabricSheer")!;
    const pos = cloth.geometry.getAttribute("position");
    const zRange = (y0: number, y1: number) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < y0 || y > y1) continue;
        lo = Math.min(lo, pos.getZ(i));
        hi = Math.max(hi, pos.getZ(i));
      }
      return hi - lo;
    };
    const thickness = 0.025; // 布厚（Blender 里 th = 2.5 cm；前后两层顶点）
    const H = 2.32;
    expect(zRange(H - 0.25, H - 0.15) - thickness, "folds 15-25 cm below the rod").toBeGreaterThanOrEqual(0.01);
    expect(zRange(H - 0.03, H) - thickness, "flat at the rod").toBeLessThanOrEqual(0.006);
  });

  it("the _nocast suffix survives GLTFLoader's node-name sanitising: the hydrangea florets and leaves and the book covers do not cast (the spindles now cast)", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const noCast = (id: AssetId) => lib.get(id)!.filter((p) => !p.cast).length;
    expect(noCast("chair_spindle_low")).toBe(0);
    expect(noCast("vase_hydrangea")).toBe(assetsOf(json).find((a) => a.id === "vase_hydrangea")!.parts.filter(isNoCast).length);
    expect(noCast("vase_hydrangea")).toBeGreaterThanOrEqual(8); // 每个花头至少一个小花对象 + 五片叶
    expect(noCast("book_stack")).toBe(6);
    expect(noCast("counter_window")).toBe(1); // 板缝压条（一个对象，宽 1.2 cm）
    // 运行时一个图元一个零件：地毯（M2c）是一个网格、两种材质 = 两个图元
    const prims = (q: Part) => json.meshes.find((m) => m.name === q.meshName)!.primitives.length;
    const expectNoCastParts = assetsOf(json).flatMap((a) => a.parts.filter(isNoCast)).reduce((n, q) => n + prims(q), 0);
    expect([...lib.values()].flat().filter((p) => !p.cast).length).toBe(expectNoCastParts);
  });

  it("the curtain cloth: ONE sheer slot (no per-face fold slot) with smooth normals - vertices at the same position agree on their normal (critic round 3: folds come from the slope, not from face colours); the tie is not outlined at runtime but the cloth slot never is", async () => {
    const scene = await parse(readFileSync(GLB));
    const shares: number[] = [];
    for (const id of ["curtain_l", "curtain_r"]) {
      const root = scene.children.find((c) => c.name === id)!;
      root.updateMatrixWorld(true);
      const slots = new Set<string>();
      let zTop = 0; // 杆下 15 cm 内布面最大的前后偏移（应几乎是平的）
      let zMid = 0; // 系带以上中段的最大前后偏移（褶的深度）
      let positions = 0;
      let split = 0;
      let foldArea = 0;
      let clothArea = 0;
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        let inCloth = false;
        for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (p.name.includes("_cloth")) inCloth = true;
        if (!inCloth) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) slots.add(m.name);
        const g = o.geometry as THREE.BufferGeometry;
        const pos = g.getAttribute("position");
        const nor = g.getAttribute("normal");
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y > 2.17) zTop = Math.max(zTop, Math.abs(pos.getZ(i)));
          if (y > 1.0 && y < 1.6) zMid = Math.max(zMid, Math.abs(pos.getZ(i)));
        }
        // 着色器的褶影（SHEER_FOLD）落在多大比例的"朝房间一侧"的布面积上：按顶点法线的 flank（背离太阳一侧为正）取 smoothstep，面积加权
        const va = new THREE.Vector3();
        const vb = new THREE.Vector3();
        const vc = new THREE.Vector3();
        const ss = (lo: number, hi: number, x: number) => {
          const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
          return t * t * (3 - 2 * t);
        };
        for (let k = 0; k + 2 < pos.count; k += 3) {
          va.fromBufferAttribute(pos, k);
          vb.fromBufferAttribute(pos, k + 1);
          vc.fromBufferAttribute(pos, k + 2);
          const area = vb.clone().sub(va).cross(vc.clone().sub(va)).length() / 2;
          if (nor.getZ(k) >= 0) continue; // 后层（朝墙）看不见
          let fold = 0;
          for (let q = 0; q < 3; q++) {
            const nx = nor.getX(k + q);
            const nz = nor.getZ(k + q);
            fold += ss(SHEER_FOLD.lo, SHEER_FOLD.hi, (-Math.sign(sunDir().x) * nx) / Math.max(Math.hypot(nx, nz), 0.05)) / 3;
          }
          foldArea += area * fold;
          clothArea += area;
        }
        const seen = new Map<string, THREE.Vector3[]>();
        for (let i = 0; i < pos.count; i++) {
          const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1e4)).join(",");
          const list = seen.get(key) ?? [];
          list.push(new THREE.Vector3().fromBufferAttribute(nor, i));
          seen.set(key, list);
        }
        for (const list of seen.values()) {
          positions++;
          // 同一位置的法线夹角 > 5° 算"拆开"（硬边）；只有周边的圆角带允许（实测约 10 % 的位置）
          if (list.some((n) => n.angleTo(list[0]!) > (5 * Math.PI) / 180)) split++;
        }
      });
      expect([...slots], id).toEqual(["pal.fabricSheer"]);
      expect(positions, id).toBeGreaterThan(1000);
      shares.push(foldArea / clothArea);
      // 落影比例：第 3 轮第 2 版实测左 0.312 / 右 0.316（上一版 0.29 / 0.48）；区间收紧到 0.2–0.4（评审目标 20–30 %，纱着色器的 smoothstep 过渡带算半个）
      expect(foldArea / clothArea, `${id}: share of the cloth in fold shadow`).toBeGreaterThanOrEqual(0.2);
      expect(foldArea / clothArea, `${id}: share of the cloth in fold shadow`).toBeLessThanOrEqual(0.4);
      // 杆下 15 cm 几乎是平的（像挂在环上：|z| ≤ 圆角半厚 1.25 cm + 0.15 cm），中段褶的深度 ≥ 3 cm（实测约 4.4 cm）
      expect(zTop, `${id}: top 15 cm flat`).toBeLessThanOrEqual(0.0125 + 0.0015 + 0.006);
      expect(zMid, `${id}: pleat depth mid`).toBeGreaterThanOrEqual(0.03);
      expect(split / positions, `${id}: share of cloth positions with split normals`).toBeLessThanOrEqual(0.15); // 周边一圈圆角带（约 10 %）是硬边；平面着色的布这里是接近 100 %
    }
    // 左右两幅镜像：每道褶的轮廓对称，背光面积相同（上一版右幅比左幅暗得多，差 0.19）
    expect(Math.abs(shares[0]! - shares[1]!), "left / right fold shadow share").toBeLessThanOrEqual(0.03);
    const lib = libraryFromScene(scene);
    const tie = lib.get("curtain_l")!.filter((p) => p.slot === "fabricSheerFold");
    expect(tie.some((p) => p.line === false)).toBe(true); // 系带：不描边
    const vase = lib.get("vase_hydrangea")!;
    expect(vase.filter((p) => p.line === false).length).toBe(assetsOf(json).find((a) => a.id === "vase_hydrangea")!.parts.filter((q) => q.name.includes("_noline")).length);
    expect(vase.filter((p) => p.line === false && p.slot !== "leaf" && p.slot !== "leafOlive").length).toBeGreaterThanOrEqual(3);
    // 每个花头恰好一个描边的花头零件（轮廓球）；小花和光滑核心球都不进描边外壳
    expect(vase.filter((p) => p.line !== false && /^petal/.test(p.slot))).toHaveLength(3);
  });

  it("the beanbag (M2c): one sea-cloth part; the nest sits right over the origin at the beanbag seats' height (0.25), the back (-Z) rises to the full height and the front lip stays well below it", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const parts = lib.get("beanbag")!;
    expect(parts.map((p) => p.slot)).toEqual(["seaCloth"]);
    const hs = new Set(LAYOUT.seats.filter((s) => s.fixture === "bean").map((s) => s.seatHeight));
    expect(hs.size).toBe(1);
    const seat = [...hs][0]!;
    const pos = parts[0]!.geometry.getAttribute("position");
    let nest = -Infinity; // 轴线上（半径 3 cm 内：占地按包围盒居中，轴线离原点可以差一两厘米）最高的顶点 = 窝底
    let back = 0;
    let front = 0;
    for (let i = 0; i < pos.count; i++) {
      const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      if (Math.hypot(x, z) < 0.03) nest = Math.max(nest, y);
      if (Math.abs(x) < 0.12 && z < -0.1) back = Math.max(back, y);
      if (Math.abs(x) < 0.12 && z > 0.1) front = Math.max(front, y);
    }
    expect(Math.abs(nest - seat)).toBeLessThanOrEqual(0.01);
    expect(back).toBeGreaterThan(0.55);
    expect(front).toBeLessThan(back - 0.12);
    expect(front).toBeGreaterThan(seat + 0.08); // 是一个窝，不是一面斜坡
  });

  it("slots come from pal.<slot>; the lamp bulb is glow; the footprint of the counter matches the layout rectangle", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    expect(lib.get("lamp_brass")!.map((p) => p.slot).sort()).toEqual(["brass", "brass", "brass", "glow"]);
    expect(new Set(lib.get("chair_spindle_low")!.map((p) => p.slot))).toEqual(new Set(["woodHoney", "fabricCream"]));
    const f = footprints(lib).get("counter_window")!;
    const o = LAYOUT.obstacles.find((q) => q.id === "counter-window")!.rect;
    expect(f.maxX - f.minX).toBeCloseTo(o.x1 - o.x0, 2);
    expect(f.maxZ - f.minZ).toBeCloseTo(o.z1 - o.z0 + TRIM.embed, 2); // 后沿多伸出 2 cm 插进墙里
  });

  it("contact footprints: the long table only under its four legs (nothing under the middle of the top), the monstera only under its pot, the ladder only under its two feet; everything else one rectangle = its whole footprint", async () => {
    const lib = libraryFromScene(await parse(readFileSync(GLB)));
    const whole = footprints(lib);
    const cf = contactFootprints(lib);
    expect([...cf.keys()].sort()).toEqual([...lib.keys()].sort());
    for (const id of ["chair_spindle_low", "counter_window", "chair_windsor", "armchair_reading", "bookshelf_bay", "lounger_deck", "planter_hydrangea"] as const) expect(cf.get(id), id).toEqual([whole.get(id)]);
    // M2c 批次 B：阳伞只有杆脚（5 cm），不是 2.6 m 的伞面；露台小桌是三只脚；椰子树是树脚（树干的底圈和那一圈根），不是树冠
    const pole = cf.get("parasol")!;
    expect(pole).toHaveLength(1);
    expect(pole[0]!.maxX - pole[0]!.minX).toBeLessThanOrEqual(TERRACE.parasol.pole + 1e-6);
    expect(cf.get("table_patio")).toHaveLength(3);
    const palm = cf.get("palm_tree")!;
    expect(palm.length).toBeGreaterThanOrEqual(1);
    for (const f of palm) expect(Math.max(-f.minX, f.maxX, -f.minZ, f.maxZ)).toBeLessThanOrEqual(PALM.trunkRadius);
    const area = (f: { minX: number; maxX: number; minZ: number; maxZ: number }) => (f.maxX - f.minX) * (f.maxZ - f.minZ);
    // 长桌：四块，各在一个角上，每块不到 0.2 m 见方
    const table = cf.get("table_long")!;
    expect(table).toHaveLength(4);
    const tw = whole.get("table_long")!;
    for (const f of table) {
      expect(Math.max(f.maxX - f.minX, f.maxZ - f.minZ)).toBeLessThan(0.2);
      expect(Math.min(f.minX - tw.minX, tw.maxX - f.maxX)).toBeLessThan(0.3); // 靠着桌子的一端
      expect(Math.min(f.minZ - tw.minZ, tw.maxZ - f.maxZ)).toBeLessThan(0.2);
    }
    const patches = contactPatches([{ asset: "table_long", x: 5, y: 0, z: 5, yaw: 0, replaces: null }], cf)!;
    const pos = patches.geometry.getAttribute("position");
    expect(pos.count / 3 / 8).toBe(4);
    for (let i = 0; i < pos.count; i++) expect(Math.abs(pos.getX(i) - 5), "no patch under the middle of the table top").toBeGreaterThan(1.2);
    // 龟背竹：一块，盆底那么大，原点（盆底中心）在里面；叶子的占地大得多
    const pot = cf.get("plant_monstera")!;
    expect(pot).toHaveLength(1);
    expect(pot[0]!.maxX - pot[0]!.minX).toBeLessThan(0.4);
    expect(pot[0]!.minX).toBeLessThan(0);
    expect(pot[0]!.maxX).toBeGreaterThan(0);
    expect(area(pot[0]!)).toBeLessThan(area(whole.get("plant_monstera")!) * 0.35);
    // 梯子：两只脚，都在朝房间的一侧（+Z）
    const feet = cf.get("ladder_library")!;
    expect(feet).toHaveLength(2);
    for (const f of feet) {
      expect(f.minZ).toBeGreaterThan(0.1);
      expect(area(f)).toBeLessThan(0.02);
    }
    expect(cf.get("side_table_round")!.length).toBeGreaterThanOrEqual(3);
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

  it("_noline and _nocast markers: either may appear anywhere in the name, in either order, on the node, an ancestor or the mesh; unmarked parts cast and are outlined", () => {
    const mk = (nodeName: string, meshName = "") => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial({ name: "pal.woodHoney" }));
      m.name = nodeName;
      m.geometry.name = meshName;
      return m;
    };
    const root = new THREE.Group();
    const a = new THREE.Group();
    a.name = "book_stack";
    const group = new THREE.Group();
    group.name = "wrap_noline";
    group.add(mk("child"));
    a.add(mk("plain"), mk("panel_noline"), mk("fold_nocast"), mk("both_nocast_noline"), mk("both2_noline_nocast"), mk("viaMesh", "geo_noline"), group);
    root.add(a);
    const parts = libraryFromScene(root).get("book_stack")!;
    const flags = parts.map((p) => [p.cast, p.line]);
    expect(flags).toEqual([
      [true, true], // plain
      [true, false], // panel_noline
      [false, true], // fold_nocast
      [false, false], // both_nocast_noline
      [false, false], // both2_noline_nocast
      [true, false], // 网格名带 _noline
      [true, false], // 祖先节点带 _noline
    ]);
  });

  it("forceFail rejects without touching the network (?assets=fail)", async () => {
    await expect(loadFurniture("/never-fetched.glb", { forceFail: true })).rejects.toThrow(/on purpose/);
  });
});
