import * as THREE from "three";
import { FLAT } from "./palette";
import { PAINT_GLSL, PAINT_UNIFORMS } from "./cel";
import { type Animated } from "./clock";
import { SHORE } from "../layout";
import { SEA_LEVEL, SHORE_GLSL, beachHeight, washAt } from "./shore";
import { sunDir } from "./sun";

/**
 * 窗外的天：渐变天空球 + 几朵漂移的积云。颜色全部来自 FLAT；水彩层关掉（uPaint = 0）时屏幕上读到的正好是色板值，
 * 打开时和室内共用同一张"纸"（PAINT_GLSL / PAINT_UNIFORMS）。
 * 沙滩（沿 z 的剖面网格）和海（一张水平面，片元着色器里按"水位 - 海床"判水线）也在这里：两者共用同一个水位 uniform，
 * 所以湿沙带、白沫和水线总是对得上。
 */

// ───────────────────────── 云的布局（纯函数） ─────────────────────────

/** 云场：x 向东、y 向上、z 向南（朝海）；y 是云的平底高度。count 朵云在 x 方向上带回绕地漂移。 */
export const CLOUD_FIELD = { xMin: -260, xMax: 300, yMin: 45, yMax: 110, zMin: 220, zMax: 380, count: 6 } as const;
/** 默认布局的种子。换它等于换所有截图里的云（和 STILL_T 一样是构图的一部分）。 */
export const CLOUD_SEED = 7;
/** 云的形状数（贴图共用：3 张贴图、6 朵云）。 */
export const CLOUD_SHAPES = 3;

export type Cloud = { x: number; y: number; z: number; width: number; speed: number; shape: number };

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 同一个种子得到同一批云。x 在整个云场里分层均匀取，避免几朵云叠在一起。 */
export function cloudLayout(seed: number): Cloud[] {
  const rnd = mulberry32(seed);
  const F = CLOUD_FIELD;
  const span = F.xMax - F.xMin;
  const out: Cloud[] = [];
  for (let i = 0; i < F.count; i++) {
    out.push({
      x: F.xMin + ((i + 0.15 + rnd() * 0.7) / F.count) * span,
      y: F.yMin + rnd() * (F.yMax - F.yMin),
      z: F.zMin + rnd() * (F.zMax - F.zMin),
      width: 70 + rnd() * 80,
      speed: 0.25 + rnd() * 0.35,
      shape: Math.floor(rnd() * CLOUD_SHAPES) % CLOUD_SHAPES,
    });
  }
  return out;
}

/** 云在环境时间 t 的 x：向东漂，出了云场东边从西边回来。 */
export function cloudAt(c: Cloud, t: number): number {
  const span = CLOUD_FIELD.xMax - CLOUD_FIELD.xMin;
  return ((c.x - CLOUD_FIELD.xMin + t * c.speed) % span) + CLOUD_FIELD.xMin;
}

// ───────────────────────── 云的形状与贴图（纯函数，node 里也能跑） ─────────────────────────

/** 云贴图的像素尺寸；高 / 宽 = CLOUD_ASPECT，所以云的网格高 = 宽 × CLOUD_ASPECT，贴图里一个像素在世界里是方的。 */
export const CLOUD_TEX = { w: 1024, h: 448 } as const;
export const CLOUD_ASPECT = CLOUD_TEX.h / CLOUD_TEX.w;
/** 平底在贴图里的高度（以云宽为单位）：底下留一点空白，边缘永远是透明的。 */
export const CLOUD_BASE_Y = 0.02;

/** 贴图坐标：x 以云宽为 1，y 向上、同样的单位（贴图的上沿 y = CLOUD_ASPECT）。 */
export type Blob = { cx: number; cy: number; r: number };
export type CloudShape = {
  blobs: Blob[];
  /** 平底：最高的那个圆底（max(cy − r)）。所有圆都在这条线上被切平。 */
  base: number;
  /** 填缝矩形：下边 = base，上边 = 最低的那个圆心（min cy），左右 = 最左 / 最右圆心。都是从圆推出来的。 */
  rect: { x0: number; x1: number; y0: number; y1: number };
  /** 云的最高点（max(cy + r)），用来把阴影分界归一化。 */
  top: number;
};

