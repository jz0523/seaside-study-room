import * as THREE from "three";
import { DIMS, type Layout } from "../layout";
import type { V3 } from "../camera/math";
import { sunDir } from "./sun";

/**
 * 灯光强度。three r155+ 的漫反射会除以 π：强度 1.0 的平行光打在白色表面上只有约 0.32 的线性亮度。
 * 卡通材质的两级渐变在 N·L = 0 处切换，所以 sun / fill 对朝向它的面是"全有"，与角度无关；hemi 不分级。
 *   sun  —— 太阳，唯一投影的灯，负责窗格光斑
 *   hemi —— 天光 + 地面反光，负责室内整体亮度；也是天花板（只吃地面色）和背阴墙面唯一的光
 *   fill —— 从西北上方来的无影补光，模拟房间内的反弹光，让背阴处仍有形体（照地面、朝北 / 朝西的面）
 * 改动后必须重跑灯光门（npm run gate）并看截图（npm run shots）。
 *
 * 几个目标互相牵制，调的时候先看 gate 的逐灯贡献表：
 *   - 背阴墙要亮（hemi 大），但朝上的受光浅色面（窗台、栏杆顶）吃 hemi 天色 + fill + sun，会先顶到白；
 *   - 球的形体（亮面 − 暗面）只靠 sun 撑，hemi 和 fill 越大越平；
 *   锁定的比例是 sun ≈ 0.68 ×（hemi + fill）（1.5 / 2.2），fill 只留一点给家具背阴面分出朝向。
 *   天光和地面色都取接近白的暖黄：天花板（只吃地面色）才不会比墙暗一截；偏黄而不偏橙，墙面才读作奶油色而不是米灰。
 *
 * 过曝预算（给后面换色板 / 加美术资产用）：直射阳光下朝上的面同时吃 hemi 天色 + fill + sun，
 * R 通道约得到 (1.9 + 0.3 + 1.5) / π ≈ 1.18 倍的反照率，所以线性反照率高于约 0.85（sRGB ≈ 236）的通道必然截断。
 * 墙色的窗台和栏杆顶在阳光下已经是 rgb(255, 253, 219)，R 已顶格；更浅的颜色放在阳光里会成片纯白。
 * 灯光门同时看亮度 ≥ 253 和任一通道 ≥ 253 的像素比例（pctChannelOver253Max）。
 *
 * 锁定于 M1（2026-11-24）：sun 1.5 / hemi 1.9 / fill 0.3；颜色 sun 0xfff1d6、hemi 天 0xfffcf0 地 0xfff6e6、fill 0xfff4e0
 * 读数（ref）：floorSun 213.1，floorShade 171.6，cubeShadow 171.6，wallShade 190.5，sphereLit 133.3，sphereDark 105.9
 * 读数（library-overview）：ceiling 193.9，southPier 202.7，midWall 202.7，画面平均亮度 180.1
 */
export const LIGHT: Readonly<Record<"sun" | "hemi" | "fill", number>> = { sun: 1.5, hemi: 1.9, fill: 0.3 };
export type LightName = keyof typeof LIGHT;

export type Lights = {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fill: THREE.DirectionalLight;
  /** 把某盏灯设为它基准强度的 k 倍（测量用，k = 0 即关掉）。k 是相对 `LIGHT` 里的基准值而言。 */
  scale(name: LightName, k: number): void;
};

/** 轴对齐包围盒（世界坐标，米）。 */
export type Aabb = { min: V3; max: V3 };

/**
 * 建筑外壳的包围盒：所有房间矩形和所有墙体（墙按中心线定义，向两侧各占半个墙厚），
 * 高度从地面到最高的墙顶或天花板板顶面。家具、参考物、小人都在它里面，所以它就是阴影要覆盖的全部投影体和受影面。
 *
 * 阴影相机只覆盖这个盒子（见 fitSunShadow），由此有三条限制：
 *   - 盒子外、朝太阳一侧的投影体会被近平面裁掉，不投影（例如露台东南方一棵 4.5 m 高的棕榈树）；
 *   - 盒子外、背太阳一侧的受影面永远算受光（阴影贴图之外一律判为受光）；
 *   - 阴影贴图只在静态场景加完后渲染一次：之后才加入的物体（例如异步加载的道具）不在贴图里，
 *     要等再设一次 renderer.shadowMap.needsUpdate = true 才会投影 / 受影。
 * 要让盒子外的东西参与阴影：把传给 createLights 的包围盒扩大到把它们包进去（例如与树的包围盒取并集），
 * 代价是像素变大（像素边长 = 盒子在光空间里的长边 / 贴图长边），偏移也随之按像素变大（见 SHADOW_BIAS_TEXELS）。
 */
