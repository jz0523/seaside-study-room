import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { celDecalMaterial } from "../env/cel";
import { type Footprint } from "./assets";
import { type AssetId } from "./assetSpecs";
import { type Placement } from "./placements";

/** 贴片比资产的占地矩形每边外扩多少、四角各切掉多少（m），以及离地高度。 */
export const CONTACT = { grow: 0.05, chamfer: 0.06, y: 0.004 } as const;

/** 一块贴片的几何体（资产局部坐标，y = 0）：外扩后的矩形切掉四角，成八边形，朝上，8 个三角面（从中心扇形展开）。 */
export function patchGeometry(f: Footprint): THREE.BufferGeometry {
  const x0 = f.minX - CONTACT.grow;
  const x1 = f.maxX + CONTACT.grow;
  const z0 = f.minZ - CONTACT.grow;
  const z1 = f.maxZ + CONTACT.grow;
  const c = Math.min(CONTACT.chamfer, (x1 - x0) / 2, (z1 - z0) / 2);
  // 顺序：沿 +x、再沿 +z……从上往下看是 -y 方向的绕向，所以最后整体反过来，让法线朝上
  const ring: [number, number][] = [
    [x0 + c, z0], [x1 - c, z0], [x1, z0 + c], [x1, z1 - c], [x1 - c, z1], [x0 + c, z1], [x0, z1 - c], [x0, z0 + c],
  ];
  ring.reverse();
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const pos: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    pos.push(cx, 0, cz, a[0], 0, a[1], b[0], 0, b[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0).flatMap(() => [0, 1, 0]), 3));
  return g;
}

/**
 * 站在地面上（y === 0）的摆放脚下的接触贴片：合并成一个网格。没有这样的摆放 → null。
 * 窗边台面也会得到一块（沿墙 12.4 m）：台面下本来就在阴影里，贴片只是把它压暗一点，前沿只外扩 5 cm。
 */
export function contactPatches(placements: Placement[], footprints: Map<AssetId, Footprint>): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const p of placements) {
    const f = footprints.get(p.asset);
    if (!f || p.y !== 0) continue;
    geos.push(patchGeometry(f).rotateY(p.yaw).translate(p.x, CONTACT.y, p.z));
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("contact: mergeGeometries failed");
  const mesh = new THREE.Mesh(merged, celDecalMaterial("floorContact"));
  mesh.name = "contact-patches";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}