/** 第 shape 种云的圆：一排互相重叠的圆，中间大两头小；相邻圆的圆心距 ≤ 0.78 × 较小的半径。 */
export function cloudShape(shape: number): CloudShape {
  const rnd = mulberry32(1000 + shape * 77);
  const n = 6 + (shape % CLOUD_SHAPES);
  const raw: Blob[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const bell = 0.5 + 0.5 * Math.sin((Math.PI * (i + 0.5)) / n);
    const r = 0.2 * (0.45 + 0.55 * bell) * (0.85 + 0.3 * rnd());
    if (i > 0) {
      const prev = raw[i - 1]!;
      x += (0.7 + 0.3 * rnd()) * 0.78 * Math.min(prev.r, r);
    }
    raw.push({ cx: x, cy: r * (0.7 + 0.25 * rnd()), r });
  }
  // 归一化：整体缩放并居中，留出边距，保证贴图四边永远是透明的
  const left = Math.min(...raw.map((b) => b.cx - b.r));
  const right = Math.max(...raw.map((b) => b.cx + b.r));
  const base0 = Math.max(...raw.map((b) => b.cy - b.r));
  const top0 = Math.max(...raw.map((b) => b.cy + b.r));
  const s = Math.min(0.92 / (right - left), (CLOUD_ASPECT - CLOUD_BASE_Y - 0.05) / (top0 - base0));
  const ox = (1 - (right - left) * s) / 2;
  const blobs = raw.map((b) => ({ cx: (b.cx - left) * s + ox, cy: (b.cy - base0) * s + CLOUD_BASE_Y, r: b.r * s }));
  const base = Math.max(...blobs.map((b) => b.cy - b.r));
  return {
    blobs,
    base,
    rect: { x0: Math.min(...blobs.map((b) => b.cx)), x1: Math.max(...blobs.map((b) => b.cx)), y0: base, y1: Math.min(...blobs.map((b) => b.cy)) },
    top: Math.max(...blobs.map((b) => b.cy + b.r)),
  };
}

function hash2(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

const bytes = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

/**
 * 画一朵云的 RGBA 像素（行 0 是贴图的最下一行，DataTexture 不翻转）。
 * 两个值：FLAT.cloud 和下半部偏冷的 FLAT.cloudShade；两个值的分界和云的外缘、平底都带噪声起伏。
 * 每个像素的 RGB 都写成云色（包括透明处），所以双线性 / mipmap 采样不会在边缘混进黑边；alpha 只有约 1 像素的软边。
 */
export function cloudPixels(shape: number, w: number = CLOUD_TEX.w, h: number = CLOUD_TEX.h): Uint8Array {
  const sh = cloudShape(shape);
  const lit = bytes(FLAT.cloud);
  const dim = bytes(FLAT.cloudShade);
  const out = new Uint8Array(w * h * 4);
  const seed = shape * 13.7;
  const px = 1 / w; // 一个像素的宽（云宽为 1）
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) * px;
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) * px;
      // 外缘：圆的并集 + 填缝矩形的有向距离，再加两个倍频的噪声（周期约 0.07 和 0.025 个云宽）
      let d = Infinity;
      for (const b of sh.blobs) d = Math.min(d, Math.hypot(x - b.cx, y - b.cy) - b.r);
      d = Math.min(d, Math.max(sh.rect.x0 - x, x - sh.rect.x1, y - sh.rect.y1));
      d += (vnoise(x * 14 + seed, y * 14) - 0.5) * 0.02 + (vnoise(x * 40, y * 40 + seed) - 0.5) * 0.006;
      // 平底：y 低于 base（带一点起伏）的部分被切掉
      const floorDist = y - sh.base - (vnoise(x * 22 + seed, 5.5) - 0.5) * 0.008;
      const cover = Math.min(0.5 - d * w * 0.8, 0.5 + floorDist * w * 0.8);
      const alpha = Math.max(0, Math.min(1, cover));
      // 阴影：云的下部，分界线带噪声
      const tt = (y - sh.base) / (sh.top - sh.base);
      const shaded = tt < 0.36 + (vnoise(x * 9 + seed, y * 9 + 3) - 0.5) * 0.24 + (vnoise(x * 30, y * 30) - 0.5) * 0.04;
      const c = shaded ? dim : lit;
      const o = (j * w + i) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

