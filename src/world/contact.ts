import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PAINT_GLSL, PAINT_UNIFORMS, celDecalMaterial } from "../env/cel";
import { FLAT } from "../env/palette";
import { beachHeight } from "../env/shore";
import { sunDir } from "../env/sun";
import { type Layout } from "../layout";
import { type Footprint } from "./assets";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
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
    if (LAMP_POOL_RADIUS[p.asset] !== undefined) continue; // 灯脚下是它自己的光圈（lampPools，渐变），不再垫一块深色的接触贴片：两层叠起来像煎蛋
    if (ASSET_SPECS[p.asset]?.underfoot) continue; // 地毯平铺在地上，没有"脚"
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
 * 沙地上的接触影（椰子树脚下；M2c 批次 B）。室内的贴片（上面）是地板色的，贴在 y = 0 的平地上；树站在室外的沙坡上，所以另成一个网格：
 * 湿沙色（FLAT.sandWet，不受光：沙本身也不受光）的椭圆，贴着沙面（每个顶点的 y = beachHeight(z) + lift），朝背着太阳的方向略拉长、略偏。
 * grow：垂直影子方向的半径 = 树脚占地的半宽 + 这么多；stretch：顺着影子方向再长多少；shift：圆心朝影子方向偏多少。
 */
export const SAND_CONTACT = { assets: ["palm_tree"] as readonly AssetId[], grow: 0.1, stretch: 0.14, shift: 0.1, sides: 12, lift: 0.006 } as const;
let sandContactMat: THREE.MeshBasicMaterial | null = null;

