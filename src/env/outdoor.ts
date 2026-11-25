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

/**
 * 云场：x 向东、y 向上、z 向南（朝海）；云在 x 方向上带回绕地漂移（y 是云的平底高度）。
 * 两个尺寸级：大云高高在上，小云一小带贴在地平线上方（参考图 2 的积云带）。
 * 小云的取值范围是反推出来的：从出生点附近（眼高 1.2 m）看，云场 x ∈ [−260, 300]、z ∈ [330, 380] 里任何一点，
 * 平底的仰角都落在 2.4°–7.9°，所以漂到哪里都不会碰到地平线（也不会和海面的远端重叠），也不会爬到窗上沿以外。
 */
export const CLOUD_FIELD = { xMin: -260, xMax: 300, count: 16, large: 5 } as const;
export const CLOUD_LARGE = { yMin: 40, yMax: 75, zMin: 220, zMax: 380, wMin: 110, wMax: 170 } as const;
export const CLOUD_SMALL = { yMin: 20, yMax: 44, zMin: 330, zMax: 380, wMin: 28, wMax: 64 } as const;
/** 云的最低仰角（度）：低于这个就贴地平线了。 */
export const CLOUD_MIN_ELEVATION = 2;
/** 默认布局的种子。换它等于换所有截图里的云（和 STILL_T 一样是构图的一部分）。 */
export const CLOUD_SEED = 7;
/** 云的形状数：0–3 是大云的形状，4–7 是小云的形状；全部画在同一张图集里。 */
export const CLOUD_SHAPES = 8;
export const LARGE_SHAPES = 4;

export type Cloud = { x: number; y: number; z: number; width: number; speed: number; shape: number; flip: boolean };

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

/** 同一个种子得到同一批云。x 在整个云场里分层均匀取，避免几朵云叠在一起；形状按序轮换，相邻的云不会用同一个形状。 */
export function cloudLayout(seed: number): Cloud[] {
  const rnd = mulberry32(seed);
  const F = CLOUD_FIELD;
  const span = F.xMax - F.xMin;
  const out: Cloud[] = [];
  const pass = (n: number, R: { yMin: number; yMax: number; zMin: number; zMax: number; wMin: number; wMax: number }, shapeBase: number, shapeCount: number) => {
    const first = Math.floor(rnd() * shapeCount);
    for (let i = 0; i < n; i++) {
      out.push({
        x: F.xMin + ((i + 0.15 + rnd() * 0.7) / n) * span,
        y: R.yMin + rnd() * (R.yMax - R.yMin),
        z: R.zMin + rnd() * (R.zMax - R.zMin),
        width: R.wMin + rnd() * (R.wMax - R.wMin),
        speed: 0.25 + rnd() * 0.35,
        shape: shapeBase + ((first + i) % shapeCount),
        flip: rnd() < 0.5,
      });
    }
  };
  pass(F.large, CLOUD_LARGE, 0, LARGE_SHAPES);
  pass(F.count - F.large, CLOUD_SMALL, LARGE_SHAPES, CLOUD_SHAPES - LARGE_SHAPES);
  return out;
}

/** 云在环境时间 t 的 x：向东漂，出了云场东边从西边回来。（顶点着色器里是同一个式子。） */
export function cloudAt(c: Cloud, t: number): number {
  const span = CLOUD_FIELD.xMax - CLOUD_FIELD.xMin;
  return ((c.x - CLOUD_FIELD.xMin + t * c.speed) % span) + CLOUD_FIELD.xMin;
}

// ───────────────────────── 云的形状与图集（纯函数，node 里也能跑） ─────────────────────────

/** 图集里每个格子的像素尺寸；高 / 宽 = CLOUD_ASPECT，所以云的网格高 = 宽 × CLOUD_ASPECT，图集里一个像素在世界里是方的。 */
export const CLOUD_TEX = { w: 768, h: 336 } as const;
export const CLOUD_ASPECT = CLOUD_TEX.h / CLOUD_TEX.w;
/** 图集的排布：列 × 行（形状 s 在第 s % cols 列、第 floor(s / cols) 行；行 0 在图集最下面）。 */
export const CLOUD_ATLAS = { cols: 4, rows: 2 } as const;
/** 平底在格子里的高度（以云宽为单位）：底下留一点空白，边缘永远是透明的。 */
export const CLOUD_BASE_Y = 0.02;
/** 平底的起伏幅度（云宽的比例，峰峰值）：不是一条尺子线。 */
export const CLOUD_BASE_WAVE = 0.028;
/** 阴影带的厚度：占该处云高（沿着瓣的外形）的这么多，所以整朵云只有下面约四分之一是阴影。 */
export const CLOUD_SHADE_FRAC = 0.24;