// ───────────────────────── 着色器 ─────────────────────────

/** 天空和云上的纸纹比灰泥的颗粒稍粗一点点：参考图的天空细 3.2–4.8，灰泥目标 2.2–3.4。 */
const SKY_GRAIN_K = 1.1; // 原 1.6：参考图的天空是"洇开的一片"，不是砂纸，细颗粒减约 30 %
/** 天空晕染沿渐变挪动的幅度（乘 PAINT.wash）。 */
const SKY_WASH_K = 1.6;
/** 晕染的两个倍频的幅度（周期约 35 / 21 像素）。 */
/** 渐变走完时 k 的上限：留一点余量，让高天的晕染两个方向都能起伏（k = 1 会把一半的晕染 clamp 掉，高天变成平涂）。 */
const SKY_K_MAX = 0.88;
const SKY_WASH_PALE = 0.25;
const SKY_WASH_MID = 1.3;
const SKY_WASH_FINE = 1.3;
/** 云（近白色）上只能往暗处调制：晕染小一点，否则整朵云发灰。 */
const CLOUD_WASH_K = 0.3; // 原 0.4，同样约减半（绝对幅度）
/**
 * 水彩开着时先把颜色整体压暗这么多（线性光里的比例），再叠对称的纸纹。原因：天空顶的 B 通道是 250、云是 240 上下，
 * 离 253 只有一两级，调制的 0.97 上限（和灰泥一样）只允许往暗处走，纸纹只剩"暗点"、没有亮点。压暗之后正负两边都有空间。
 * 代价：水彩开着时天空和云比色板暗一点（sRGB 里几级）；uPaint = 0 时仍然精确等于色板。
 */
