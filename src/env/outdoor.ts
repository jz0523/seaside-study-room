import * as THREE from "three";
import { FLAT } from "./palette";
import { PAINT_GLSL, PAINT_PIXEL_ANGLE, PAINT_UNIFORMS } from "./cel";
import { STILL_T, type Animated } from "./clock";
import { LAYOUT, SHORE } from "../layout";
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
 * 布局不是"两排均匀的馒头"，而是参考图 2 的样子：三小群松散的云 + 一朵高耸的积云 + 几朵落单的，高低差很大，大片的空天。
 * 每朵云都按"截图时刻（STILL_T）从出生点看到的平底仰角和 x"手写在表里（CLOUD_GROUPS / CLOUD_LONERS / CLOUD_TOWER），
 * 再反推出锚点 x（让它在 STILL_T 正好漂到表里的位置）和平底高度 y；种子只做小幅抖动，所以换种子构图的骨架不变。
 * 平底仰角分布在 2°–25°：最低的几朵贴着地平线（2° 以下会碰到海），最高的在窗外看不到、露台和第三人称视角里才进画。
 * 漂移会改变仰角（离出生点的距离变了），所以 y 还要保证"漂到云场最远端时仍 ≥ CLOUD_MIN_ELEVATION"。
 */
export const CLOUD_FIELD = { xMin: -260, xMax: 300, count: 14 } as const;
/** 云的最低 / 最高仰角（度，出生点眼高处看平底中心）。 */
export const CLOUD_MIN_ELEVATION = 2;
export const CLOUD_MAX_ELEVATION = 25;
/** 量仰角用的眼高（m）：出生点站姿附近。 */
export const CLOUD_EYE_Y = 1.2;
/** 默认布局的种子。换它等于换所有截图里的云（和 STILL_T 一样是构图的一部分）。 */
export const CLOUD_SEED = 7;
/** 云的形状数：0–3 是大云（含中等的）的形状，4–7 是小云的形状，8 是高耸的积云；全部画在同一张图集里。 */
export const CLOUD_SHAPES = 9;
export const LARGE_SHAPES = 4;
export const TOWER_SHAPE = 8;

export type CloudKind = "large" | "small" | "tower";
/** group：所属的小群序号，落单的和高耸积云是 −1。 */
export type Cloud = { x: number; y: number; z: number; width: number; speed: number; shape: number; kind: CloudKind; group: number };

type Member = { kind: CloudKind; dx: number; e: number; w: number };
/** 三个小群：cx 是群中心在 STILL_T 时的 x；e 是平底仰角（度）；w 是云宽（m）。群里的云共用一个漂速（± 0.02），所以群会一起走。 */
export const CLOUD_GROUPS: { cx: number; speed: number; members: Member[] }[] = [
  {
    cx: -85,
    speed: 0.3,
    members: [
      { kind: "large", dx: 0, e: 6.5, w: 130 },
      { kind: "large", dx: -70, e: 3.9, w: 100 },
      { kind: "small", dx: 60, e: 11.0, w: 50 },
      { kind: "large", dx: -25, e: 16.0, w: 100 },
    ],
  },
  {
    cx: 75,
    speed: 0.42,
    members: [
      { kind: "large", dx: 0, e: 12.5, w: 150 },
      { kind: "small", dx: -65, e: 2.6, w: 70 },
      { kind: "large", dx: 50, e: 17.8, w: 110 },
    ],
  },
  {
    cx: 195,
    speed: 0.36,
    members: [
      { kind: "large", dx: 0, e: 7.8, w: 120 },
      { kind: "small", dx: -55, e: 5.2, w: 50 },
      { kind: "large", dx: 40, e: 14.3, w: 100 },
    ],
  },
];
/** 落单的：x 是 STILL_T 时的位置。 */
export const CLOUD_LONERS: { x: number; speed: number; member: Member }[] = [
  { x: -190, speed: 0.27, member: { kind: "small", dx: 0, e: 19.8, w: 46 } },
  { x: 250, speed: 0.5, member: { kind: "large", dx: 0, e: 22.0, w: 90 } },
  { x: 20, speed: 0.33, member: { kind: "small", dx: 0, e: 24.4, w: 44 } },
];
/** 高耸的积云：云底在 9.3°，内容高度约是普通大云的 2.5 倍（图集格子里它是窄而高的，所以云宽取得大）。 */
export const CLOUD_TOWER = { x: -5, speed: 0.18, e: 9.3, w: 330, z: 345 } as const;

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