export function buildingBounds(layout: Layout): Aabb {
  const half = DIMS.wallThickness / 2;
  const xs: number[] = [];
  const zs: number[] = [];
  for (const r of layout.rooms) xs.push(r.rect.x0, r.rect.x1), zs.push(r.rect.z0, r.rect.z1);
  for (const w of layout.walls) {
    if (w.axis === "x") xs.push(w.from, w.to), zs.push(w.at - half, w.at + half);
    else xs.push(w.at - half, w.at + half), zs.push(w.from, w.to);
  }
  const top = Math.max(...layout.walls.map((w) => w.height), ...layout.rooms.map((r) => (r.ceiling === null ? 0 : r.ceiling + DIMS.ceilingSlab)));
  return { min: { x: Math.min(...xs), y: 0, z: Math.min(...zs) }, max: { x: Math.max(...xs), y: top, z: Math.max(...zs) } };
}

/** 太阳阴影相机的取景：光源位置 / 目标 / 上方向，正交视锥的六个面（光空间，米），阴影贴图尺寸和一个贴图像素在世界里的边长。 */
export type ShadowFit = {
  position: V3;
  target: V3;
  /** 阴影相机的 up（与 three.js 的 lookAt 约定一致：相机 x 轴 = up × z，y 轴 = z × x）。 */
  up: V3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
  mapSize: { width: number; height: number };
  /** 一个阴影贴图像素在光空间里的边长（m），两个方向相同。 */
  texel: number;
};

export type ShadowFitOptions = {
  /** 光空间 x / y 方向在包围盒投影外各留多少（m）：PCF 采样圈和 normalBias 不会越界。 */
  margin?: number;
  /** 深度方向在包围盒前后各留多少（m）。 */
  depthMargin?: number;
  /** 相机放在包围盒最靠近太阳的角之外多远（m），也就是 near。 */
  standoff?: number;
  /** 阴影贴图长边的像素数。 */
  maxMapSize?: number;
};

const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const unit = (v: V3): V3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/**
 * 按建筑包围盒在光空间里的实际投影拟合太阳的正交阴影相机（纯函数，不需要 three.js 对象）。
 *
 * 光空间基：z 指向太阳；x 取世界 +x 在垂直于光线的平面上的投影。这样沿世界 x 的边（南墙窗台、窗楣、窗边吧台）
 * 投下的阴影边与阴影贴图的像素行平行，不出现锯齿台阶；竖直边和沿 z 的边与像素列约成 17°，台阶约一个像素（约 6 mm），
 * 经 PCF 柔化后近看只剩轻微波纹。两类边在光空间里夹角约 107°，不可能同时对齐像素网格。
 *
 * 视锥：包围盒八个角在光空间 x / y 上的范围外扩 margin；深度覆盖八个角并前后各留 depthMargin，near = standoff。
 * 贴图：长边 maxMapSize 像素，短边按同样的像素边长取整到 16 的倍数，并把视锥短边对称放宽到整像素，保证像素是正方形。
 * 本场景：25.5 m × 10.4 m → 4096 × 1664，像素边长 6.2 mm（原先 ±14.5 m 的正方形配 2048，约 14 mm）；
 * 显存约 4096 × 1664 × (4 字节深度 + 4 字节颜色) ≈ 55 MB。阴影只渲染一次，所以分辨率只花显存、不花帧时间。
 * maxMapSize 不能超过 GPU 的 maxTextureSize，否则 three 会把超出的一边裁小、像素不再是正方形（调用方取 min）。
 * 视锥只覆盖传进来的包围盒：盒外的投影体和受影面不参与阴影，见 buildingBounds 的说明。
 */
