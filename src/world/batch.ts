import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { celFor } from "../env/cel";
import { outlineHull } from "../env/outline";
import { FLAT, NO_CAST_SLOTS, NO_OUTLINE_SLOTS } from "../env/palette";
import { type AssetLibrary, type AssetPart } from "./assets";
import { buildPickIndex, type PickIndex } from "./pick";
import { type Placement } from "./placements";

export type StaticBatch = {
  group: THREE.Group;
  meshes: THREE.Mesh[];
  outline: THREE.Mesh | null;
  /** 真正并进批次的摆放的 replaces id（库里缺的资产不在内）：调用方据此决定灰盒跳过哪些占位盒。 */
  covered: Set<string>;
  /**
   * 拾取索引：并进批次的每件摆放一条（包围盒 + 逆变换 + 资产局部三角面），给 world/pick.ts 的 pickFurniture 用。
   * 拾取家具走它，不要把 meshes 交给 Raycaster（合并后的网格只能逐个三角面去试）。
   */
  pick: PickIndex;
};

/** 只留 position / normal 的非索引副本：合并要求所有几何体属性一致。 */
function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const c = g.index ? g.toNonIndexed() : g.clone();
  for (const name of Object.keys(c.attributes)) if (name !== "position" && name !== "normal") c.deleteAttribute(name);
  return c;
}

/**
 * 把所有摆放的资产按（槽位, 是否投影）合并成网格：每组一次绘制调用，glow 另成一个不受光、不投影的网格。
 * 描边是全部几何体合并后的一个外壳（不投影、不受影、永不被拾取）。库里没有的资产 → 跳过并 console.warn（每种一次）。
 */
export function buildStaticBatch(lib: AssetLibrary, placements: Placement[]): StaticBatch {
  const groups = new Map<string, { slot: AssetPart["slot"]; cast: boolean; geos: THREE.BufferGeometry[] }>();
  const all: THREE.BufferGeometry[] = [];
  const covered = new Set<string>();
  const warned = new Set<string>();
  for (const p of placements) {
    const parts = lib.get(p.asset);
    if (!parts) {
      if (!warned.has(p.asset)) console.warn(`batch: asset "${p.asset}" is not in the library; skipped (graybox stays)`);
      warned.add(p.asset);
      continue;
    }
    if (p.replaces) covered.add(p.replaces);
    for (const part of parts) {
      const g = plain(part.geometry).rotateY(p.yaw).translate(p.x, p.y, p.z);
      const cast = part.slot === "glow" || (NO_CAST_SLOTS as ReadonlySet<string>).has(part.slot) ? false : part.cast; // 灯泡永不投影；半透明的纱（窗帘）也不投影，否则背光照亮的布会遮住自己
      const key = `${part.slot}|${cast}`;
      let grp = groups.get(key);
      if (!grp) groups.set(key, (grp = { slot: part.slot, cast, geos: [] }));
      grp.geos.push(g);
      // 纱没有墨线（参考图的窗帘不描边）；对象名带 _noline 的零件也不进外壳（它仍然渲染、按 cast 投影）
      if (!(NO_OUTLINE_SLOTS as ReadonlySet<string>).has(part.slot) && part.line !== false) all.push(g);
    }
  }
  const group = new THREE.Group();
  group.name = "furniture-batch";
  const meshes: THREE.Mesh[] = [];
  for (const { slot, cast, geos } of groups.values()) {
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error(`batch: mergeGeometries failed for ${slot}`);
    const material = slot === "glow" ? new THREE.MeshBasicMaterial({ color: FLAT.lampGlow, name: "flat.lampGlow" }) : celFor(slot);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `batch.${slot}`;
    mesh.castShadow = cast;
    mesh.receiveShadow = slot !== "glow";
    meshes.push(mesh);
    group.add(mesh);
  }
  let outline: THREE.Mesh | null = null;
  if (all.length) {
    outline = outlineHull(all);
    group.add(outline);
  }
  return { group, meshes, outline, covered, pick: buildPickIndex(lib, placements) };
}