const SKY_BIAS = 0.03;
const CLOUD_BIAS = 0.04;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SKY_FRAG = /* glsl */ `
#include <common>
uniform vec3 uHorizon;
uniform vec3 uTop;
uniform vec3 uSea;
varying vec3 vDir;
${PAINT_GLSL}
// 天空晕染用整数哈希（PCG 一类，GLSL ES 3.0 的 uint 运算）：格点坐标本来就是整数，运算是精确的。
// 共用的 paintHash 是 fract 型的：同一个格点从相邻两个格子里算出来，编译器可能把 (i + 1) * c 改写成 fma(i, c, c)，末位不同，
// 在 fract 的回绕点上差出整整 1.0——天上出现一道直边或一个小方块（实测：天空 ?paint=1 时有一条 30 像素长的斜直线，?paint=0 时没有）
float skyHash(vec2 p) {
	uvec2 u = uvec2(ivec2(p));
	uint h = u.x * 1597334673u ^ u.y * 3812015801u;
	h = (h ^ (h >> 16u)) * 2246822519u;
	h = (h ^ (h >> 13u)) * 3266489917u;
	h ^= h >> 16u;
	return float(h >> 8u) / 16777216.0;
}
float skyNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x), mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
	vec3 dir = normalize(vDir);
	// 渐变在仰角约 12.7°（dir.y = 0.22）处走完：从窗里能看到的天只到十几度（实测坐在长桌位，窗上沿是仰角 12.8°），原来的 pow(dir.y, 0.55) 在这个范围内 k 到不了 0.5，
	// 天顶的深蓝从来没有上过屏
	float k = ${SKY_K_MAX.toFixed(2)} * pow(clamp(dir.y / 0.22, 0.0, 1.0), 0.85);
	// 晕染坐标：视线方向的体视投影（保角：处处各向同性，天顶没有接缝，地平线附近也不会被拉成横条），
	// 一个单位约 0.2 弧度（屏幕上约 140 像素）；贴在天上而不是屏幕上
	vec2 q = 5.0 * dir.xz / (1.0 + max(dir.y, -0.3));
	// 晕染不是把颜色变暗，而是沿"地平线 → 天顶"的渐变前后挪：同一片天里有的地方蓝得深一点、有的地方浅一点，
	// 颜料洇开的感觉，色相始终在色板的两端之间；地平线上（k = 0）仍然精确是地平线色，和 scene.background 接得上。
	// 两个倍频：周期约 35 像素和约 21 像素的软斑（blotch 20–40 像素）（水彩的"洇"），没有 20 像素以下的细倍频（那是砂纸感），也没有大尺度的明暗（那像第二层云）
	const mat2 r2 = mat2(0.5, 0.866, -0.866, 0.5);
	const mat2 r3 = mat2(0.9397, -0.342, 0.342, 0.9397);
	float skyWash = (skyNoise(r2 * q * 4.0 + 7.0) - 0.5) * ${SKY_WASH_MID.toFixed(2)} + (skyNoise(r3 * q * 6.5 + 19.0) - 0.5) * ${SKY_WASH_FINE.toFixed(2)};
	// 往浅（地平线色）一侧的起伏压到 SKY_WASH_PALE：高天的 k 已经接近上限，深蓝一侧没有余地，浅一侧不压的话就是深蓝底上一片片发白的雾斑，像第二层云
	skyWash = skyWash < 0.0 ? skyWash * ${SKY_WASH_PALE.toFixed(2)} : skyWash;
	k = clamp(k + skyWash * uPaintAmt.x * ${SKY_WASH_K.toFixed(2)} * uPaint, 0.0, 1.0);
	// 地平线以下是远海色：海面只铺到 z = 430，比真正的地平线低约 0.16°（视线高 1.2 m 时 2 像素），这条缝里露出来的必须是海，
	// 不是天空的地平线色，更不能是 scene.background；这样地平线就是球上 dir.y = 0 那一道精确的线
	vec3 col = dir.y < 0.0 ? uSea : mix(uHorizon, uTop, k) * (1.0 - ${SKY_BIAS.toFixed(2)} * uPaint);
	float skyMod = min(paintGrain(gl_FragCoord.xy) * uPaintAmt.y * ${SKY_GRAIN_K.toFixed(1)}, max(0.0, 0.97 / max(max(col.r, col.g), max(col.b, 0.004)) - 1.0));
	gl_FragColor = vec4(col * (1.0 + skyMod * uPaint), 1.0);
	#include <colorspace_fragment>
}
`;

/** 云的材质：MeshBasicMaterial + alphaTest；水彩层加纸纹和一点晕染（晕染坐标是贴图坐标）。 */
export function injectCloudFragment(src: string): string {
  for (const anchor of ["#include <common>", "#include <opaque_fragment>"])
    if (!src.includes(anchor)) throw new Error(`cloud: shader anchor not found: ${anchor} (three.js changed its basic shader?)`);
  return src
    .replace("#include <common>", () => "#include <common>\n" + PAINT_GLSL)
    .replace(
      "#include <opaque_fragment>",
      () => `{
	float cloudMod = paintWashM(vMapUv * vec2(4.0, 1.8), 0.0) * uPaintAmt.x * ${CLOUD_WASH_K.toFixed(1)} + paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
	outgoingLight *= 1.0 - ${CLOUD_BIAS.toFixed(2)} * uPaint;
	cloudMod = min(cloudMod, max(0.0, 0.97 / max(max(outgoingLight.r, outgoingLight.g), max(outgoingLight.b, 0.004)) - 1.0));
	outgoingLight *= 1.0 + cloudMod * uPaint;
}
#include <opaque_fragment>`,
    );
}

function cloudTexture(shape: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(cloudPixels(shape), CLOUD_TEX.w, CLOUD_TEX.h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function cloudMaterial(shape: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ map: cloudTexture(shape), alphaTest: 0.5, transparent: false, fog: false });
  m.name = `cloud.${shape}`;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, PAINT_UNIFORMS);
    shader.fragmentShader = injectCloudFragment(shader.fragmentShader);
  };
  m.customProgramCacheKey = () => "cloud-v1";
  return m;
}