const SPAN = CLOUD_FIELD.xMax - CLOUD_FIELD.xMin;
const wrapX = (x: number) => ((((x - CLOUD_FIELD.xMin) % SPAN) + SPAN) % SPAN) + CLOUD_FIELD.xMin;
/** 出生点（x、z 取布局里的 spawn）到云场里 (x, z) 的水平距离。 */
const spawnDist = (x: number, z: number) => Math.hypot(x - LAYOUT.spawn.pos.x, z - LAYOUT.spawn.pos.z);
const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * 同一个种子得到同一批云。返回顺序：z 从远到近（合并网格里后画的盖在先画的上面，所以远的先画）。
 * 形状按 x 顺序在各自的类里轮换，相邻的云不会用同一个形状。
 */
export function cloudLayout(seed: number): Cloud[] {
  const rnd = mulberry32(seed);
  type Draft = { obsX: number; e: number; w: number; z: number; speed: number; kind: CloudKind; group: number };
  const drafts: Draft[] = [];
  const add = (obsX: number, m: Member, speed: number, group: number) => {
    drafts.push({
      obsX: Math.min(CLOUD_FIELD.xMax - 20, Math.max(CLOUD_FIELD.xMin + 20, obsX + (rnd() - 0.5) * 20)),
      e: m.e + (rnd() - 0.5) * 0.3,
      w: m.w * (0.92 + rnd() * 0.16),
      z: 300 + rnd() * 80,
      speed: speed + (rnd() - 0.5) * 0.04,
      kind: m.kind,
      group,
    });
  };
  CLOUD_GROUPS.forEach((g, gi) => g.members.forEach((m) => add(g.cx + m.dx, m, g.speed, gi)));
  for (const l of CLOUD_LONERS) add(l.x, l.member, l.speed, -1);
  const T = CLOUD_TOWER;
  const tower: Draft = { obsX: T.x + (rnd() - 0.5) * 12, e: T.e + (rnd() - 0.5) * 0.4, w: T.w, z: T.z, speed: T.speed, kind: "tower", group: -1 };
  drafts.push(tower);

  // 形状：每个类里按 x 从西到东轮换
  const shapeOf = new Map<Draft, number>();
  for (const [kind, base, count] of [["large", 0, LARGE_SHAPES], ["small", LARGE_SHAPES, CLOUD_SHAPES - 1 - LARGE_SHAPES]] as const) {
    const first = Math.floor(rnd() * count);
    drafts
      .filter((d) => d.kind === kind)
      .sort((a, b) => a.obsX - b.obsX)
      .forEach((d, i) => shapeOf.set(d, base + ((first + i) % count)));
  }
  shapeOf.set(tower, TOWER_SHAPE);

  const far = Math.max(Math.abs(CLOUD_FIELD.xMin - LAYOUT.spawn.pos.x), Math.abs(CLOUD_FIELD.xMax - LAYOUT.spawn.pos.x));
  const out = drafts.map((d): Cloud => {
    // 平底高度：STILL_T 时的仰角正好是 e；再保证漂到云场最远端（离出生点最远）时仍 ≥ CLOUD_MIN_ELEVATION
    const yWant = CLOUD_EYE_Y + Math.tan(rad(d.e)) * spawnDist(d.obsX, d.z);
    const yFloor = CLOUD_EYE_Y + Math.tan(rad(CLOUD_MIN_ELEVATION + 0.05)) * Math.hypot(far, d.z - LAYOUT.spawn.pos.z);
    return {
      x: wrapX(d.obsX - STILL_T * d.speed),
      y: Math.max(yWant, yFloor),
      z: d.z,
      width: d.w,
      speed: d.speed,
      shape: shapeOf.get(d)!,
      kind: d.kind,
      group: d.group,
    };
  });
  return out.sort((a, b) => b.z - a.z);
}

/** 云在环境时间 t 的 x：向东漂，出了云场东边从西边回来。（顶点着色器里是同一个式子。） */
export function cloudAt(c: Cloud, t: number): number {
  return ((c.x - CLOUD_FIELD.xMin + t * c.speed) % SPAN) + CLOUD_FIELD.xMin;
}

// ───────────────────────── 云的形状与图集（纯函数，node 里也能跑） ─────────────────────────

/** 图集里每个格子的像素尺寸；高 / 宽 = CLOUD_ASPECT，所以云的网格高 = 宽 × CLOUD_ASPECT，图集里一个像素在世界里是方的。 */
export const CLOUD_TEX = { w: 768, h: 336 } as const;
export const CLOUD_ASPECT = CLOUD_TEX.h / CLOUD_TEX.w;
/** 图集的排布：列 × 行（形状 s 在第 s % cols 列、第 floor(s / cols) 行；行 0 在图集最下面）。 */
export const CLOUD_ATLAS = { cols: 4, rows: 3 } as const;
/** 云底最低处在格子里的高度（以云宽为单位）：底下留一点空白，边缘永远是透明的。 */
export const CLOUD_BASE_Y = 0.02;
/** 云底的起伏幅度（占云高 top − base 的比例，峰峰值上限）：两个倍频的噪声，不是一条直线。 */
export const CLOUD_BASE_WAVE = 0.5;
/** 外缘的两倍频噪声幅度：占该瓣半径的比例（15–25 %）。 */
export const CLOUD_EDGE_NOISE = 0.2;
/** 三个色调占不透明面积的目标比例（暖白 / 冷白 / 蓝灰）：阈值按每朵云自己的"暗度"分位数定，所以大小云、高低云的三色比例都一样。 */
export const CLOUD_TONE_SHARE = { warm: 0.55, cool: 0.28, shade: 0.17 } as const;