export function fitSunShadow(bounds: Aabb, toSun: V3, opts: ShadowFitOptions = {}): ShadowFit {
  const { margin = 0.2, depthMargin = 0.3, standoff = 1, maxMapSize = 4096 } = opts;
  if (!(Number.isInteger(maxMapSize) && maxMapSize >= 16)) throw new Error(`fitSunShadow: maxMapSize must be an integer >= 16, got ${maxMapSize}`);
  const z = unit(toSun);
  let xRaw = { x: 1 - z.x * z.x, y: -z.x * z.y, z: -z.x * z.z }; // 世界 +x 去掉沿光线的分量
  if (Math.hypot(xRaw.x, xRaw.y, xRaw.z) < 1e-6) xRaw = { x: -z.z * z.x, y: -z.z * z.y, z: 1 - z.z * z.z }; // 太阳正好在 ±x 方向：改用世界 +z
  const x = unit(xRaw);
  const y = cross(z, x);

  const c = {
    x: (bounds.min.x + bounds.max.x) / 2,
    y: (bounds.min.y + bounds.max.y) / 2,
    z: (bounds.min.z + bounds.max.z) / 2,
  };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const px of [bounds.min.x, bounds.max.x])
    for (const py of [bounds.min.y, bounds.max.y])
      for (const pz of [bounds.min.z, bounds.max.z]) {
        const r = { x: px - c.x, y: py - c.y, z: pz - c.z };
        const u = dot(r, x);
        const v = dot(r, y);
        const w = dot(r, z);
        x0 = Math.min(x0, u), x1 = Math.max(x1, u);
        y0 = Math.min(y0, v), y1 = Math.max(y1, v);
        z0 = Math.min(z0, w), z1 = Math.max(z1, w);
      }

  // 光空间 x / y 范围，外扩 margin 后按正方形像素取整
  let left = x0 - margin, right = x1 + margin, bottom = y0 - margin, top = y1 + margin;
  const texel = Math.max(right - left, top - bottom) / maxMapSize;
  const toPixels = (extent: number) => Math.min(maxMapSize, Math.ceil(extent / texel / 16 - 1e-9) * 16);
  const width = toPixels(right - left);
  const height = toPixels(top - bottom);
  const padX = (width * texel - (right - left)) / 2;
  const padY = (height * texel - (top - bottom)) / 2;
  left -= padX, right += padX, bottom -= padY, top += padY;

  // 相机在中心沿光线往太阳方向退 D：一点的深度 = D − (该点相对中心沿光线的分量)
  const D = z1 + depthMargin + standoff;
  return {
    position: { x: c.x + z.x * D, y: c.y + z.y * D, z: c.z + z.z * D },
    target: c,
    up: y,
    left,
    right,
    top,
    bottom,
    near: standoff,
    far: D - z0 + depthMargin,
    mapSize: { width, height },
    texel,
  };
}