// ───────────────────────── 沙滩与海 ─────────────────────────

/** 沙和海在 x 方向的半宽（m）；都铺到 z = SEA_END（相机 far 是 600；地平线以下的天空球是远海色，接缝看不出）。 */
const HALF_WIDTH = 320;
const SEA_END = 430;
const SAND_START = -60;

/** 海和沙共享的两个 uniform 对象（同一个 { value }）：每帧在 update 里各写一次。 */
export function createWaterUniforms() {
  return { uLevel: { value: SEA_LEVEL }, uTime: { value: 0 } };
}
export type WaterUniforms = ReturnType<typeof createWaterUniforms>;

/**
 * 沙：沿 z 分段的条带网格。顶点 z 取 [SAND_START, apronZ, 坡到海床最深处, SEA_END]，y 取 beachHeight(z)——
 * 剖面是分段线性的，这四个拐点正好是它的折点，所以网格和 GLSL 里的 shoreBeach 逐点一致。
 */
export function sandGeometry(): THREE.BufferGeometry {
  const zs = [SAND_START, SHORE.apronZ, SHORE.apronZ + (SHORE.apronY - SHORE.floorMin) / SHORE.slope, SEA_END];
  const x0 = SHORE.centerX - HALF_WIDTH;
  const x1 = SHORE.centerX + HALF_WIDTH;
  const pos: number[] = [];
  const idx: number[] = [];
  zs.forEach((z, i) => {
    const y = beachHeight(z);
    pos.push(x0, y, z, x1, y, z);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); // 朝上（+y）
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const WORLD_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
	vec4 w = modelMatrix * vec4(position, 1.0);
	vWorld = w.xyz;
	gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const SAND_FRAG = /* glsl */ `
#include <common>
uniform vec3 uDry;
uniform vec3 uWet;
uniform float uLevel; // SEA_LEVEL + 潮水偏移，和海共用
varying vec3 vWorld;
${PAINT_GLSL}
${SHORE_GLSL}
void main() {
	// 湿沙：水位以上 SHORE_WET_MARGIN 以内（潮水刚退的那一带），边缘跟着扇贝形的水线走
	float wet = step(shoreFloor(vWorld.xz), uLevel + SHORE_WET_MARGIN);
	vec3 col = mix(uDry, uWet, wet);
	float sandMod = (paintWash(vWorld.xz * 0.6) * uPaintAmt.x + paintGrain(gl_FragCoord.xy) * uPaintAmt.y) * uPaint;
	sandMod = min(sandMod, max(0.0, 0.97 / max(max(col.r, col.g), max(col.b, 0.004)) - 1.0)); // 干沙的 R 通道离 255 很近：只往暗处调
	gl_FragColor = vec4(col * (1.0 + sandMod), 1.0);
	#include <colorspace_fragment>
}
`;

/**
 * 海：一张水平面，position.y = SEA_LEVEL + 潮水偏移。水线不由网格决定，而由片元里的"水位 - 带起伏的海床"判：
 * 海床只增不减地加了一个 0..SCALLOP 的噪声（shoreFloor），水线呈扇贝形；水面始终不低于真实沙面，所以不会被深度测试切成直线。
 * 笔触、浪线、反光都在"透视坐标"里做：qy = 40 / (z - 8) 正比于地面点在屏幕上离地平线的距离，
 * 所以条纹在屏幕上是等宽的、越远越密；直接用世界 z 做会在几十米外混叠成电视雪花（视线高 1.25 m，60 m 外一个像素跨 4 m）。
 */
export const SEA_FRAG = /* glsl */ `
#include <common>
uniform vec3 uFar; uniform vec3 uMid; uniform vec3 uNear; uniform vec3 uFoam; uniform vec3 uFoamSoft; uniform vec3 uGlint;
uniform float uLevel; uniform float uTime; uniform vec2 uSunXZ; // uSunXZ：指向太阳的水平单位向量
varying vec3 vWorld;
${PAINT_GLSL}
${SHORE_GLSL}
void main() {
	float dist = distance(cameraPosition.xz, vWorld.xz);
	float depth = uLevel - shoreFloor(vWorld.xz);
	if (depth < 0.0) discard;                                   // 沙面露出水的地方
	float off = max(0.0, vWorld.z - SHORE_Z);                   // 离静水线多远（m）
	// 由近到远：近岸浅青 → 青蓝 → 远处天蓝（参考图实测的三个色）。平滑过渡，不是色带。
	// 视线只有 1.25 m 高：离岸 60 m 的水面已经只比地平线低 1°（十几个像素），所以渐变要在最近的几十米里走完，
	// 否则整条海带都是浅青，参考图里"一半以上是饱和的蓝"出不来
	vec3 col = mix(uNear, uMid, smoothstep(1.0, 9.0, off));
	col = mix(col, uFar, smoothstep(8.0, 60.0, off));
	// 透视坐标：qy 在屏幕上等距（一个单位约 20 像素）；qx 是离海岸中线的视角（一个单位约 16 像素）
	float qy = 40.0 / max(vWorld.z - 8.0, 3.0);
	float qx = (vWorld.x - ${SHORE.centerX.toFixed(1)}) * qy;
	// 笔触：沿岸方向拉长的软条纹（x 向约 150 像素、y 向约 40 像素），随浪缓慢移动
	float n = shoreNoise(vec2(qx * 0.08, qy * 0.3));
	float stroke = shoreNoise(vec2(qx * 0.07 + 3.0, qy * 0.5 - uTime * 0.12)) - 0.5;
	float stroke2 = shoreNoise(vec2(qx * 0.22 + 11.0, qy * 1.3 + uTime * 0.07)) - 0.5;
	col *= 1.0 + (stroke * 0.26 + stroke2 * 0.12) * uPaint;
	// 向岸推进的白浪线：每一道浪是一段一段的，不是贯穿画面的直线；近处粗、远处细、靠近地平线时融进海里
	float horizon = smoothstep(0.10, 0.45, qy);
	float phase = qy * 5.2 - uTime * 0.5 + n * 4.0;
	float waveId = floor(phase / 6.2832 + 0.25);
	float broken = step(0.45, shoreNoise(vec2(qx * 0.06 + waveId * 13.7, waveId * 3.1)));
	float thick = smoothstep(1.0, 5.0, qy);
	float crest = smoothstep(mix(0.93, 0.78, thick), mix(0.985, 0.93, thick), sin(phase)) * broken * horizon;
	col = mix(col, uFoam, crest * 0.9);
	// 水边的沫：两个具名的值
	col = mix(col, uFoamSoft, step(depth, 0.03));               // 约 0.67 m 宽
	col = mix(col, uFoam, step(depth, 0.012));                  // 约 0.27 m 宽
	// 阳光反光：只在朝太阳方向的一条窄带里，由拉长的格子噪声给出成片的短划
	vec2 toFrag = normalize(vWorld.xz - cameraPosition.xz);
	float path = smoothstep(0.94, 0.995, dot(toFrag, uSunXZ));
	vec2 cell = floor(vec2(qx * 0.8, qy * 6.0 + floor(uTime * 1.5) * 0.37));
	float glint = step(shoreHash(cell), 0.16 * path) * step(26.0, off) * smoothstep(0.14, 0.40, qy) * (1.0 - smoothstep(0.7, 1.4, qy));
	col = mix(col, uGlint, glint);
	// 纸纹：白沫和反光的通道离 255 只有几级，纸纹在它们上面只许往暗处调（和 cel 材质同一个上限 0.97）
	float seaMod = min(paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uPaint, max(0.0, 0.97 / max(max(col.r, col.g), max(col.b, 0.004)) - 1.0));
	gl_FragColor = vec4(col * (1.0 + seaMod), 1.0);
	#include <colorspace_fragment>
}
`;

function sandMesh(water: WaterUniforms): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    name: "sand",
    fog: false,
    uniforms: { uDry: { value: new THREE.Color(FLAT.sandDry) }, uWet: { value: new THREE.Color(FLAT.sandWet) }, uLevel: water.uLevel, ...PAINT_UNIFORMS },
    vertexShader: WORLD_VERT,
    fragmentShader: SAND_FRAG,
  });
  const mesh = new THREE.Mesh(sandGeometry(), mat);
  mesh.name = "sand";
  mesh.frustumCulled = false;
  return mesh;
}