/** 格子坐标：x 以云宽为 1，y 向上、同样的单位（格子的上沿 y = CLOUD_ASPECT）。 */
export type Blob = { cx: number; cy: number; r: number };
export type CloudShape = {
  /** 主瓣：互相重叠的圆，大小差别明显（高耸积云是几层堆起来的）。 */
  blobs: Blob[];
  /** 小凸起：长在主瓣上缘的小圆（花椰菜的小疙瘩），让轮廓不是一串光滑的馒头。 */
  bumps: Blob[];
  /** 云底基准：最底下一排主瓣里最高的那个圆底（max(cy − r)）。云底线在它之上带起伏（见 CLOUD_BASE_WAVE），不是平的。 */
  base: number;
  /** 填缝矩形：下边 = base，上边 = 最底一排里最低的圆心，左右 = 最底一排最左 / 最右圆心。都是从圆推出来的。 */
  rect: { x0: number; x1: number; y0: number; y1: number };
  /** 最底一排的主瓣数（排在 blobs 的最前面）。 */
  ground: number;
  /** 云的最高点（max(cy + r)，含凸起）。 */
  top: number;
};

/**
 * 第 shape 种云。大云（0–3）：5–7 个瓣，中间大两头小，其中一个再放大 35 %，高矮不齐；小云（4–7）：5–6 个较矮的瓣；
 * 8 是高耸的积云：底下一排 4 瓣，往上堆三层越来越窄。
 * 相邻瓣的圆心距 ≤ 1.3 × 较小的半径（互相叠住连成一体，但上缘有明显的凹口）；每个够大的瓣上缘再长 1–2 个小凸起。
 */
