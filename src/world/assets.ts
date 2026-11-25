import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { isSlotName, type SlotName } from "../env/palette";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";

/** 资产的一个零件：几何体已在资产局部坐标里（根节点在原点），只有 position / normal，非索引。 */
/** line = false：这个零件不进描边外壳（对象名含 _noline）；缺省（undefined）等于 true。 */
export type AssetPart = { slot: SlotName | "glow"; geometry: THREE.BufferGeometry; cast: boolean; line?: boolean };
export type AssetLibrary = Map<AssetId, AssetPart[]>;

/** 不投影零件的标记：对象名含它。不用 ".nocast"：GLTFLoader 会把节点名里的点号删掉（见 blender/README.md）。 */
export const NOCAST_SUFFIX = "_nocast";
/** 不描边零件的标记：对象名含它（零件仍然渲染、仍然投影，只是不进描边外壳）。可以和 _nocast 同时出现，顺序不限。 */
export const NOLINE_MARK = "_noline";

const isAssetId = (s: string): s is AssetId => Object.prototype.hasOwnProperty.call(ASSET_SPECS, s);

/** 材质名 pal.<槽位> → 槽位；pal.glow → "glow"；未知槽位 → warn 并用 placeholder。 */
function slotOf(materialName: string, where: string): SlotName | "glow" {
  const n = materialName.startsWith("pal.") ? materialName.slice(4) : materialName;
  if (n === "glow") return "glow";
  if (isSlotName(n)) return n;
  console.warn(`assets: ${where} has material "${materialName}", which is not a palette slot; using placeholder`);
  return "placeholder";
}

/** 把已解析的 GLTF 场景拆成资产库。纯函数（不碰网络），测试可以直接喂。 */
export function libraryFromScene(root: THREE.Object3D): AssetLibrary {
  const lib: AssetLibrary = new Map();
  for (const child of root.children) {
    if (!isAssetId(child.name)) {
      console.warn(`assets: root node "${child.name}" is not a known asset id; ignored`);
      continue;
    }
    child.updateMatrixWorld(true);
    const parts: AssetPart[] = [];
    child.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const src = o.geometry as THREE.BufferGeometry;
      const g = src.index ? src.toNonIndexed() : src.clone();
      for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
      g.applyMatrix4(o.matrixWorld);
      // 对象名（节点名）和网格名都看一遍；沿父链往上找到资产根为止
      let cast = true;
      let line = true;
      for (let p: THREE.Object3D | null = o; p && p !== child; p = p.parent) {
        if (p.name.includes(NOCAST_SUFFIX)) cast = false;
        if (p.name.includes(NOLINE_MARK)) line = false;
      }
      if (o.geometry.name.includes(NOCAST_SUFFIX)) cast = false;
      if (o.geometry.name.includes(NOLINE_MARK)) line = false;
      const mat = Array.isArray(o.material) ? o.material[0]! : o.material;
      parts.push({ slot: slotOf(mat.name, `${child.name}/${o.name}`), geometry: g, cast, line });
    });
    lib.set(child.name, parts);
  }
  return lib;
}

/** 加载家具 GLB，失败重试一次；仍失败则抛错（调用方降级成灰盒）。forceFail 仅供降级路径的端到端测试（?assets=fail）。 */
export async function loadFurniture(url: string, opts: { forceFail?: boolean } = {}): Promise<AssetLibrary> {
  if (opts.forceFail) throw new Error("furniture load failed on purpose (?assets=fail, test only)");
  const loader = new GLTFLoader();
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const gltf = await loader.loadAsync(url);
      return libraryFromScene(gltf.scene);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export type Footprint = { minX: number; maxX: number; minZ: number; maxZ: number };

/** 每件资产在 x–z 平面上的包围矩形（资产局部坐标）。接触贴片用。 */
export function footprints(lib: AssetLibrary): Map<AssetId, Footprint> {
  const out = new Map<AssetId, Footprint>();
  for (const [id, parts] of lib) {
    const f: Footprint = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const p of parts) {
      p.geometry.computeBoundingBox();
      const b = p.geometry.boundingBox!;
      f.minX = Math.min(f.minX, b.min.x);
      f.maxX = Math.max(f.maxX, b.max.x);
      f.minZ = Math.min(f.minZ, b.min.z);
      f.maxZ = Math.max(f.maxZ, b.max.z);
    }
    out.set(id, f);
  }
  return out;
}