function seaMesh(water: WaterUniforms): THREE.Mesh {
  const sun = sunDir();
  const h = Math.hypot(sun.x, sun.z);
  const mat = new THREE.ShaderMaterial({
    name: "sea",
    fog: false,
    uniforms: {
      uFar: { value: new THREE.Color(FLAT.seaFar) },
      uMid: { value: new THREE.Color(FLAT.seaMid) },
      uNear: { value: new THREE.Color(FLAT.seaNear) },
      uFoam: { value: new THREE.Color(FLAT.foam) },
      uFoamSoft: { value: new THREE.Color(FLAT.foamSoft) },
      uGlint: { value: new THREE.Color(FLAT.glint) },
      uSunXZ: { value: new THREE.Vector2(sun.x / h, sun.z / h) },
      uLevel: water.uLevel,
      uTime: water.uTime,
      ...PAINT_UNIFORMS,
    },
    vertexShader: WORLD_VERT,
    fragmentShader: SEA_FRAG,
  });
  const depth = SEA_END - SHORE.apronZ;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF_WIDTH, depth).rotateX(-Math.PI / 2), mat);
  mesh.name = "sea";
  mesh.position.set(SHORE.centerX, SEA_LEVEL, SHORE.apronZ + depth / 2);
  mesh.frustumCulled = false;
  return mesh;
}

