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
/** onProgress：下载进度（进入画面的进度条用；GLTFLoader 的 ProgressEvent）。 */
export async function loadFurniture(url: string, opts: { forceFail?: boolean; onProgress?: (e: ProgressEvent) => void } = {}): Promise<AssetLibrary> {
  if (opts.forceFail) throw new Error("furniture load failed on purpose (?assets=fail, test only)");
  const loader = new GLTFLoader();
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const gltf = await loader.loadAsync(url, opts.onProgress);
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

/**
 * 这几件资产的接触贴片不按整件占地画，而是每个着地的零件一块（长桌：四条腿；龟背竹：盆，不是叶子的占地；梯子：两只梯脚；边桌：三只脚；
 * 阳伞：只有杆脚，不是 2.6 m 的伞面；露台小桌：三只脚；椰子树：树脚，不是树冠）。
 */
export const CONTACT_BY_PART: ReadonlySet<AssetId> = new Set<AssetId>(["table_long", "plant_monstera", "ladder_library", "side_table_round", "parasol", "table_patio", "palm_tree"]);
/** "着地"：零件有顶点在地面以上这么高（m）以内；贴片取这些顶点的 x–z 包围矩形（梯子的侧梁是斜的，只要它的脚）。 */
export const CONTACT_FLOOR_BAND = 0.05;

/**
 * 接触贴片用的占地：每件资产一个或多个矩形（资产局部坐标）。缺省 = footprints() 的整件包围矩形；
 * CONTACT_BY_PART 里的资产 = 每个着地零件一块。没有任何零件着地（不该发生）时退回整件矩形。
 */
export function contactFootprints(lib: AssetLibrary): Map<AssetId, Footprint[]> {
  const whole = footprints(lib);
  const out = new Map<AssetId, Footprint[]>();
  for (const [id, parts] of lib) {
    const list: Footprint[] = [];
    if (CONTACT_BY_PART.has(id)) {
      for (const p of parts) {
        const pos = p.geometry.getAttribute("position");
        const f: Footprint = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (let i = 0; i < pos.count; i++) {
          if (pos.getY(i) > CONTACT_FLOOR_BAND) continue;
          f.minX = Math.min(f.minX, pos.getX(i));
          f.maxX = Math.max(f.maxX, pos.getX(i));
          f.minZ = Math.min(f.minZ, pos.getZ(i));
          f.maxZ = Math.max(f.maxZ, pos.getZ(i));
        }
        if (f.minX <= f.maxX) list.push(f);
      }
    }
    out.set(id, list.length ? list : [whole.get(id)!]);
  }
  return out;
}
