import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withOutlineNormals } from "../env/outline";
import { type Footprint } from "../world/assets";
import { CLIP_NAMES, DRINK_BONES, type ClipName } from "./clips";
import { OUTLINED_REGIONS, REGIONS, regionIndex } from "./regions";
import { BONES, rigOf } from "./rig";
import { wearFromScene, type WearAssets } from "./wear";

/** 小人的 GLB 里那一个蒙皮网格的名字（blender/build_avatar.py）。 */
export const AVATAR_BODY = "avatar_body";
export const AVATAR_OUTLINE = "avatar_outline";
/** 脚下的接触贴片：离地这么高以内的顶点（鞋）的占地。 */
const FOOT_BAND = 0.06;

/** 运行时的片段：GLB 里的十个，加上坐着喝的 drinkSeated（drink 的上半身 + sitIdle 首帧的下半身）。 */
export const RUNTIME_CLIPS = [...CLIP_NAMES, "drinkSeated"] as const;
export type RuntimeClip = (typeof RUNTIME_CLIPS)[number];

/**
 * 加载好的小人：所有角色实例共用的东西。
 * template = 一棵可以反复克隆的树（骨架 + 身体网格；身体的材质是占位的，createAvatar 给每个角色换上自己的一份）。
 * 身体是一个网格、一个材质、一次绘制：区域在顶点属性 aRegion 里（= 顶点色的 R），颜色由材质按区域取。
 * hull = 描边外壳的几何体（身体四个区域的三角形，带 outlineNormal 和蒙皮权重）：每个角色用它建一个网格，绑在身体的同一副骨架上。
 */
export type AvatarAssets = {
  template: THREE.Object3D;
  hull: THREE.BufferGeometry;
  clips: Record<RuntimeClip, THREE.AnimationClip>;
  /** 每个区域有多少三角面（REGIONS 的顺序）。 */
  regionTriangles: number[];
  /** 绑定姿势下两只鞋的占地（模型坐标）：接触贴片用。 */
  feet: Footprint;
  /** head 骨的关节在绑定姿势里的位置（模型坐标）：挂在头上的东西（头发、配饰）按模型坐标建模，挂的时候减掉它。 */
  headOrigin: THREE.Vector3;
  /** handR 骨的关节在绑定姿势里的位置（模型坐标）：右手的挂点（茶杯）同理。 */
  handOrigin: THREE.Vector3;
  /** 头顶在绑定姿势里的高度（模型坐标的 y；光头的头顶，不含头发）：头顶气泡的锚点从它往上量。 */
  headTop: number;
  /** 发型、配饰、茶杯（批次 C；wear.ts）。 */
  wear: WearAssets;
};

/** 每个三角形的区域序号（按它第一个顶点的顶点色 R；三个顶点不一致或不是合法编码就抛错：导出时颜色被转换过）。 */
export function triangleRegions(geometry: THREE.BufferGeometry): Uint8Array {
  const color = geometry.getAttribute("color");
  const index = geometry.index;
  if (!color || !index) throw new Error("avatar: the body needs an indexed geometry with a colour attribute");
  const out = new Uint8Array(index.count / 3);
  for (let t = 0; t < out.length; t++) {
    const r = [0, 1, 2].map((k) => regionIndex(color.getX(index.getX(t * 3 + k))));
    if (r[0]! < 0 || r[0] !== r[1] || r[0] !== r[2]) throw new Error(`avatar: triangle ${t} has region codes ${r.join(", ")} (vertex colours were converted on export?)`);
    out[t] = r[0]!;
  }
  return out;
}

const boneOf = (track: THREE.KeyframeTrack) => track.name.slice(0, track.name.lastIndexOf("."));

/**
 * drink 只有上半身的轨道。把它补成一个完整的片段：其余的骨（腿、根骨、左臂）取 base 片段首帧的值，整段不动。
 * 这样它可以像别的片段一样整个淡入淡出（three 的 mixer 不能按骨头分层：两个权重都是 1 的片段作用在同一根骨上会各占一半）。
 */
export function overlayClip(name: string, upper: THREE.AnimationClip, base: THREE.AnimationClip): THREE.AnimationClip {
  const own = new Set(upper.tracks.map((t) => t.name));
  const tracks = upper.tracks.map((t) => t.clone());
  for (const t of base.tracks) {
    if (own.has(t.name)) continue;
    const size = t.getValueSize();
    const first = Array.from(t.values.slice(0, size));
    const Track = t instanceof THREE.QuaternionKeyframeTrack ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
    tracks.push(new Track(t.name, [0, upper.duration], [...first, ...first]));
  }
  return new THREE.AnimationClip(name, upper.duration, tracks);
}