/** 站在沙地上的摆放（SAND_CONTACT.assets）脚下各一块接触影，合并成一个网格；没有这样的摆放 → null。占地 = 该资产全部着地零件的并集（world/assets.ts 的 contactFootprints）。 */
export function sandPatches(placements: Placement[], footprints: ReadonlyMap<AssetId, Footprint | readonly Footprint[]>): THREE.Mesh | null {
  const sun = sunDir();
  const h = Math.hypot(sun.x, sun.z);
  const away = { x: -sun.x / h, z: -sun.z / h }; // 影子的方向
  const geos: THREE.BufferGeometry[] = [];
  for (const p of placements) {
    const f = footprints.get(p.asset);
    if (!f || !SAND_CONTACT.assets.includes(p.asset)) continue;
    const list = Array.isArray(f) ? (f as readonly Footprint[]) : [f as Footprint];
    const half = Math.max(...list.flatMap((r) => [-r.minX, r.maxX, -r.minZ, r.maxZ]));
    const rx = half + SAND_CONTACT.grow;
    const rz = rx + SAND_CONTACT.stretch;
    const cx = p.x + away.x * SAND_CONTACT.shift;
    const cz = p.z + away.z * SAND_CONTACT.shift;
    const at = (a: number): [number, number, number] => {
      // 椭圆的长轴沿影子方向 away，短轴沿它的垂线 (away.z, −away.x)
      const u = rz * Math.cos(a);
      const v = rx * Math.sin(a);
      const x = cx + away.x * u + away.z * v;
      const z = cz + away.z * u - away.x * v;
      return [x, beachHeight(z) + SAND_CONTACT.lift, z];
    };
    const centre: [number, number, number] = [cx, beachHeight(cz) + SAND_CONTACT.lift, cz];
    const pos: number[] = [];
    for (let i = 0; i < SAND_CONTACT.sides; i++) {
      const a0 = (2 * Math.PI * i) / SAND_CONTACT.sides;
      const a1 = (2 * Math.PI * (i + 1)) / SAND_CONTACT.sides;
      const [p0, p1] = [at(a0), at(a1)];
      // 绕向让法线朝上：用叉积的 y 分量判
      const up = (p0[2] - centre[2]) * (p1[0] - centre[0]) - (p0[0] - centre[0]) * (p1[2] - centre[2]);
      pos.push(...centre, ...(up > 0 ? [...p0, ...p1] : [...p1, ...p0]));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geos.push(g);
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("contact: mergeGeometries failed (sand patches)");
  sandContactMat ??= new THREE.MeshBasicMaterial({ name: "flat.sandContact", color: FLAT.sandWet, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const mesh = new THREE.Mesh(merged, sandContactMat);
  mesh.name = "sand-contact";
  mesh.raycast = () => {}; // 永不被拾取
  return mesh;
}

/**
 * 台灯的暖光圈：半径 0.35 m 的圆盘（20 边形扇面），抬高 3 mm 贴在灯所站的表面上。
 * 颜色 FLAT.lampPool，透明度从圆心的 alpha（0.6）平滑落到半径处的 0（逐像素算距离，所以边缘是圆的，不是多边形）。
 */
export const POOL = { radius: 0.35, sides: 20, lift: 0.003, edgeInset: 0.005, alpha: 0.6 } as const;
/** 哪些资产是"站着的灯"、光圈半径多大（m）：台灯 = POOL.radius；落地灯（M2c）灯罩在 1.4 m 高处，落到地板上的光圈更大。 */
export const LAMP_POOL_RADIUS: Partial<Record<AssetId, number>> = { lamp_brass: POOL.radius, lamp_floor: 0.5 };

/**
 * 壁灯在书架正面上的暖光（M2b 第 1 轮：壁灯亮着但没照亮任何东西）：和台灯光圈同一个材质、同一个网格，只是圆片竖着贴在灯背后的那个面上。
 * 半径 radius，圆心比灯（背板中心）低 drop，浮在安装平面前 lift（不写深度；书架的檐口、台口前沿就在安装平面上，立板、层板、书都在它后面）；圆心不透明度 alpha。
 * 纸纹按竖直面取（世界 xy、法线 +z）：壁灯都在北墙书架上、朝南。
 */
export const WALL_GLOW = { radius: 0.55, drop: 0.15, lift: 0.0025, alpha: 0.65 } as const;

const POOL_VERT = /* glsl */ `
attribute vec2 aLocal;
attribute float aWall;
varying vec2 vLocal;
varying float vWall;
varying vec3 vWorld;
void main() {
	vLocal = aLocal;
	vWall = aWall;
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
varying float vWall;
varying vec3 vWorld;
${PAINT_GLSL}
void main() {
	float r = length(vLocal);
	float a = uAlpha * (1.0 - smoothstep(0.0, 1.0, r));
	float wash = paintWashM(vWorld.xz, paintMpp(vWorld, vec3(0.0, 1.0, 0.0)));
	// 壁灯的竖直圆片（aWall = 1；三个顶点同值，插值后仍是 0 或 1）：自己的圆心不透明度，纸纹取竖直面。台灯光圈走上面两行，和原来逐项相同
	if (vWall > 0.5) {
		a = ${WALL_GLOW.alpha.toFixed(3)} * (1.0 - smoothstep(0.0, 1.0, r));
		wash = paintWashM(vWorld.xy, paintMpp(vWorld, vec3(0.0, 0.0, 1.0)));
	}
	a *= 1.0 + (wash * uPaintAmt.x * 1.2 + paintGrain(gl_FragCoord.xy) * uPaintAmt.y * 3.0) * uPaint;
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
 * 每盏台灯 / 落地灯（LAMP_POOL_RADIUS 里的资产）脚下的光圈：合并成一个网格，不投影、不受光、不会被射线拾取。
 * 圆盘在摆放点的水平面上（y = p.y + 3 mm）；灯站在某个障碍物的顶面上时（矩形包含摆放点、高度 = p.y），
 * 圆盘的顶点被夹在该矩形里（内缩 5 mm），不会悬在台面前沿外面、也不会伸进墙里。没有台灯 → null。
 * wallGlow = true 时每盏壁灯（asset === "sconce_wall"）再加一片竖直的圆片（WALL_GLOW），并进同一个网格（不增加绘制调用）；排排站视图里壁灯背后没有墙，不开。
 */
export function lampPools(placements: Placement[], obstacles: Layout["obstacles"] = [], wallGlow = false): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const p of placements) {
    if (wallGlow && p.asset === "sconce_wall") {
      // 灯朝 (sin yaw, 0, cos yaw)；圆片在垂直于它的平面里：切向 t = (cos yaw, 0, −sin yaw)，另一轴是 +y。(圆心, 这一点, 下一点) 的绕向让法线朝灯的方向
      const f = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
      const c = { x: p.x + f.x * WALL_GLOW.lift, y: p.y - WALL_GLOW.drop, z: p.z + f.z * WALL_GLOW.lift };
      const at = (a: number): [number, number, number] => [c.x + WALL_GLOW.radius * Math.cos(a) * f.z, c.y + WALL_GLOW.radius * Math.sin(a), c.z - WALL_GLOW.radius * Math.cos(a) * f.x];
      const pos: number[] = [];
      const local: number[] = [];
      for (let i = 0; i < POOL.sides; i++) {
        const a0 = (2 * Math.PI * i) / POOL.sides;
        const a1 = (2 * Math.PI * (i + 1)) / POOL.sides;
        pos.push(c.x, c.y, c.z, ...at(a0), ...at(a1));
        local.push(0, 0, Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0).flatMap(() => [f.x, 0, f.z]), 3));
      g.setAttribute("aLocal", new THREE.Float32BufferAttribute(local, 2));
      g.setAttribute("aWall", new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(1), 1));
      geos.push(g);
      continue;
    }
    const radius = LAMP_POOL_RADIUS[p.asset];
    if (radius === undefined) continue;
    const surface = obstacles.find((o) => Math.abs(o.height - p.y) < 1e-6 && p.x >= o.rect.x0 && p.x <= o.rect.x1 && p.z >= o.rect.z0 && p.z <= o.rect.z1)?.rect;
    const clampX = (x: number) => (surface ? Math.min(surface.x1 - POOL.edgeInset, Math.max(surface.x0 + POOL.edgeInset, x)) : x);
    const clampZ = (z: number) => (surface ? Math.min(surface.z1 - POOL.edgeInset, Math.max(surface.z0 + POOL.edgeInset, z)) : z);
    const y = p.y + POOL.lift;
    const ring: [number, number][] = [];
    for (let i = 0; i < POOL.sides; i++) {
      const a = (2 * Math.PI * i) / POOL.sides;
      ring.push([clampX(p.x + radius * Math.cos(a)), clampZ(p.z + radius * Math.sin(a))]);
    }
    const pos: number[] = [];
    const local: number[] = [];
    // aLocal = 顶点相对灯心的偏移 / 半径：片元里的 length(aLocal) 就是到灯心的真实距离（夹在台面里的顶点只是把圆盘截断，渐变仍然是圆的）
    const loc = (x: number, z: number) => local.push((x - p.x) / radius, (z - p.z) / radius);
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
    g.setAttribute("aWall", new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0), 1));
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