export function cloudShape(shape: number): CloudShape {
  const rnd = mulberry32(1000 + shape * 77);
  const tower = shape === TOWER_SHAPE;
  const small = shape >= LARGE_SHAPES && !tower;
  const raw: Blob[] = [];
  let ground = 0;
  if (tower) {
    const rows: [number, number, number][] = [
      [0.0, 0.18, 0.18], [0.3, 0.2, 0.24], [0.62, 0.19, 0.22], [0.9, 0.17, 0.17], // 底排
      [0.28, 0.48, 0.24], [0.56, 0.46, 0.22], // 二层
      [0.36, 0.74, 0.2], [0.56, 0.78, 0.17], // 三层
      [0.45, 0.98, 0.15], // 顶
    ];
    ground = 4;
    for (const [cx, cy, r] of rows) {
      const j = 0.9 + 0.2 * rnd();
      raw.push({ cx: cx + (rnd() - 0.5) * 0.03, cy: cy + (rnd() - 0.5) * 0.03, r: r * j });
    }
  } else {
    const n = small ? 5 + (shape % 2) : 5 + (shape % 3);
    const boost = Math.floor(n * (0.3 + 0.4 * rnd()));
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
    ground = n;
  }
  // 小凸起：主瓣上缘（偏上方的弧上）的小圆，圆心在瓣内 0.8 r 处，凸出瓣外约 0.15–0.35 r
  const rawBumps: Blob[] = [];
  const rMax = Math.max(...raw.map((b) => b.r));
  raw.forEach((b, i) => {
    if (b.r < 0.45 * rMax || (tower && i < ground)) return;
    const k = 2 + Math.floor(rnd() * 2);
    for (let q = 0; q < k; q++) {
      const th = rad(25 + 130 * rnd());
      const br = b.r * (0.38 + 0.17 * rnd());
      rawBumps.push({ cx: b.cx + Math.cos(th) * b.r * 0.8, cy: b.cy + Math.sin(th) * b.r * 0.8, r: br });
    }
  });
  const base0 = Math.max(...raw.slice(0, ground).map((b) => b.cy - b.r));
  const all0 = [...raw, ...rawBumps];
  const left = Math.min(...all0.map((b) => b.cx - b.r));
  const right = Math.max(...all0.map((b) => b.cx + b.r));
  const top0 = Math.max(...all0.map((b) => b.cy + b.r));
  // 归一化：整体缩放并居中，留出边距（再留出外缘噪声的余量），保证格子四边永远是透明的
  const s = Math.min(0.9 / (right - left), (CLOUD_ASPECT - CLOUD_BASE_Y - 0.06) / (top0 - base0));
  const ox = (1 - (right - left) * s) / 2;
  const X = (v: number) => (v - left) * s + ox;
  const Y = (v: number) => (v - base0) * s + CLOUD_BASE_Y;
  const blobs = raw.map((b) => ({ cx: X(b.cx), cy: Y(b.cy), r: b.r * s }));
  const bumps = rawBumps.map((b) => ({ cx: X(b.cx), cy: Y(b.cy), r: b.r * s }));
  const g = blobs.slice(0, ground);
  const base = Math.max(...g.map((b) => b.cy - b.r));
  return {
    blobs,
    bumps,
    base,
    rect: { x0: Math.min(...g.map((b) => b.cx)), x1: Math.max(...g.map((b) => b.cx)), y0: base, y1: Math.min(...g.map((b) => b.cy)) },
    ground,
    top: Math.max(...blobs.map((b) => b.cy + b.r), ...bumps.map((b) => b.cy + b.r)),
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

/** 云底线：这一列（x 以云宽为 1）的云底高度。两个倍频的噪声，峰峰值 ≤ CLOUD_BASE_WAVE × 云高。 */
export function cloudFloor(sh: CloudShape, x: number, seed: number): number {
  const H = sh.top - sh.base;
  // 噪声的横向尺度跟着最底一排的宽度走（高耸积云的底排很窄，按云宽取频率的话整个底排只看到噪声的一小段）
  const xs = x * (0.7 / (sh.rect.x1 - sh.rect.x0));
  return sh.base + H * CLOUD_BASE_WAVE * (0.7 * vnoise(xs * 5.5 + seed, 3.1) + 0.3 * vnoise(xs * 17 + seed * 2, 7.7));
}

const cloudCache = new Map<string, Uint8Array>();

/**
 * 画一朵云的 RGBA 像素（行 0 是格子的最下一行，DataTexture 不翻转）。
 * 外缘：每个瓣的有向距离再加两个倍频的噪声（幅度 CLOUD_EDGE_NOISE × 该瓣半径），所以边缘是毛的；
 * 云底：没有平底，云底线是两个倍频的噪声（cloudFloor）；没有"絮"（细长的水平小椭圆，曾在云底两侧戳出 2–3 像素高的尖刺）。
 * 内部三个色调（FLAT.cloud 暖白 / FLAT.cloudCool 冷白 / FLAT.cloudShade 蓝灰）按噪声摆：
 *   每个像素归属"最靠里的那个圆"，在圆内的位置越低、越靠右（背离太阳的一侧，太阳在屏幕左边）越暗，再加两个倍频的噪声，
 *   所以每个瓣有自己的亮顶暗底，瓣与瓣交界处出现暗缝，而不是整朵云一条暗带。
 * 每个像素的 RGB 都写成色调（包括透明处），所以双线性 / mipmap 采样不会在边缘混进黑边；alpha 有约 1 像素的软边，
 * 着色器里再用 fwidth 做真正的抗锯齿混合。结果按 (shape, w, h) 缓存：调用方不许改它。
 */
export function cloudPixels(shape: number, w: number = CLOUD_TEX.w, h: number = CLOUD_TEX.h): Uint8Array {
  const key = `${shape}:${w}:${h}`;
  const hit = cloudCache.get(key);
  if (hit) return hit;
  const sh = cloudShape(shape);
  const warm = bytes(FLAT.cloud);
  const cool = bytes(FLAT.cloudCool);
  const dim = bytes(FLAT.cloudShade);
  const out = new Uint8Array(w * h * 4);
  const seed = shape * 13.7;
  const px = 1 / w;
  const circles = [...sh.blobs, ...sh.bumps];
  const rMean = sh.blobs.reduce((a, b) => a + b.r, 0) / sh.blobs.length;
  const H = sh.top - sh.base;
  const f1 = 1.3 / rMean; // 噪声倍频：周期约一个瓣半径的 0.8 倍和 0.25 倍
  const f2 = 4.2 / rMean;
  const ghK = shape === TOWER_SHAPE ? 0.7 : 0.2; // 高耸积云由许多小瓣堆成，每个小瓣都有暗底，要靠整体的高度项把上半部提亮
  const dark = new Float32Array(w * h); // 每个像素的"暗度" D（越大越暗）
  const ds: number[] = []; // 不透明像素的 D，用来取分位数
  for (let i = 0; i < w; i++) {
    const x = (i + 0.5) * px;
    const floor = cloudFloor(sh, x, seed);
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * px;
      // 外缘噪声（约 −1..1）
      const nz = (vnoise(x * f1 + seed, y * f1) - 0.5) * 2.2 + (vnoise(x * f2 - seed, y * f2 + seed) - 0.5) * 1.5;
      let d = Math.max(sh.rect.x0 - x, x - sh.rect.x1, y - sh.rect.y1) + CLOUD_EDGE_NOISE * rMean * nz;
      let own = circles[0]!;
      let ownD = Infinity;
      for (const b of circles) {
        const raw = Math.hypot(x - b.cx, y - b.cy) - b.r;
        d = Math.min(d, raw + CLOUD_EDGE_NOISE * b.r * nz);
        if (raw < ownD) {
          ownD = raw;
          own = b;
        }
      }
      // 云底：噪声的云底线以下切掉
      const cover = Math.min(0.5 - d * w * 0.8, 0.5 + (y - floor) * w * 0.8);
      const alpha = Math.max(0, Math.min(1, cover));
      // 暗度：在所属圆里越低越暗、越靠右越暗；再加整朵云的高度项和噪声
      const v = Math.max(-1.6, Math.min(1.6, (y - own.cy) / own.r));
      const u = Math.max(-1, Math.min(1, (x - own.cx) / own.r));
      const gh = Math.max(0, Math.min(1, (y - sh.base) / H));
      const D = -0.42 * v + 0.16 * u + ghK * (0.55 - gh) + 0.5 * (vnoise(x * f1 * 0.8 + 31 + seed, y * f1 * 0.8) - 0.5) + 0.18 * (vnoise(x * f2 * 0.8 + 57, y * f2 * 0.8 + seed) - 0.5);
      dark[j * w + i] = D;
      const o = (j * w + i) * 4;
      out[o + 3] = Math.round(alpha * 255);
      if (alpha >= 0.5) ds.push(D);
    }
  }
  ds.sort((p, q) => p - q);
  const tCool = ds[Math.floor(ds.length * CLOUD_TONE_SHARE.warm)]!;
  const tShade = ds[Math.floor(ds.length * (CLOUD_TONE_SHARE.warm + CLOUD_TONE_SHARE.cool))]!;
  for (let k = 0; k < w * h; k++) {
    const D = dark[k]!;
    const c = D > tShade ? dim : D > tCool ? cool : warm;
    out[k * 4] = c[0];
    out[k * 4 + 1] = c[1];
    out[k * 4 + 2] = c[2];
  }
  cloudCache.set(key, out);
  return out;
}

let atlasCache: Uint8Array | null = null;
/** 整张图集（所有形状拼在一起）的像素；行 0 在最下面。 */
export function cloudAtlasPixels(): Uint8Array {
  if (atlasCache) return atlasCache;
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
  atlasCache = out;
  return out;
}

/**
 * 所有云合并成一个几何（一次绘制）：每朵云 4 个顶点。position 是相对云锚点的偏移（云底基准在 y = 0 之上 CLOUD_BASE_Y 个云宽处的格子下沿）；
 * aAnchor = (x0, 云底高度, z, 漂移速度)，顶点着色器用共享的时间 uniform 算出当前的 x；aShape = 形状序号；uv 是格子内 0..1。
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
      uv.push(u, v);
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
const SKY_WASH_MID = 0.65; // 最低频的一层：原 1.3，减半（实测 40–80 像素的圆斑读成豹纹）
/** 晕染沿方位角横向拉长约 2:1：每圈的格子数（整数，噪声沿方位角周期回绕，所以北边没有接缝）。原来两层在地平线附近各是每弧度约 20 / 32.5 格。 */
const SKY_WASH_CELLS_MID = 63; // 每弧度约 10 格（竖向仍是约 20 格）
const SKY_WASH_CELLS_FINE = 102; // 每弧度约 16 格（竖向约 32.5 格）
const SKY_WASH_FINE = 1.7;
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
// 沿 x 方向周期为 period（整数格）的值噪声：x 是方位角方向，格点序号对 period 取模，所以 ±π 处连续
float skyHashP(vec2 i, float period) { return skyHash(vec2(mod(i.x, period), i.y)); }
float skyNoiseP(vec2 p, float period) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(skyHashP(i, period), skyHashP(i + vec2(1.0, 0.0), period), u.x), mix(skyHashP(i + vec2(0.0, 1.0), period), skyHashP(i + vec2(1.0, 1.0), period), u.x), u.y);
}
void main() {
	vec3 dir = normalize(vDir);
	// 渐变在仰角约 12.7°（dir.y = 0.22）处走完：从窗里能看到的天只到十几度（实测坐在长桌位，窗上沿是仰角 12.8°），原来的 pow(dir.y, 0.55) 在这个范围内 k 到不了 0.5，
	// 天顶的深蓝从来没有上过屏
	float k = ${SKY_K_MAX.toFixed(2)} * pow(clamp(dir.y / 0.22, 0.0, 1.0), 0.85);
	// 晕染坐标：横向是方位角、竖向是体视投影的径向距离（地平线附近竖向每弧度约 5 个单位；天顶没有接缝，因为只用径向距离和周期回绕的方位角）。
	// 横向的格子比竖向宽约一倍，所以晕染读成横向的笔触而不是圆斑；贴在天上而不是屏幕上
	float azim = atan(dir.x, dir.z);
	float rad = 5.0 * length(dir.xz) / (1.0 + max(dir.y, -0.3));
	// 晕染不是把颜色变暗，而是沿"地平线 → 天顶"的渐变前后挪：同一片天里有的地方蓝得深一点、有的地方浅一点，
	// 颜料洇开的感觉，色相始终在色板的两端之间；地平线上（k = 0）仍然精确是地平线色，和 scene.background 接得上。
	// 两个倍频（竖向周期约 35 / 21 像素、横向约两倍宽）的软笔触（水彩的"洇"），没有 20 像素以下的细倍频（那是砂纸感），也没有大尺度的明暗（那像第二层云）
	float skyWash = (skyNoiseP(vec2(azim * ${(SKY_WASH_CELLS_MID / (2 * Math.PI)).toFixed(4)}, rad * 4.0 + 7.0), ${SKY_WASH_CELLS_MID.toFixed(1)}) - 0.5) * ${SKY_WASH_MID.toFixed(2)} + (skyNoiseP(vec2(azim * ${(SKY_WASH_CELLS_FINE / (2 * Math.PI)).toFixed(4)} + 19.0, rad * 6.5 + 19.0), ${SKY_WASH_CELLS_FINE.toFixed(1)}) - 0.5) * ${SKY_WASH_FINE.toFixed(2)};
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
 * 云：一个合并的网格，顶点着色器里按共享时间漂移（x = 锚点 x 在云场里绕回），片元着色器从图集取色。
 * 边缘做真正的抗锯齿混合：图集 alpha 的 0.5 等值线两侧用 fwidth(alpha) 宽的 smoothstep 换成覆盖率，输出 alpha = 覆盖率
 * （材质 transparent、depthWrite = false；云在天空球之后、其余一切之前画——天空球是不透明的先画，云排在透明队列最前，
 * 窗框、窗帘、藤叶等近处的东西靠深度测试挡住云，远海在地平线以下，和云不在屏幕同一处）。
 * 水彩层加纸纹和一点晕染（晕染坐标是格子内的 uv，每朵云各自一份）。uPaint = 0 时内部输出正好是图集里的色板值。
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
	float aaw = max(fwidth(t.a) * 0.75, 0.02);
	float cover = smoothstep(0.5 - aaw, 0.5 + aaw, t.a);
	if (cover < 0.004) discard;
	vec3 outgoingLight = t.rgb;
	float cloudMod = paintWashM(vLocal * vec2(4.0, 1.8), 0.0) * uPaintAmt.x * ${CLOUD_WASH_K.toFixed(1)} + paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
	outgoingLight *= 1.0 - ${CLOUD_BIAS.toFixed(2)} * uPaint;
	cloudMod = min(cloudMod, max(0.0, 0.97 / max(max(outgoingLight.r, outgoingLight.g), max(outgoingLight.b, 0.004)) - 1.0));
	outgoingLight *= 1.0 + cloudMod * uPaint;
	gl_FragColor = vec4(outgoingLight, cover);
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
/** 浪线的空间频率（相位 / qy）：原来 5.2，现在两倍，屏幕上两道浪线相隔约 12 像素；时间项按同样的比例缩放，传播速度不变。 */
const WAVE_FREQ = 10.4;
const STROKE_MIX = 0.7;
/** 深色一笔的段门槛（同一个段噪声的 smoothstep 边）：比白线（0.33–0.58）高，长度约白线的 60 %。 */
const DARK_SEG = [0.5, 0.64] as const;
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
	// 湿沙：水位以上 SHORE_WET_MARGIN 以内（潮水刚退的那一带），边缘跟着扇贝形的水线走；
	// 往干沙一侧是 SHORE_WET_SOFT（约 0.5 m）宽的柔和过渡，不是一条硬线（也就没有 1 像素的台阶）
	float wet = 1.0 - smoothstep(SHORE_WET_MARGIN, SHORE_WET_MARGIN + SHORE_WET_SOFT, shoreFloor(vWorld.xz) - uLevel);
	vec3 col = mix(uDry, uWet, wet);
	float sandMod = (paintWashM(vWorld.xz * 0.6, 0.6 * paintMpp(vWorld, vec3(0.0, 1.0, 0.0))) * uPaintAmt.x + paintGrain(gl_FragCoord.xy) * uPaintAmt.y) * uPaint;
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
uniform vec3 uFoam; uniform vec3 uFoamSoft; uniform vec3 uGlint; uniform vec3 uWet;
uniform float uLevel; uniform float uTime; uniform vec2 uSunXZ; // uSunXZ：指向太阳的水平单位向量
varying vec3 vWorld;
${PAINT_GLSL}
${SHORE_GLSL}
void main() {
	float dist = distance(cameraPosition.xz, vWorld.xz);
	float depth = uLevel - shoreFloor(vWorld.xz);
	// 屏幕导数（fwidth）换成解析的像素足迹：同一机位、同一串 GL 命令，导数的末位会在两次渲染之间抖动，整片海面（浪线的抗锯齿）都依赖它，
	// 门里的帧哈希确定性检查因此随机失败（见 cel.ts 的 paintMpp）。dzPx = 地面上一个像素在 z 方向走多少米（横向足迹 + 沿视线的拉长，两项相加，同 fwidth 的 |ddx| + |ddy|）
	vec3 sv = vWorld - cameraPosition;
	float sd3 = length(sv);
	float shd = max(length(sv.xz), 1e-3);
	float pxLat = sd3 * ${PAINT_PIXEL_ANGLE.toFixed(6)};
	float pxAlong = sd3 * pxLat / max(abs(sv.y), 0.05);
	float dzPx = (pxLat * abs(sv.x) + pxAlong * abs(sv.z)) / shd;
	float dxPx = (pxLat * abs(sv.z) + pxAlong * abs(sv.x)) / shd;
	float fwD = max(${SHORE.slope.toFixed(3)} * 1.3 * dzPx, 0.00001); // 水深沿 z 的坡度 × 像素足迹（1.3：扇贝边的起伏）
	if (depth < -fwD) discard;                                  // 沙面露出水的地方（水线外侧多留约一个像素，用来和湿沙做抗锯齿混合）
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
	float horizon = smoothstep(0.25, 0.7, qy); // 线密度翻倍后，两道线只隔约 12 像素：离地平线 5 像素（qy 0.25）以内整体淡出，免得混叠
	float thick = smoothstep(1.0, 5.0, qy);
	// 沿岸方向的高频起伏叠在相位上：线是弯的，不是尺子线
	float und = (shoreNoise(vec2(qx * 0.22 + 5.0, qy * 0.7 + 2.0)) - 0.5) * 2.0 + (shoreNoise(vec2(qx * 0.7 + 9.0, qy * 1.9)) - 0.5) * 0.8;
	float cyc = (qy * ${WAVE_FREQ.toFixed(1)} - uTime * ${(WAVE_FREQ * 0.096).toFixed(2)} + n * 4.0 + und) / 6.2832;
	float waveId = floor(cyc + 0.5);
	float dc = cyc - waveId;                                    // 到浪峰的周期数，负 = 海一侧
	float dqyPx = 40.0 / max(vWorld.z - 8.0, 3.0) / max(vWorld.z - 8.0, 3.0) * step(3.0, vWorld.z - 8.0) * dzPx; // qy 在一个像素里变多少
	float fw = max(${(WAVE_FREQ * 1.2 / (2 * Math.PI)).toFixed(4)} * dqyPx, 0.0001);   // 一个像素对应的周期数（主项 WAVE_FREQ / 2π × dqy，1.2 倍补上噪声项）
	float dpx = dc / fw;                                        // 到浪峰的像素数（带符号）
	// 线宽（像素）：段（40–150 像素长，边缘由 smoothstep 收尖）× 细变化 × 稀疏（远处有的浪整条不画）× 远近
	float segN = shoreNoise(vec2(qx * 0.16 + waveId * 13.7, waveId * 3.1));
	float seg = smoothstep(0.33, 0.58, segN);
	// 深色一笔只画在白线的一部分上（同一个噪声取更高的门槛，所以它一定落在白线之内，长度约白线的 60 %）
	float segDark = smoothstep(${DARK_SEG[0].toFixed(2)}, ${DARK_SEG[1].toFixed(2)}, segN);
	float fine = shoreNoise(vec2(qx * 0.55 + waveId * 5.3, waveId * 1.7 + 4.0));
	float keep = step(shoreHash(vec2(waveId, 7.0)), mix(0.45, 1.0, thick));
	float wPx = mix(1.4, ${WAVE_MAX_PX.toFixed(1)}, thick) * seg * (0.45 + 0.55 * fine) * keep * horizon;
	// 抗锯齿：覆盖率 = 以浪峰为中心、宽 wPx 像素的盒子与当前像素的重叠；宽度不到 1 像素时整体淡出，所以线是从 0 渐渐长出来的
	float crest = clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx);
	// 紧靠浪峰海一侧的深色一笔：浪峰边缘之后 0.5–5 像素
	// 紧贴白线（没有缝）：从白线海一侧的边缘起，软边渐入、约 3 像素后软边渐出；两头由 segDark 收尖
	float behind = -dpx - wPx * 0.5;
	float dark = smoothstep(-0.5, 0.9, behind) * (1.0 - smoothstep(2.0, 4.5, behind)) * smoothstep(0.0, 2.0, wPx) * segDark;
	col = mix(col, uStroke, dark * ${STROKE_MIX.toFixed(2)});
	col = mix(col, uFoam, crest * 0.9);
	// 水边的沫：两个具名的值，边缘用屏幕空间导数做一像素的软边（不是 step 的台阶）
	// 两条沫带的宽度沿岸被噪声调制：0 到 1.5 倍的原宽（有断口），两条带各用各的噪声；比一个像素还窄时整体淡出
	float foamNS = shoreNoise(vec2(vWorld.x * 0.33 + 7.0, 1.0)) * 0.65 + shoreNoise(vec2(vWorld.x * 0.9 + 2.0, 4.0)) * 0.35;
	float foamNF = shoreNoise(vec2(vWorld.x * 0.45 + 19.0, 9.0)) * 0.7 + shoreNoise(vec2(vWorld.x * 1.1 + 3.0, 2.0)) * 0.3;
	float wSoft = ${FOAM_SOFT_W.toFixed(3)} * 1.5 * smoothstep(0.22, 0.75, foamNS); // 最宽约 1.5 m
	float wFoam = ${FOAM_W.toFixed(3)} * 1.5 * smoothstep(0.3, 0.8, foamNF);       // 最宽约 0.6 m
	col = mix(col, uFoamSoft, (1.0 - smoothstep(wSoft - fwD * 0.5, wSoft + fwD * 0.5, depth)) * clamp(wSoft / fwD, 0.0, 1.0));
	col = mix(col, uFoam, (1.0 - smoothstep(wFoam - fwD * 0.5, wFoam + fwD * 0.5, depth)) * clamp(wFoam / fwD, 0.0, 1.0));
	// 阳光反光：只在朝太阳方向的一条窄带里；每个格子（约 31 × 6.5 像素）里最多一个软边的小椭圆，不是平行四边形，也不是逐像素的雪花
	vec2 toFrag = normalize(vWorld.xz - cameraPosition.xz);
	float path = smoothstep(0.94, 0.995, dot(toFrag, uSunXZ));
	vec2 gc = vec2(qx * 0.5, qy * 3.0 + floor(uTime * 1.5) * 0.37);
	vec2 gi = floor(gc);
	vec2 gf = fract(gc);
	vec2 gcen = vec2(0.32 + 0.36 * shoreHash(gi + 17.3), 0.38 + 0.24 * shoreHash(gi + 41.7));
	float gl = length((gf - gcen) / vec2(0.10 + 0.14 * shoreHash(gi + 7.7), 0.2));
	float gaa = min((0.5 * (abs(vWorld.x - ${SHORE.centerX.toFixed(1)}) * dqyPx + qy * dxPx) / 0.17 + 3.0 * dqyPx / 0.2), 0.6);
	float dab = (1.0 - smoothstep(1.0 - gaa, 1.0 + gaa, gl)) * step(shoreHash(gi), ${GLINT_DENSITY.toFixed(2)} * path);
	float glint = dab * step(26.0, off) * smoothstep(0.14, 0.40, qy) * (1.0 - smoothstep(0.7, 1.4, qy));
	col = mix(col, uGlint, glint);
	// 纸纹：白沫和反光的通道离 255 只有几级，纸纹在它们上面只许往暗处调（和 cel 材质同一个上限 0.97）
	float seaMod = min(paintGrain(gl_FragCoord.xy) * uPaintAmt.y * uPaint, max(0.0, 0.97 / max(max(col.r, col.g), max(col.b, 0.004)) - 1.0));
	// 水线的抗锯齿：水线两侧各约半个像素，从海混到下面的湿沙（和沙着色器同一个颜色、同一层纸）；海面本身只留到水线外侧一个像素
	float sandMod = (paintWashM(vWorld.xz * 0.6, 0.6 * paintMpp(vWorld, vec3(0.0, 1.0, 0.0))) * uPaintAmt.x + paintGrain(gl_FragCoord.xy) * uPaintAmt.y) * uPaint;
	sandMod = min(sandMod, max(0.0, 0.97 / max(max(uWet.r, uWet.g), max(uWet.b, 0.004)) - 1.0));
	gl_FragColor = vec4(mix(uWet * (1.0 + sandMod), col * (1.0 + seaMod), smoothstep(-fwD * 0.5, fwD * 0.5, depth)), 1.0);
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
      uWet: { value: new THREE.Color(FLAT.sandWet) },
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
    transparent: true, // 边缘抗锯齿混合；depthWrite 关掉，云之间的先后由合并网格里的顺序（远的先画）决定
    depthWrite: false,
    uniforms: { map: { value: cloudAtlasTexture() }, uTime: cloudTime, ...PAINT_UNIFORMS },
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
  });
  const clouds = new THREE.Mesh(cloudGeometry(cloudLayout(CLOUD_SEED)), cloudMat);
  clouds.name = "clouds";
  clouds.renderOrder = -1; // 透明队列里最先画（天空球在不透明队列里更早）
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