/**
 * 阴影偏移，以阴影贴图像素计；乘以像素边长得到米（沿光线），再除以视锥深度换算成 three.js 的 NDC 深度偏移。
 * 当前 4096 长边、6.2 mm 像素时约 1.5 cm；贴图变小（GPU 上限、包围盒变大）时偏移按比例跟着变大。
 * 正值 = 受影点被当作"更远"，偏向阴影。阴影通道只画背面，所以受光面自己不在贴图里，不会有自阴影斑纹
 * （东向墙 N·L = 0.31，它的背面是 0.64 m 外的墙外皮）。
 * 真正的问题是接触处：墙顶贴着天花板底面、地面贴着墙脚 / 方块脚，遮挡面就在受影点前几毫米；
 * 而 PCF 会到邻近像素取样、却仍用受影点自己的深度比较，邻近像素的光线若穿过天花板板，
 * 存的是板底面在受影点"后面"的深度，于是判为受光——墙与天花板交线上的亮线就是这样来的。
 * 取样圈约 2 个像素（半径 1 + 硬件双线性），板底面沿光线的深度坡度约 1.1，所以偏移至少要 2 × 1.1 = 2.2 个像素；
 * 取 2.4 个像素后交线、墙脚、方块脚都不再漏光（曾用 −0.9 cm，交线整条发亮）。
 * 半径 0 时 1.6 个像素就够，但 17° 斜的阴影边（窗洞竖边投在吧台上）会露出一格一格的硬台阶，所以保留半径 1。
 * normalBias 对这里的平面接触不起作用（沿法线平移不改变受影点与遮挡面的深度关系），取 0。
 *
 * 正偏移的代价，也是给后面美术资产的硬规则。偏移 B 米时，光线穿过物体的路程短于 B 的地方会被物体自己挡住：
 *   - 封闭实体薄于约 1.0 cm（朝上、朝南的面：1.5 cm × N·L 0.67）或约 0.5 cm（朝东的面：N·L 0.31）时，阳光下整面发暗；
 *   - 受光的顶面沿着与背光侧面相交的棱，有一条约 1 cm 宽的暗边（例如占位家具顶面的北 / 西边沿）；
 *   - 2 cm 厚的桌面没问题。
 * 规则：薄道具（地毯、书、纸、叶子、窗帘）要么做成至少 2 cm 厚的封闭体，
 * 要么设 castShadow = false；若仍然发暗（贴着别的投影体），再设 receiveShadow = false。
 * 不要用 shadowSide = THREE.DoubleSide 让单面薄片投影：在正偏移下它会给自己投上影。
 * 规则：受阳光照射的表面下方 1.5 cm 内不能有重合或内部面：要么焊成一个封闭体，要么互相插入至少 2 cm。
 * 原因：阴影通道渲染背面且带正偏移，表面下方 1.5 cm 内的内部面会被当成遮挡物，在表面上投出 4–10 mm 的虚线接缝
 * （墙体曾因相邻盒子的重合端面出现这种接缝，现在墙网格只有外表面，见 world/shell.ts 的 wallSurface）。
 */
const SHADOW_BIAS_TEXELS = 2.4;
const SHADOW_NORMAL_BIAS_M = 0;
const SHADOW_RADIUS_TEXELS = 1;

export type CreateLightsOptions = {
  /** 阴影贴图长边的像素上限：传 min(4096, renderer.capabilities.maxTextureSize)，免得 three 悄悄裁掉一边、让像素不再是正方形。 */
  maxMapSize?: number;
};

/** bounds：阴影相机要覆盖的建筑包围盒（见 buildingBounds，以及那里写的覆盖范围限制）。 */
export function createLights(scene: THREE.Scene, bounds: Aabb, opts: CreateLightsOptions = {}): Lights {
  const fit = fitSunShadow(bounds, sunDir(), { maxMapSize: opts.maxMapSize });
  const sun = new THREE.DirectionalLight(0xfff1d6, LIGHT.sun);
  sun.name = "sun";
  sun.position.set(fit.position.x, fit.position.y, fit.position.z);
  sun.target.position.set(fit.target.x, fit.target.y, fit.target.z);
  sun.castShadow = true;
  sun.shadow.mapSize.set(fit.mapSize.width, fit.mapSize.height);
  const cam = sun.shadow.camera;
  cam.up.set(fit.up.x, fit.up.y, fit.up.z);
  cam.left = fit.left;
  cam.right = fit.right;
  cam.top = fit.top;
  cam.bottom = fit.bottom;
  cam.near = fit.near;
  cam.far = fit.far;
  cam.updateProjectionMatrix();
  sun.shadow.bias = (SHADOW_BIAS_TEXELS * fit.texel) / (fit.far - fit.near);
  sun.shadow.normalBias = SHADOW_NORMAL_BIAS_M;
  sun.shadow.radius = SHADOW_RADIUS_TEXELS;

  const hemi = new THREE.HemisphereLight(0xfffcf0, 0xfff6e6, LIGHT.hemi);
  hemi.name = "hemi";

  // 补光只看方向（从西北上方来）：位置 − 目标 = (−20, 30, −20)
  const c = fit.target;
  const fill = new THREE.DirectionalLight(0xfff4e0, LIGHT.fill);
  fill.name = "fill";
  fill.position.set(c.x - 20, c.y + 30, c.z - 20);
  fill.target.position.set(c.x, c.y, c.z);

  scene.add(sun, sun.target, hemi, fill, fill.target);
  const byName = { sun, hemi, fill };
  return {
    sun,
    hemi,
    fill,
    scale(name, k) {
      byName[name].intensity = LIGHT[name] * k;
    },
  };
}
