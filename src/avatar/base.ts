import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { celDecalMaterial, celFor } from "../env/cel";
import { outlineHull } from "../env/outline";
import { AVATAR_BASE, DIMS, type Vec2 } from "../layout";
import { type AssetLibrary } from "../world/assets";
import { type AssetId } from "../world/assetSpecs";
import { CONTACT, patchGeometry } from "../world/contact";
import { type PlaceholderAvatar } from "./placeholder";

/**
 * M3 第一步：小人底模的两个候选（规格第 5.1 节）。这里只把 GLB 里的静态网格拼成一个站着的小人，给排排站和 ?avatar=a / b 的机位用；
 * 骨骼、动画、换色都还没有。底模选定之后这个文件会被真正的角色模块取代。
 */
export type AvatarBaseId = "a" | "b";
export const isAvatarBaseId = (s: string | null): s is AvatarBaseId => s === "a" || s === "b";
export const avatarAsset = (base: AvatarBaseId): AssetId => (base === "a" ? "avatar_a" : "avatar_b");
export const HAIR_ASSET: AssetId = "hair_short";

/**
 * 头发戴到某个候选头上的变换：hair_short 按 AVATAR_BASE.hairHead 这个头高建模，原点在戴它的小人脚下；两个候选的头顶都在 (0, avatarHeight, 0)、头形相同，
 * 所以 = 绕头顶等比缩放 scale 倍，写成"先缩放、再沿 y 平移 lift"。
 */
export function hairFit(base: AvatarBaseId): { scale: number; lift: number } {
  const scale = AVATAR_BASE[base].headHeight / AVATAR_BASE.hairHead;
  return { scale, lift: DIMS.avatarHeight * (1 - scale) };
}

/** 脚下的接触贴片取哪些顶点：离地这么高以内（鞋）。 */
const FOOT_BAND = 0.06;
const FOOT_GROW = 0.025;

/**
 * 一个静态站着的小人：原点在两脚之间的地面上，面朝 +Z。每个调色板槽位一个网格（不投影：阴影图只烘一次，规格 4.3 节；接收阴影），
 * 身体和头发一个合并的描边外壳（脸上的小片带 _noline，不描边），脚下一块接触贴片。库里缺资产时返回 null。
 */
export function buildAvatarBase(lib: AssetLibrary, base: AvatarBaseId, opts: { hair: boolean }): THREE.Group | null {
  const body = lib.get(avatarAsset(base));
  const hair = opts.hair ? lib.get(HAIR_ASSET) : [];
  if (!body || !hair) return null;
  const fit = hairFit(base);
  const bySlot = new Map<string, THREE.BufferGeometry[]>();
  const lined: THREE.BufferGeometry[] = [];
  const add = (parts: typeof body, place: (g: THREE.BufferGeometry) => THREE.BufferGeometry) => {
    for (const part of parts) {
      if (part.slot === "glow") continue; // 小人身上没有发光零件
      const g = place(part.geometry.clone());
      const list = bySlot.get(part.slot);
      if (list) list.push(g);
      else bySlot.set(part.slot, [g]);
      if (part.line !== false) lined.push(g);
    }
  };
  add(body, (g) => g);
  add(hair, (g) => g.scale(fit.scale, fit.scale, fit.scale).translate(0, fit.lift, 0));

  const group = new THREE.Group();
  group.name = `avatar-base-${base}`;
  for (const [slot, geos] of bySlot) {
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error(`avatar base: mergeGeometries failed for ${slot}`);
    const mesh = new THREE.Mesh(merged, celFor(slot as Parameters<typeof celFor>[0]));
    mesh.name = `avatar.${slot}`;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (lined.length) group.add(outlineHull(lined));

  // 接触贴片：两只鞋的占地（离地 FOOT_BAND 以内的顶点）
  const f = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const part of body) {
    const pos = part.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > FOOT_BAND) continue;
      f.minX = Math.min(f.minX, pos.getX(i));
      f.maxX = Math.max(f.maxX, pos.getX(i));
      f.minZ = Math.min(f.minZ, pos.getZ(i));
      f.maxZ = Math.max(f.maxZ, pos.getZ(i));
    }
  }
  if (f.minX <= f.maxX) {
    // patchGeometry 会把矩形每边外扩 CONTACT.grow（家具用的 5 cm）：小人脚下的影子只比两只鞋大 FOOT_GROW 一圈
    const inset = CONTACT.grow - FOOT_GROW;
    const patch = new THREE.Mesh(patchGeometry({ minX: f.minX + inset, maxX: f.maxX - inset, minZ: f.minZ + inset, maxZ: f.maxZ - inset }).translate(0, CONTACT.y, 0), celDecalMaterial("floorContact"));
    patch.name = "avatar.contact";
    patch.castShadow = false;
    patch.receiveShadow = true;
    group.add(patch);
  }
  return group;
}

/**
 * ?avatar=a / b：带头发的候选静态地站在一个点上（出生点）、面朝 yaw，代替淡紫色的占位物。只供截图比较：不跟着玩家走，
 * update 只管显隐（第一人称的机位里照样藏起来）。接口和占位物相同，所以主循环和钩子不用知道换了谁。
 */
export function createStaticAvatar(lib: AssetLibrary, base: AvatarBaseId, at: Vec2, yaw: number): PlaceholderAvatar | null {
  const group = buildAvatarBase(lib, base, { hair: true });
  if (!group) return null;
  group.position.set(at.x, 0, at.z);
  group.rotation.y = yaw;
  return {
    group,
    update(_state, _eyeY, visible) {
      group.visible = visible;
    },
  };
}