// ───────────────────────── 组装 ─────────────────────────

export const SKY_RADIUS = 500;

/** 创建天空球、云、沙滩和海，加进场景。update(t) 里按环境时间移动云、涨落潮水。 */
export function createOutdoor(scene: THREE.Scene): Animated {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(SKY_RADIUS, 32, 16),
    new THREE.ShaderMaterial({
      name: "sky",
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uHorizon: { value: new THREE.Color(FLAT.skyHorizon) }, uTop: { value: new THREE.Color(FLAT.skyTop) }, uSea: { value: new THREE.Color(FLAT.seaFar) }, ...PAINT_UNIFORMS },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
    }),
  );
  sky.name = "sky";
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  // 球心跟着相机：永远在无穷远，没有视差
  sky.onBeforeRender = (_r, _s, camera) => {
    sky.position.copy(camera.position);
    sky.updateMatrixWorld();
  };
  scene.add(sky);

  const mats = Array.from({ length: CLOUD_SHAPES }, (_, i) => cloudMaterial(i));
  const clouds = cloudLayout(CLOUD_SEED).map((c) => {
    const height = c.width * CLOUD_ASPECT;
    // 朝北（法线 −z，面向建筑）；c.y 是平底高度，网格的下沿比它低 CLOUD_BASE_Y 个云宽
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(c.width, height).rotateY(Math.PI), mats[c.shape]!);
    mesh.name = "cloud";
    mesh.renderOrder = -1;
    mesh.position.set(c.x, c.y - CLOUD_BASE_Y * c.width + height / 2, c.z);
    scene.add(mesh);
    return { c, mesh };
  });

  const water = createWaterUniforms();
  const sand = sandMesh(water);
  const sea = seaMesh(water);
  scene.add(sand, sea);

  return {
    update(t) {
      for (const { c, mesh } of clouds) mesh.position.x = cloudAt(c, t);
      // 海和沙各自读同一个 uniform 对象：这里写一次，两边同时变
      water.uTime.value = t;
      water.uLevel.value = SEA_LEVEL + washAt(t);
      sea.position.y = water.uLevel.value;
    },
  };
}

/** 参考场景用的空环境：不加任何东西。 */
export const NO_OUTDOOR: Animated = { update() {} };