/** 格子坐标：x 以云宽为 1，y 向上、同样的单位（格子的上沿 y = CLOUD_ASPECT）。 */
export type Blob = { cx: number; cy: number; r: number };
export type Wisp = { cx: number; cy: number; rx: number; ry: number };
export type CloudShape = {
  /** 云瓣：一排互相重叠的圆，大小差别明显。 */
  blobs: Blob[];
  /** 絮：细长的椭圆，贴在云的两侧（有的连着、有的断开）。 */
  wisps: Wisp[];
  /** 平底：最高的那个圆底（max(cy − r)）。所有圆都在这条线上被切平（带起伏）。 */
  base: number;
  /** 填缝矩形：下边 = base，上边 = 最低的那个圆心（min cy），左右 = 最左 / 最右圆心。都是从圆推出来的。 */
  rect: { x0: number; x1: number; y0: number; y1: number };
  /** 云的最高点（max(cy + r)，含絮）。 */
  top: number;
};

/**
 * 第 shape 种云。大云（0–3）：5–7 个瓣，中间大两头小，其中一个再放大 35 %，高矮不齐；小云（4–7）：5–6 个较矮的瓣。
 * 相邻瓣的圆心距 ≤ 1.3 × 较小的半径（互相叠住连成一体，但上缘有明显的凹口，不是一个光滑的馒头）；絮的数量 = shape % 3。
 */