/** 把已解析的 GLTF（场景 + 动画）整理成 AvatarAssets。不碰网络，测试可以直接喂。 */
export function avatarFromScene(root: THREE.Object3D, animations: readonly THREE.AnimationClip[]): AvatarAssets {
  let found: THREE.SkinnedMesh | null = null;
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.name === AVATAR_BODY) found = o;
  });
  const mesh = found as THREE.SkinnedMesh | null;
  if (!mesh) throw new Error(`avatar: no skinned mesh named ${AVATAR_BODY}`);
  // 发型、配饰、茶杯：取出几何体，把节点从树上摘掉（这棵树之后是每个角色克隆的模板：只留骨架和身体）
  const wear = wearFromScene(root);
  root.updateMatrixWorld(true);
  const rig = rigOf(root); // 17 根骨都在
  const headOrigin = rig.bones.head.getWorldPosition(new THREE.Vector3());
  const handOrigin = rig.bones.handR.getWorldPosition(new THREE.Vector3());

  const src = mesh.geometry;
  const regions = triangleRegions(src);
  const index = src.index!;
  const regionTriangles = REGIONS.map((_, r) => regions.reduce((n, x) => n + (x === r ? 1 : 0), 0));
  // 身体：一个图元。aRegion = 顶点色的 R（区域编码，一个三角形的三个顶点相同）
  const color = src.getAttribute("color");
  const code = new Float32Array(color.count);
  for (let i = 0; i < color.count; i++) code[i] = color.getX(i);
  src.setAttribute("aRegion", new THREE.BufferAttribute(code, 1));
  src.clearGroups();
  // 小人不投影（阴影图只烘一次），也不接收阴影贴图（材质不读它；见 material.ts）
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false; // 包围球是绑定姿势的；摆了姿势之后不准

  // 描边外壳的几何体：身体四个区域的三角形（脸上的小片不描边）；外推沿"同一位置所有面法线的平均"，在蒙皮之后做（env/outline.ts）
  const keep = OUTLINED_REGIONS.map((r) => REGIONS.indexOf(r));
  const hullIndex: number[] = [];
  for (let t = 0; t < regions.length; t++) if (keep.includes(regions[t]!)) for (let k = 0; k < 3; k++) hullIndex.push(index.getX(t * 3 + k));
  const lined = src.clone();
  lined.setIndex(hullIndex);
  const hull = withOutlineNormals(lined, ["skinIndex", "skinWeight"]);

  const pos = src.getAttribute("position");
  const feet = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  let headTop = 0;
  for (let i = 0; i < pos.count; i++) {
    headTop = Math.max(headTop, pos.getY(i));
    if (pos.getY(i) > FOOT_BAND) continue;
    feet.minX = Math.min(feet.minX, pos.getX(i));
    feet.maxX = Math.max(feet.maxX, pos.getX(i));
    feet.minZ = Math.min(feet.minZ, pos.getZ(i));
    feet.maxZ = Math.max(feet.maxZ, pos.getZ(i));
  }

  // 片段：GLB 里要有名单上的每一个，轨道只许指向 17 根骨
  const byName = new Map(animations.map((a) => [a.name, a]));
  const clips = {} as Record<RuntimeClip, THREE.AnimationClip>;
  for (const name of CLIP_NAMES) {
    const clip = byName.get(name);
    if (!clip) throw new Error(`avatar: clip "${name}" is missing from the GLB`);
    for (const t of clip.tracks) if (!(BONES as readonly string[]).includes(boneOf(t))) throw new Error(`avatar: clip "${name}" animates "${t.name}", which is not a bone of the rig`);
    clips[name] = clip;
  }
  const upper = clips.drink;
  const stray = upper.tracks.map(boneOf).filter((b) => !(DRINK_BONES as readonly string[]).includes(b));
  if (stray.length) throw new Error(`avatar: drink animates ${stray.join(", ")} (expected the upper body only)`);
  clips.drink = overlayClip("drink", upper, clips.idle);
  clips.drinkSeated = overlayClip("drinkSeated", upper, clips.sitIdle);
  return { template: root, hull, clips, regionTriangles, feet, headOrigin, handOrigin, headTop, wear };
}

/** 加载小人的 GLB，失败重试一次；仍失败则抛错（调用方降级成占位小人）。forceFail 仅供降级路径的端到端测试（?assets=fail / ?avatar=fail）。 */
export async function loadAvatarAssets(url: string, opts: { forceFail?: boolean; onProgress?: (e: ProgressEvent) => void } = {}): Promise<AvatarAssets> {
  if (opts.forceFail) throw new Error("avatar load failed on purpose (?assets=fail or ?avatar=fail, test only)");
  const loader = new GLTFLoader();
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const gltf = await loader.loadAsync(url, opts.onProgress);
      return avatarFromScene(gltf.scene, gltf.animations);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
