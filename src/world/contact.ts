import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PAINT_GLSL, PAINT_UNIFORMS, celDecalMaterial } from "../env/cel";
import { FLAT } from "../env/palette";
import { type Layout } from "../layout";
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
 * 一件资产的占地可以是一个矩形，也可以是多块（world/assets.ts 的 contactFootprints：长桌只在四条腿下，不是整张桌面的投影）。
 */
export function contactPatches(placements: Placement[], footprints: ReadonlyMap<AssetId, Footprint | readonly Footprint[]>): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const p of placements) {
    const f = footprints.get(p.asset);
    if (!f || p.y !== 0) continue;
    if (p.asset === "lamp_brass") continue; // 灯脚下是它自己的光圈（lampPools，渐变），不再垫一块深色的接触贴片：两层叠起来像煎蛋
    for (const one of Array.isArray(f) ? (f as readonly Footprint[]) : [f as Footprint]) geos.push(patchGeometry(one).rotateY(p.yaw).translate(p.x, CONTACT.y, p.z));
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

/**
 * 台灯的暖光圈：半径 0.35 m 的圆盘（20 边形扇面），抬高 3 mm 贴在灯所站的表面上。
 * 颜色 FLAT.lampPool，透明度从圆心的 alpha（0.6）平滑落到半径处的 0（逐像素算距离，所以边缘是圆的，不是多边形）。
 */
export const POOL = { radius: 0.35, sides: 20, lift: 0.003, edgeInset: 0.005, alpha: 0.6 } as const;

const POOL_VERT = /* glsl */ `
attribute vec2 aLocal;
varying vec2 vLocal;
varying vec3 vWorld;
void main() {
	vLocal = aLocal;
	vec4 w = modelMatrix * vec4(position, 1.0);
	vWorld = w.xyz;
	gl_Position = projectionMatrix * viewMatrix * w;
}
`;
// 纸纹：和所有水彩材质共用 PAINT_GLSL，晕染（世界坐标）加屏幕颗粒都乘在 alpha 上，渐变不再是干净的数字渐变；uPaint = 0 时是精确的渐变。
const POOL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vLocal;
varying vec3 vWorld;
${PAINT_GLSL}
void main() {
	float r = length(vLocal);
	float a = uAlpha * (1.0 - smoothstep(0.0, 1.0, r));
	a *= 1.0 + (paintWashM(vWorld.xz, paintMpp(vWorld, vec3(0.0, 1.0, 0.0))) * uPaintAmt.x * 1.2 + paintGrain(gl_FragCoord.xy) * uPaintAmt.y * 3.0) * uPaint;
	gl_FragColor = vec4(uColor, clamp(a, 0.0, 1.0));
	#include <colorspace_fragment>
}
`;

let poolMaterial: THREE.ShaderMaterial | null = null;
/** 不受光的暖黄径向渐变：alpha 混合、不写深度，polygonOffset 和接触贴片一样（贴在台面上不闪烁）。共享一份实例。 */
function lampPoolMaterial(): THREE.ShaderMaterial {
  if (!poolMaterial) {
    poolMaterial = new THREE.ShaderMaterial({
      name: "flat.lampPool",
      uniforms: { uColor: { value: new THREE.Color(FLAT.lampPool) }, uAlpha: { value: POOL.alpha }, ...PAINT_UNIFORMS },
      vertexShader: POOL_VERT,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }
  return poolMaterial;
}

/**
 * 每盏台灯（asset === "lamp_brass"）脚下的光圈：合并成一个网格，不投影、不受光、不会被射线拾取。
 * 圆盘在摆放点的水平面上（y = p.y + 3 mm）；灯站在某个障碍物的顶面上时（矩形包含摆放点、高度 = p.y），
 * 圆盘的顶点被夹在该矩形里（内缩 5 mm），不会悬在台面前沿外面、也不会伸进墙里。没有台灯 → null。
 */
export function lampPools(placements: Placement[], obstacles: Layout["obstacles"] = []): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const p of placements) {
    if (p.asset !== "lamp_brass") continue;
    const surface = obstacles.find((o) => Math.abs(o.height - p.y) < 1e-6 && p.x >= o.rect.x0 && p.x <= o.rect.x1 && p.z >= o.rect.z0 && p.z <= o.rect.z1)?.rect;
    const clampX = (x: number) => (surface ? Math.min(surface.x1 - POOL.edgeInset, Math.max(surface.x0 + POOL.edgeInset, x)) : x);
    const clampZ = (z: number) => (surface ? Math.min(surface.z1 - POOL.edgeInset, Math.max(surface.z0 + POOL.edgeInset, z)) : z);
    const y = p.y + POOL.lift;
    const ring: [number, number][] = [];
    for (let i = 0; i < POOL.sides; i++) {
      const a = (2 * Math.PI * i) / POOL.sides;
      ring.push([clampX(p.x + POOL.radius * Math.cos(a)), clampZ(p.z + POOL.radius * Math.sin(a))]);
    }
    const pos: number[] = [];
    const local: number[] = [];
    // aLocal = 顶点相对灯心的偏移 / 半径：片元里的 length(aLocal) 就是到灯心的真实距离（夹在台面里的顶点只是把圆盘截断，渐变仍然是圆的）
    const loc = (x: number, z: number) => local.push((x - p.x) / POOL.radius, (z - p.z) / POOL.radius);
    for (let i = 0; i < POOL.sides; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % POOL.sides]!;
      pos.push(p.x, y, p.z, b[0], y, b[1], a[0], y, a[1]); // (圆心, 下一点, 这一点)：法线朝上
      loc(p.x, p.z);
      loc(b[0], b[1]);
      loc(a[0], a[1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0).flatMap(() => [0, 1, 0]), 3));
    g.setAttribute("aLocal", new THREE.Float32BufferAttribute(local, 2));
    geos.push(g);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("contact: mergeGeometries failed (lamp pools)");
  const mesh = new THREE.Mesh(merged, lampPoolMaterial());
  mesh.name = "lamp-pools";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.raycast = () => {}; // 永不被拾取
  return mesh;
}