export function cloudShape(shape: number): CloudShape {
  const rnd = mulberry32(1000 + shape * 77);
  const small = shape >= LARGE_SHAPES;
  const n = small ? 5 + (shape % 2) : 5 + (shape % 3);
  const boost = Math.floor(n * (0.3 + 0.4 * rnd()));
  const raw: Blob[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const bell = 0.3 + 0.7 * Math.sin((Math.PI * (i + 0.5)) / n);
    const r = 0.2 * bell * (0.8 + 0.4 * rnd()) * (i === boost ? 1.35 : 1) * (small ? 0.8 : 1);
    if (i > 0) {
      const prev = raw[i - 1]!;
      x += (1.0 + 0.3 * rnd()) * Math.min(prev.r, r);
    }
    raw.push({ cx: x, cy: r * (small ? 0.62 + 0.2 * rnd() : 0.7 + 0.25 * rnd()), r });
  }
  const base0 = Math.max(...raw.map((b) => b.cy - b.r));
  const left0 = Math.min(...raw.map((b) => b.cx - b.r));
  const right0 = Math.max(...raw.map((b) => b.cx + b.r));
  const rawWisps: Wisp[] = [];
  const side = rnd() < 0.5 ? -1 : 1;
  for (let j = 0; j < shape % 3; j++) {
    const rx = 0.05 + 0.05 * rnd();
    const ry = 0.018 + 0.01 * rnd();
    const edge = side * (j % 2 === 0 ? 1 : -1) < 0 ? left0 : right0;
    const dir = edge === left0 ? -1 : 1;
    rawWisps.push({ cx: edge + dir * rx * (0.1 + 0.5 * rnd()), cy: base0 + (0.35 + 0.35 * rnd()) * 0.2, rx, ry });
  }
  // 归一化：整体缩放并居中，留出边距，保证格子四边永远是透明的
  const left = Math.min(left0, ...rawWisps.map((w) => w.cx - w.rx));
  const right = Math.max(right0, ...rawWisps.map((w) => w.cx + w.rx));
  const top0 = Math.max(...raw.map((b) => b.cy + b.r), ...rawWisps.map((w) => w.cy + w.ry));
  const s = Math.min(0.92 / (right - left), (CLOUD_ASPECT - CLOUD_BASE_Y - 0.05) / (top0 - base0));
  const ox = (1 - (right - left) * s) / 2;
  const X = (v: number) => (v - left) * s + ox;
  const Y = (v: number) => (v - base0) * s + CLOUD_BASE_Y;
  const blobs = raw.map((b) => ({ cx: X(b.cx), cy: Y(b.cy), r: b.r * s }));
  const wisps = rawWisps.map((w) => ({ cx: X(w.cx), cy: Y(w.cy), rx: w.rx * s, ry: w.ry * s }));
  const base = Math.max(...blobs.map((b) => b.cy - b.r));
  return {
    blobs,
    wisps,
    base,
    rect: { x0: Math.min(...blobs.map((b) => b.cx)), x1: Math.max(...blobs.map((b) => b.cx)), y0: base, y1: Math.min(...blobs.map((b) => b.cy)) },
    top: Math.max(...blobs.map((b) => b.cy + b.r), ...wisps.map((w) => w.cy + w.ry)),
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
 * 画一朵云的 RGBA 像素（行 0 是格子的最下一行，DataTexture 不翻转）。
 * 两个值：FLAT.cloud 和下面偏冷的 FLAT.cloudShade。阴影只在下面约四分之一，分界线跟着云瓣的外形走（每一列的阴影厚度
 * 是该列云高的 CLOUD_SHADE_FRAC），再带噪声起伏；平底也带起伏（CLOUD_BASE_WAVE），外缘带两个倍频的噪声。
 * 每个像素的 RGB 都写成云色（包括透明处），所以双线性 / mipmap 采样不会在边缘混进黑边；alpha 只有约 1 像素的软边。
 */
export function cloudPixels(shape: number, w: number = CLOUD_TEX.w, h: number = CLOUD_TEX.h): Uint8Array {
  const sh = cloudShape(shape);
  const lit = bytes(FLAT.cloud);
  const dim = bytes(FLAT.cloudShade);
  const out = new Uint8Array(w * h * 4);
  const seed = shape * 13.7;
  const px = 1 / w; // 一个像素的宽（云宽为 1）
  for (let i = 0; i < w; i++) {
    const x = (i + 0.5) * px;
    // 这一列里云的最高处：各瓣圆顶的上包络（絮也算）；列外没有云就等于平底
    let colTop = sh.base;
    for (const b of sh.blobs) {
      const dx = x - b.cx;
      if (Math.abs(dx) < b.r) colTop = Math.max(colTop, b.cy + Math.sqrt(b.r * b.r - dx * dx));
    }
    for (const q of sh.wisps) {
      const dx = (x - q.cx) / q.rx;
      if (Math.abs(dx) < 1) colTop = Math.max(colTop, q.cy + q.ry * Math.sqrt(1 - dx * dx));
    }
    const wave = (vnoise(x * 9 + seed, 5.5) - 0.5) * CLOUD_BASE_WAVE * 0.7 + (vnoise(x * 26 + seed * 2, 8.2) - 0.5) * CLOUD_BASE_WAVE * 0.3;
    const shadeH = CLOUD_SHADE_FRAC * (colTop - sh.base);
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * px;
      // 外缘：圆的并集 + 填缝矩形的有向距离，再加两个倍频的噪声（周期约 0.07 和 0.025 个云宽）；絮的噪声小一些，免得被啃断
      const dn = (vnoise(x * 14 + seed, y * 14) - 0.5) * 0.02 + (vnoise(x * 40, y * 40 + seed) - 0.5) * 0.006;
      let d = Infinity;
      for (const b of sh.blobs) d = Math.min(d, Math.hypot(x - b.cx, y - b.cy) - b.r);
      d = Math.min(d, Math.max(sh.rect.x0 - x, x - sh.rect.x1, y - sh.rect.y1));
      d += dn;
      for (const q of sh.wisps) d = Math.min(d, (Math.hypot((x - q.cx) / q.rx, (y - q.cy) / q.ry) - 1) * Math.min(q.rx, q.ry) + dn * 0.4);
      // 平底：y 低于 base（带起伏）的部分被切掉
      const floorDist = y - sh.base - wave;
      const cover = Math.min(0.5 - d * w * 0.8, 0.5 + floorDist * w * 0.8);
      const alpha = Math.max(0, Math.min(1, cover));
      // 阴影：沿着瓣的外形的下部，分界线带噪声，并跟着平底一起起伏
      const shaded = y - sh.base < shadeH + wave * 0.6 + (vnoise(x * 9 + seed, 3.0) - 0.5) * 0.03 + (vnoise(x * 30, y * 30) - 0.5) * 0.01;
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

/** 整张图集（所有形状拼在一起）的像素；行 0 在最下面。 */
export function cloudAtlasPixels(): Uint8Array {
  const { w, h } = CLOUD_TEX;
  const { cols, rows } = CLOUD_ATLAS;
  const W = w * cols;
  const out = new Uint8Array(W * h * rows * 4);
  for (let s = 0; s < CLOUD_SHAPES; s++) {
    const cell = cloudPixels(s);
    const c0 = (s % cols) * w;
    const r0 = Math.floor(s / cols) * h;
    for (let j = 0; j < h; j++) out.set(cell.subarray(j * w * 4, (j + 1) * w * 4), ((r0 + j) * W + c0) * 4);
  }
  return out;
}

/**
 * 所有云合并成一个几何（一次绘制）：每朵云 4 个顶点。position 是相对云锚点的偏移（平底在 y = 0 之上 CLOUD_BASE_Y 个云宽处的格子下沿）；
 * aAnchor = (x0, 平底高度, z, 漂移速度)，顶点着色器用共享的时间 uniform 算出当前的 x；aShape = 形状序号；uv 是格子内 0..1（已按 flip 镜像）。
 * 朝北（法线 −z，面向建筑）：从建筑往南看，屏幕右边是 −x，所以格子的 u 从 +x 侧长到 −x 侧。
 */
export function cloudGeometry(clouds: Cloud[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const anchor: number[] = [];
  const shape: number[] = [];
  const idx: number[] = [];
  clouds.forEach((c, i) => {
    const hw = c.width / 2;
    const y0 = -CLOUD_BASE_Y * c.width;
    const y1 = y0 + c.width * CLOUD_ASPECT;
    // 左下、右下、右上、左上（屏幕上，从建筑往南看）
    const corners: [number, number, number, number][] = [
      [hw, y0, 0, 0],
      [-hw, y0, 1, 0],
      [-hw, y1, 1, 1],
      [hw, y1, 0, 1],
    ];
    for (const [x, y, u, v] of corners) {
      pos.push(x, y, 0);
      uv.push(c.flip ? 1 - u : u, v);
      anchor.push(c.x, c.y, c.z, c.speed);
      shape.push(c.shape);
    }
    const a = i * 4;
    idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aAnchor", new THREE.Float32BufferAttribute(anchor, 4));
  g.setAttribute("aShape", new THREE.Float32BufferAttribute(shape, 1));
  g.setIndex(idx);
  return g;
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

/**
 * 云：一个合并的网格，顶点着色器里按共享时间漂移（x = 锚点 x 在云场里绕回），片元着色器从图集取色、alpha < 0.5 丢弃；
 * 水彩层加纸纹和一点晕染（晕染坐标是格子内的 uv，每朵云各自一份）。uPaint = 0 时输出正好是图集里的色板值。
 */
export const CLOUD_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aAnchor;
attribute float aShape;
varying vec2 vAtlas;
varying vec2 vLocal;
void main() {
	float x = mod(aAnchor.x - ${CLOUD_FIELD.xMin.toFixed(1)} + uTime * aAnchor.w, ${(CLOUD_FIELD.xMax - CLOUD_FIELD.xMin).toFixed(1)}) + ${CLOUD_FIELD.xMin.toFixed(1)};
	vLocal = uv;
	vAtlas = (vec2(mod(aShape, ${CLOUD_ATLAS.cols.toFixed(1)}), floor(aShape / ${CLOUD_ATLAS.cols.toFixed(1)})) + uv) / vec2(${CLOUD_ATLAS.cols.toFixed(1)}, ${CLOUD_ATLAS.rows.toFixed(1)});
	gl_Position = projectionMatrix * viewMatrix * vec4(vec3(x, aAnchor.y, aAnchor.z) + position, 1.0);
}
`;

export const CLOUD_FRAG = /* glsl */ `
#include <common>
uniform sampler2D map;
varying vec2 vAtlas;
varying vec2 vLocal;
${PAINT_GLSL}
void main() {
	vec4 t = texture2D(map, vAtlas);
	if (t.a < 0.5) discard;
	vec3 outgoingLight = t.rgb;
	float cloudMod = paintWashM(vLocal * vec2(4.0, 1.8), 0.0) * uPaintAmt.x * ${CLOUD_WASH_K.toFixed(1)} + paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
	outgoingLight *= 1.0 - ${CLOUD_BIAS.toFixed(2)} * uPaint;
	cloudMod = min(cloudMod, max(0.0, 0.97 / max(max(outgoingLight.r, outgoingLight.g), max(outgoingLight.b, 0.004)) - 1.0));
	outgoingLight *= 1.0 + cloudMod * uPaint;
	gl_FragColor = vec4(outgoingLight, 1.0);
	#include <colorspace_fragment>
}
`;

function cloudAtlasTexture(): THREE.DataTexture {
  const { w, h } = CLOUD_TEX;
  const tex = new THREE.DataTexture(cloudAtlasPixels(), w * CLOUD_ATLAS.cols, h * CLOUD_ATLAS.rows, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}


// ───────────────────────── 沙滩与海 ─────────────────────────

/** 沙和海在 x 方向的半宽（m）；都铺到 z = SEA_END（相机 far 是 600；地平线以下的天空球是远海色，接缝看不出）。 */
const HALF_WIDTH = 320;
const SEA_END = 430;
const SAND_START = -60;

/** 近岸浅水往青绿混的比例（离岸 3–15 m 一带）。 */
const SEA_GREEN_MIX = 0.5;
/** 浪线最宽处（像素，近处）；深色一笔的浓度；水边两条沫带的宽（水深 m，坡度 0.045：0.045 ≈ 1.0 m、0.018 ≈ 0.4 m）；反光格子被点亮的概率。 */
const WAVE_MAX_PX = 5;
const STROKE_MIX = 0.55;
const FOAM_SOFT_W = 0.045;
const FOAM_W = 0.018;
const GLINT_DENSITY = 0.4;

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
uniform vec3 uFar; uniform vec3 uMid; uniform vec3 uNear; uniform vec3 uGreen; uniform vec3 uStroke;
uniform vec3 uFoam; uniform vec3 uFoamSoft; uniform vec3 uGlint;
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
	// 离岸 3–15 m 往青绿混约一半：参考图 2 浪头升起的地方是绿松石色，不是灰蓝
	col = mix(col, uGreen, ${SEA_GREEN_MIX.toFixed(2)} * smoothstep(2.0, 4.0, off) * (1.0 - smoothstep(12.0, 18.0, off)));
	// 透视坐标：qy 在屏幕上等距（一个单位约 20 像素）；qx 是离海岸中线的视角（一个单位约 16 像素）
	float qy = 40.0 / max(vWorld.z - 8.0, 3.0);
	float qx = (vWorld.x - ${SHORE.centerX.toFixed(1)}) * qy;
	// 笔触：沿岸方向拉长的软条纹（x 向约 150 像素、y 向约 40 像素），随浪缓慢移动
	float n = shoreNoise(vec2(qx * 0.08, qy * 0.3));
	float stroke = shoreNoise(vec2(qx * 0.07 + 3.0, qy * 0.5 - uTime * 0.12)) - 0.5;
	float stroke2 = shoreNoise(vec2(qx * 0.22 + 11.0, qy * 1.3 + uTime * 0.07)) - 0.5;
	col *= 1.0 + (stroke * 0.26 + stroke2 * 0.12) * uPaint;
	// 向岸推进的白浪线：每一道浪是一段一段的、宽窄不一、两头收尖；近处粗、远处细而稀、靠近地平线时在混叠之前就消失
	float horizon = smoothstep(0.10, 0.45, qy);
	float thick = smoothstep(1.0, 5.0, qy);
	// 沿岸方向的高频起伏叠在相位上：线是弯的，不是尺子线
	float und = (shoreNoise(vec2(qx * 0.22 + 5.0, qy * 0.7 + 2.0)) - 0.5) * 2.0 + (shoreNoise(vec2(qx * 0.7 + 9.0, qy * 1.9)) - 0.5) * 0.8;
	float cyc = (qy * 5.2 - uTime * 0.5 + n * 4.0 + und) / 6.2832;
	float waveId = floor(cyc + 0.5);
	float dc = cyc - waveId;                                    // 到浪峰的周期数，负 = 海一侧
	float fw = max(fwidth(cyc), 0.0001);                        // 一个像素对应的周期数
	float dpx = dc / fw;                                        // 到浪峰的像素数（带符号）
	// 线宽（像素）：段（40–150 像素长，边缘由 smoothstep 收尖）× 细变化 × 稀疏（远处有的浪整条不画）× 远近
	float seg = smoothstep(0.33, 0.58, shoreNoise(vec2(qx * 0.16 + waveId * 13.7, waveId * 3.1)));
	float fine = shoreNoise(vec2(qx * 0.55 + waveId * 5.3, waveId * 1.7 + 4.0));
	float keep = step(shoreHash(vec2(waveId, 7.0)), mix(0.45, 1.0, thick));
	float wPx = mix(1.4, ${WAVE_MAX_PX.toFixed(1)}, thick) * seg * (0.45 + 0.55 * fine) * keep * horizon;
	// 抗锯齿：覆盖率 = 以浪峰为中心、宽 wPx 像素的盒子与当前像素的重叠；宽度不到 1 像素时整体淡出，所以线是从 0 渐渐长出来的
	float crest = clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx);
	// 紧靠浪峰海一侧的深色一笔：浪峰边缘之后 0.5–5 像素
	float behind = -dpx - (wPx * 0.5 + 0.5);
	float dark = clamp(behind, 0.0, 1.0) * clamp(5.0 - behind, 0.0, 1.0) * smoothstep(0.0, 2.0, wPx);
	col = mix(col, uStroke, dark * ${STROKE_MIX.toFixed(2)});
	col = mix(col, uFoam, crest * 0.9);
	// 水边的沫：两个具名的值，边缘用屏幕空间导数做一像素的软边（不是 step 的台阶）
	float fwD = max(fwidth(depth), 0.00001);
	col = mix(col, uFoamSoft, 1.0 - smoothstep(${FOAM_SOFT_W.toFixed(3)} - fwD * 0.5, ${FOAM_SOFT_W.toFixed(3)} + fwD * 0.5, depth)); // 约 1.0 m 宽
	col = mix(col, uFoam, 1.0 - smoothstep(${FOAM_W.toFixed(3)} - fwD * 0.5, ${FOAM_W.toFixed(3)} + fwD * 0.5, depth));                    // 约 0.4 m 宽
	// 阳光反光：只在朝太阳方向的一条窄带里；每个格子（约 31 × 6.5 像素）里最多一个软边的小椭圆，不是平行四边形，也不是逐像素的雪花
	vec2 toFrag = normalize(vWorld.xz - cameraPosition.xz);
	float path = smoothstep(0.94, 0.995, dot(toFrag, uSunXZ));
	vec2 gc = vec2(qx * 0.5, qy * 3.0 + floor(uTime * 1.5) * 0.37);
	vec2 gi = floor(gc);
	vec2 gf = fract(gc);
	vec2 gcen = vec2(0.32 + 0.36 * shoreHash(gi + 17.3), 0.38 + 0.24 * shoreHash(gi + 41.7));
	float gl = length((gf - gcen) / vec2(0.10 + 0.14 * shoreHash(gi + 7.7), 0.2));
	float gaa = min(fwidth(gl), 0.6);
	float dab = (1.0 - smoothstep(1.0 - gaa, 1.0 + gaa, gl)) * step(shoreHash(gi), ${GLINT_DENSITY.toFixed(2)} * path);
	float glint = dab * step(26.0, off) * smoothstep(0.14, 0.40, qy) * (1.0 - smoothstep(0.7, 1.4, qy));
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
      uGreen: { value: new THREE.Color(FLAT.seaGreen) },
      uStroke: { value: new THREE.Color(FLAT.seaStroke) },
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

/** 创建天空球、云（一个合并网格）、沙滩和海，加进场景。update(t) 里按环境时间移动云、涨落潮水。 */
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

  // 所有云一个网格、一次绘制：x 在顶点着色器里按共享时间 uniform 漂移
  const cloudTime = { value: 0 };
  const cloudMat = new THREE.ShaderMaterial({
    name: "cloud",
    fog: false,
    uniforms: { map: { value: cloudAtlasTexture() }, uTime: cloudTime, ...PAINT_UNIFORMS },
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
  });
  const clouds = new THREE.Mesh(cloudGeometry(cloudLayout(CLOUD_SEED)), cloudMat);
  clouds.name = "clouds";
  clouds.renderOrder = -1;
  clouds.frustumCulled = false; // 位置在着色器里算，包围球不可信
  scene.add(clouds);

  const water = createWaterUniforms();
  const sand = sandMesh(water);
  const sea = seaMesh(water);
  scene.add(sand, sea);

  return {
    update(t) {
      cloudTime.value = t;
      // 海和沙各自读同一个 uniform 对象：这里写一次，两边同时变
      water.uTime.value = t;
      water.uLevel.value = SEA_LEVEL + washAt(t);
      sea.position.y = water.uLevel.value;
    },
  };
}

/** 参考场景用的空环境：不加任何东西。 */
export const NO_OUTDOOR: Animated = { update() {} };
