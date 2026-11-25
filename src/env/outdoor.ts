import * as THREE from "three";
import { FLAT } from "./palette";
import { PAINT_GLSL, PAINT_UNIFORMS } from "./cel";
import { type Animated } from "./clock";

/**
 * 窗外的天：渐变天空球 + 几朵漂移的积云。颜色全部来自 FLAT；水彩层关掉（uPaint = 0）时屏幕上读到的正好是色板值，
 * 打开时和室内共用同一张"纸"（PAINT_GLSL / PAINT_UNIFORMS）。
 * 沙滩和海是 Task 6 的事（backdrop.ts 里还是两块平面）。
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
const SKY_GRAIN_K = 1.6;
/** 天空晕染沿渐变挪动的幅度（乘 PAINT.wash）。 */
const SKY_WASH_K = 1.6; // 原 2.0 配 wash 0.7；wash 降到 0.42 后取 1.6，天空晕染的绝对幅度约为原来的一半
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
varying vec3 vDir;
${PAINT_GLSL}
void main() {
	vec3 dir = normalize(vDir);
	float k = pow(clamp(dir.y, 0.0, 1.0), 0.55);
	// 晕染坐标：视线方向的体视投影（保角：处处各向同性，天顶没有接缝，地平线附近也不会被拉成横条），
	// 乘 2 之后一个单位约 1 弧度（屏幕上约 600 像素）；贴在天上而不是屏幕上
	vec2 q = 5.0 * dir.xz / (1.0 + max(dir.y, -0.3));
	// 晕染不是把颜色变暗，而是沿"地平线 → 天顶"的渐变前后挪：同一片天里有的地方蓝得深一点、有的地方浅一点，
	// 颜料洇开的感觉，色相始终在色板的两端之间；地平线上（k = 0）仍然精确是地平线色，和 scene.background 接得上
	k = clamp(k + paintWashM(q, 0.0) * uPaintAmt.x * ${SKY_WASH_K.toFixed(2)} * uPaint, 0.0, 1.0);
	vec3 col = mix(uHorizon, uTop, k) * (1.0 - ${SKY_BIAS.toFixed(2)} * uPaint);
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

// ───────────────────────── 组装 ─────────────────────────

export const SKY_RADIUS = 500;

/** 创建天空球和云，加进场景。update(t) 里按环境时间移动云。 */
export function createOutdoor(scene: THREE.Scene): Animated {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(SKY_RADIUS, 32, 16),
    new THREE.ShaderMaterial({
      name: "sky",
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uHorizon: { value: new THREE.Color(FLAT.skyHorizon) }, uTop: { value: new THREE.Color(FLAT.skyTop) }, ...PAINT_UNIFORMS },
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

  return {
    update(t) {
      for (const { c, mesh } of clouds) mesh.position.x = cloudAt(c, t);
    },
  };
}

/** 参考场景用的空环境：不加任何东西。 */
export const NO_OUTDOOR: Animated = { update() {} };
