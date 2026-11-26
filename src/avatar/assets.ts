import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { celDecalMaterial, celFor } from "../env/cel";
import { outlineMaterial, withOutlineNormals } from "../env/outline";
import { type Footprint } from "../world/assets";
import { CONTACT, patchGeometry } from "../world/contact";
import { OUTLINED_REGIONS, REGIONS, REGION_SLOT, regionIndex } from "./regions";
import { applyPose, rigOf, type Pose, type Rig } from "./rig";

/** 小人的 GLB 里那一个蒙皮网格的名字（blender/build_avatar.py）。 */
export const AVATAR_BODY = "avatar_body";
/** 脚下的接触贴片：离地这么高以内的顶点（鞋）的占地，四周再大这么一圈。 */
const FOOT_BAND = 0.06;
const FOOT_GROW = 0.025;

/**
 * 加载好的小人：template 是一棵可以反复克隆的树（骨架 + 身体 + 描边外壳，都绑在同一副骨架上）。
 * 身体的几何体按区域（顶点色 R 通道）排成几个材质组，每组一个现成的水彩材质——批次 A 的临时取色（见 regions.ts）。
 */
export type AvatarAssets = {
  template: THREE.Object3D;
  /** 每个区域有多少三角面（REGIONS 的顺序）。 */
  regionTriangles: number[];
  /** 绑定姿势下两只鞋的占地（模型坐标）：接触贴片用。 */
  feet: Footprint;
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

/** 把已解析的 GLTF 场景整理成 AvatarAssets。不碰网络，测试可以直接喂。 */
export function avatarFromScene(root: THREE.Object3D): AvatarAssets {
  let body: THREE.SkinnedMesh | null = null;
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.name === AVATAR_BODY) body = o;
  });
  const mesh = body as THREE.SkinnedMesh | null;
  if (!mesh) throw new Error(`avatar: no skinned mesh named ${AVATAR_BODY}`);
  rigOf(root); // 17 根骨都在
  const src = mesh.geometry;
  const regions = triangleRegions(src);
  const index = src.index!;

  // 身体：索引按区域重排成几个连续的组，每组一个材质
  const sorted = new Uint32Array(index.count);
  const regionTriangles: number[] = [];
  const geometry = src.clone();
  geometry.clearGroups();
  let at = 0;
  REGIONS.forEach((_, r) => {
    const start = at;
    for (let t = 0; t < regions.length; t++) {
      if (regions[t] !== r) continue;
      for (let k = 0; k < 3; k++) sorted[at++] = index.getX(t * 3 + k);
    }
    regionTriangles.push((at - start) / 3);
    if (at > start) geometry.addGroup(start, at - start, r);
  });
  geometry.setIndex(new THREE.BufferAttribute(sorted, 1));
  mesh.geometry = geometry;
  mesh.material = REGIONS.map((r) => celFor(REGION_SLOT[r]));
  // 小人不投影（阴影图只烘一次），也不接收阴影贴图（藤叶的碎影落在脸上很脏；计划 B2）
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false; // 包围球是绑定姿势的；摆了姿势之后不准

  // 描边外壳：身体四个区域的三角形（脸上的小片不描边），同一副骨架上的第二个蒙皮网格；外推沿"同一位置所有面法线的平均"，在蒙皮之后做
  const lined = geometry.clone();
  const keep = OUTLINED_REGIONS.map((r) => REGIONS.indexOf(r));
  const hullIndex: number[] = [];
  for (const g of geometry.groups) if (keep.includes(g.materialIndex!)) for (let i = g.start; i < g.start + g.count; i++) hullIndex.push(sorted[i]!);
  lined.setIndex(hullIndex);
  lined.clearGroups();
  const hull = new THREE.SkinnedMesh(withOutlineNormals(lined, ["skinIndex", "skinWeight"]), outlineMaterial());
  hull.name = "avatar_outline";
  hull.bind(mesh.skeleton, mesh.bindMatrix);
  hull.castShadow = false;
  hull.receiveShadow = false;
  hull.frustumCulled = false;
  hull.raycast = () => {};
  mesh.parent!.add(hull);

  const pos = geometry.getAttribute("position");
  const feet = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > FOOT_BAND) continue;
    feet.minX = Math.min(feet.minX, pos.getX(i));
    feet.maxX = Math.max(feet.maxX, pos.getX(i));
    feet.minZ = Math.min(feet.minZ, pos.getZ(i));
    feet.maxZ = Math.max(feet.maxZ, pos.getZ(i));
  }
  return { template: root, regionTriangles, feet };
}

export async function loadAvatarAssets(url: string): Promise<AvatarAssets> {
  const gltf = await new GLTFLoader().loadAsync(url);
  return avatarFromScene(gltf.scene);
}

export type AvatarFigure = { group: THREE.Group; rig: Rig; setPose(pose: Pose | null): void };

/**
 * 一个摆着固定姿势的小人（批次 A：只给排排站的 avatar-turnaround / avatar-bends 用；动画、换色、头发是后面几批的事）。
 * 原点在两脚之间的地面上，面朝 +Z。几何体和材质与别的实例共享，骨架是自己的。contact：脚下要不要接触贴片（站着的要，坐着的不要）。
 */
export function createAvatarFigure(assets: AvatarAssets, pose: Pose | null = null, opts: { contact?: boolean } = {}): AvatarFigure {
  const group = new THREE.Group();
  group.name = "avatar";
  const tree = SkeletonUtils.clone(assets.template);
  tree.traverse((o) => {
    if (o.name === "avatar_outline") o.raycast = () => {};
  });
  group.add(tree);
  const rig = rigOf(tree);
  applyPose(rig, pose);
  if (opts.contact !== false) {
    // patchGeometry 会把矩形每边外扩 CONTACT.grow（家具用的 5 cm）：小人脚下的影子只比两只鞋大 FOOT_GROW 一圈
    const inset = CONTACT.grow - FOOT_GROW;
    const f = assets.feet;
    const patch = new THREE.Mesh(patchGeometry({ minX: f.minX + inset, maxX: f.maxX - inset, minZ: f.minZ + inset, maxZ: f.maxZ - inset }).translate(0, CONTACT.y, 0), celDecalMaterial("floorContact"));
    patch.name = "avatar.contact";
    patch.castShadow = false;
    patch.receiveShadow = true;
    group.add(patch);
  }
  return { group, rig, setPose: (p) => applyPose(rig, p) };
}
