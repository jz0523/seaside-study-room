import * as THREE from "three";
import { FLAT } from "./palette";
import { PAINT_GLSL, PAINT_PIXEL_ANGLE, PAINT_UNIFORMS } from "./cel";
import { STILL_T, type Animated } from "./clock";
import { LAYOUT, SHORE } from "../layout";
import { SCALLOP, SEA_FAR, SEA_LEVEL, SHORE_GLSL, beachHeight, washAt } from "./shore";
import { sunDir } from "./sun";
import { RENDER_ORDER, deferToTier } from "./renderOrder";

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
/** 顶缘（鼓包的上弧）的毛边幅度：占平均瓣半径的比例。只是细碎的起伏，轮廓仍然是一串圆弧（第 3 轮评审：原来 0.2 的两层噪声把轮廓撕成"剪纸"）。 */
export const CLOUD_EDGE_NOISE = 0.12;
/** 云底线上的细碎起伏幅度：占平均瓣半径的比例，必须 ≤ CLOUD_EDGE_NOISE 的三分之一（平而软的底，没有细碎的毛刺；取四分之一留余量）。 */
export const CLOUD_BOTTOM_WAVE = CLOUD_EDGE_NOISE / 4;
/**
 * 云底的宽缓起伏（第 6 轮验收后）：云底不再是尺子线，而是一道缓缓的"湾"：峰峰值 = CLOUD_BASE_SWELL × 云高（目标 15–25 %；实测峰峰值是它的 0.8–1 倍），
 * 是一只宽缓的"碗"（cloudSwell）：最低点在云宽的 34–66 % 处（随形状变，每朵云不同），往两端单调抬高；半个波长 ≥ 一半云宽，远大于 1/3 云宽（宽缓的起伏，不是细碎的毛边，更没有朝下的尖，
 * 壁脚也没有朝下的 V）。只往上抬：最低处就是 base，其余地方云底被切得更高。碗心的位置各不相同，所以五六朵云的底不再互相平行。
 */
export const CLOUD_BASE_SWELL = 0.24;
export const CLOUD_SWELL_CENTER = [0.34, 0.66] as const;
/** 云底最下面这一段（占本列云高的比例）向天空淡出：不透明度从 1 降到 CLOUD_BASE_FADE_TO；再往下是几缕更淡（≤ 0.4）的水平碎絮。 */
export const CLOUD_BASE_FADE = 0.2;
export const CLOUD_BASE_FADE_TO = 0.55;
export const CLOUD_SHRED_ALPHA = 0.44;
/** 云身里的蓝灰色块（FLAT.cloudShape）：每朵 2–3 块，软边，不碰云的外缘。峰值浓度。 */
export const CLOUD_SHADE_PEAK = 0.9;
/** 色块椭圆（放大 SHADE_FIT 倍）离云体外缘的最小距离（格子单位）；图集里蓝灰通道在云体深度 0.02 以内为 0，所以色块的软边不会漏到云外。 */
export const SHADE_MARGIN = 0.025;
export const SHADE_FIT = 1.15;
/** 实际用的外缘距离：窄的云（高耸积云的瓣小）按平均瓣半径缩小，免得放不下。 */
export const shadeMargin = (rMean: number) => Math.min(SHADE_MARGIN, 0.3 * rMean);
/** 面积小于云总面积这个比例的连通块一律抹掉（云旁边飘着的小圆点）。 */
export const CLOUD_ISLAND_MIN = 0.03;
/**
 * 色调随"云体内的相对高度 h"走（h = 该列从云底到云顶的 0–1，再加一点噪声）：上半部（h > 0.46）是纯暖白；冷白只在 h < 0.46 之下渐入、到 0.2 满；
 * 蓝灰只在最底下 17 % 里渐入、到云底满。贴图里存的是连续的"阴影量"a（0 = 暖白、0.5 = 冷白、1 = 蓝灰），着色器里再三段混色。
 * 另外每个瓣自己的下缘（瓣与瓣之间的凹缝）带一层冷白（最多到 0.5），只在 h < 0.66 起渐入、0.42 以下满。
 */
export const CLOUD_TONE = { coolFrom: 0.46, coolFull: 0.2, shadeFrom: 0.17, creaseFrom: 0.66, creaseFull: 0.42 } as const;
/** 瓣与瓣之间凹缝的冷白：沿主瓣下缘的一圈，半宽（云宽为 1）和强度（阴影量）。 */
export const CLOUD_CREASE_W = 0.03;
export const CLOUD_CREASE_K = 0.5;
/** 阴影量场的模糊半径（像素，三次盒式模糊，σ ≈ 14 像素）：色调之间的交界至少约 36 像素宽（图集 768 像素对一朵约 150 像素宽的大云，屏幕上约 4 像素；斜坡本身另有 25–60 像素）。 */
export const CLOUD_TONE_BLUR = 13;

/** 格子坐标：x 以云宽为 1，y 向上、同样的单位（格子的上沿 y = CLOUD_ASPECT）。 */
export type Blob = { cx: number; cy: number; r: number };
export type CloudShape = {
  /** 主瓣：互相重叠的圆，大小差别明显（高耸积云是几层堆起来的）。 */
  blobs: Blob[];
  /** 小凸起：长在主瓣上缘的小圆（花椰菜的小疙瘩），让轮廓不是一串光滑的馒头。 */
  bumps: Blob[];
  /** 云底基准：最底下一排主瓣里最高的那个圆底（max(cy − r)）。云底线在它上下带一点软起伏（见 CLOUD_BOTTOM_WAVE），不是尺子线。 */
  base: number;
  /** 填缝矩形：下边 = base，上边 = 最底一排里最低的圆心，左右 = 最底一排最左 / 最右圆心。都是从圆推出来的。 */
  rect: { x0: number; x1: number; y0: number; y1: number };
  /** 最底一排的主瓣数（排在 blobs 的最前面）。 */
  ground: number;
  /** 云的最高点（max(cy + r)，含凸起）。 */
  top: number;
  /** 云的左右边界（所有圆的 cx ∓ r 的极值）：云底起伏的波长按它算。 */
  left: number;
  right: number;
  /** 云身里的蓝灰色块（椭圆，格子坐标）：2–3 块，放在瓣的下方和瓣与瓣之间，离云底的淡出带和云顶都有距离。 */
  shades: { cx: number; cy: number; rx: number; ry: number }[];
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
  const top = Math.max(...blobs.map((b) => b.cy + b.r), ...bumps.map((b) => b.cy + b.r));
  // 蓝灰色块：放在相邻两瓣之间（两圆重叠的透镜处）或某一瓣的下方；高低错开，不排成一对。每块必须整个落在云体里（椭圆放大 SHADE_FIT 倍的 16 个边界点都在某个主瓣或填缝矩形里、
  // 离外缘 ≥ SHADE_MARGIN），下沿在云底起伏的最高点和淡出带之上（base + (CLOUD_BASE_SWELL + 0.05) × 云高），互相不重叠；放不下就缩小（0.85、0.7、0.55 倍）。
  const rect = { x0: Math.min(...g.map((b) => b.cx)), x1: Math.max(...g.map((b) => b.cx)), y0: base, y1: Math.min(...g.map((b) => b.cy)) };
  const H = top - base;
  const rMeanS = blobs.reduce((p, b) => p + b.r, 0) / blobs.length;
  const margin = shadeMargin(rMeanS);
  const inBody = (x: number, y: number, m: number) =>
    blobs.some((b) => Math.hypot(x - b.cx, y - b.cy) < b.r - m) || (x > rect.x0 + m && x < rect.x1 - m && y > base + m && y < rect.y1 - m);
  const spots: number[] = []; // 候选的横向位置：重叠的两瓣连线的中点、每一瓣的圆心
  for (let i = 0; i < blobs.length; i++) {
    spots.push(blobs[i]!.cx);
    for (let j = i + 1; j < blobs.length; j++) if (Math.hypot(blobs[i]!.cx - blobs[j]!.cx, blobs[i]!.cy - blobs[j]!.cy) < blobs[i]!.r + blobs[j]!.r) spots.push((blobs[i]!.cx + blobs[j]!.cx) / 2);
  }
  const nShade = 2 + (shape % 2);
  const leftS = Math.min(...[...blobs, ...bumps].map((b) => b.cx - b.r));
  const rightS = Math.max(...[...blobs, ...bumps].map((b) => b.cx + b.r));
  const shades: CloudShape["shades"] = [];
  for (let k = 0; k < nShade; k++) {
    const even = k % 2 === 0;
    const rx0 = rMeanS * (tower ? 1.4 : 1) * (even ? 1.25 + 0.25 * rnd() : 0.85 + 0.25 * rnd()); // 高耸积云的瓣小、云体窄，色块放大 1.4 倍才读得出来
    const ry0 = rMeanS * (tower ? 1.4 : 1) * (even ? 0.3 + 0.06 * rnd() : 0.24 + 0.05 * rnd()); // 横向拉长的软斑，读成瓣底的阴影，不是一对圆眼睛
    const target = leftS + ((k + 0.5) / nShade) * (rightS - leftS);
    const order = [...spots].sort((p, q) => Math.abs(p - target) - Math.abs(q - target));
    let placed = false;
    for (const cx of order) {
      for (const f of [1, 0.85, 0.7, 0.55]) {
        for (const frac of even ? [0.38, 0.44, 0.5, 0.56] : [0.6, 0.54, 0.66, 0.48]) {
          if (placed) break;
          const e = { cx, cy: base + frac * H, rx: rx0 * f, ry: ry0 * f };
          if (e.cy - SHADE_FIT * e.ry < base + (CLOUD_BASE_SWELL + 0.05) * H) continue;
          let ok = true;
          for (let q = 0; q < 16 && ok; q++) ok = inBody(e.cx + Math.cos((q * Math.PI) / 8) * SHADE_FIT * e.rx, e.cy + Math.sin((q * Math.PI) / 8) * SHADE_FIT * e.ry, margin);
          if (ok) ok = shades.every((o) => Math.abs(o.cx - e.cx) >= 1.1 * (o.rx + e.rx) || Math.abs(o.cy - e.cy) >= 1.1 * (o.ry + e.ry));
          if (ok) {
            shades.push(e);
            placed = true;
          }
        }
      }
      if (placed) break;
    }
  }
  return {
    blobs,
    bumps,
    base,
    left: Math.min(...[...blobs, ...bumps].map((b) => b.cx - b.r)),
    right: Math.max(...[...blobs, ...bumps].map((b) => b.cx + b.r)),
    shades,
    rect,
    ground,
    top,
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
 * 云底的宽缓起伏：一只碗，最低点在云宽（left … right）的 34–66 % 处（由 seed 定）。
 * 值域 0 … CLOUD_BASE_SWELL × 云高（单位同格子坐标）；0 在最低处（base），所以云底只往上抬，远的那一端正好是上限。
 */
export function cloudSwell(sh: CloudShape, x: number, seed: number): number {
  const u = (x - sh.left) / (sh.right - sh.left);
  const c = CLOUD_SWELL_CENTER[0] + (CLOUD_SWELL_CENTER[1] - CLOUD_SWELL_CENTER[0]) * ((((seed * 0.6180339) % 1) + 1) % 1);
  // 一只"碗"：最低点在 c（0），往两端单调抬高（1.5 次幂：碗底不是一段平的），远的那一端正好是 1；两端从瓣的侧壁往里都是下降的，壁脚不会出现朝下的"V"
  return CLOUD_BASE_SWELL * (sh.top - sh.base) * Math.pow(Math.min(1, Math.abs(u - c) / Math.max(c, 1 - c)), 1.5);
}

/**
 * 云底线：这一列（x 以云宽为 1）的云底高度 = base + 宽缓的起伏（cloudSwell）+ 细碎的软起伏（base 上下各 CLOUD_BOTTOM_WAVE × 平均瓣半径，两个倍频，波长约云底宽的 1/3 和 1/7）。
 */
export function cloudFloor(sh: CloudShape, x: number, seed: number): number {
  const rMean = sh.blobs.reduce((a, b) => a + b.r, 0) / sh.blobs.length;
  // 噪声的横向尺度跟着最底一排的宽度走（高耸积云的底排很窄，按云宽取频率的话整个底排只看到噪声的一小段）
  const xs = x * (0.7 / (sh.rect.x1 - sh.rect.x0));
  const n = 0.65 * vnoise(xs * 3 + seed, 3.1) + 0.35 * vnoise(xs * 7 + seed * 2, 7.7); // 0..1
  return sh.base + cloudSwell(sh, x, seed) + rMean * CLOUD_BOTTOM_WAVE * (2 * n - 1);
}

const cloudCache = new Map<string, Uint8Array>();

const smooth01 = (e0: number, e1: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** 三次盒式模糊（水平、竖直各三遍，边缘取最近值），原地。 */
function blurField(a: Float32Array, w: number, h: number, r: number): void {
  const tmp = new Float32Array(Math.max(w, h));
  const line = (get: (k: number) => number, set: (k: number, v: number) => void, n: number) => {
    for (let pass = 0; pass < 3; pass++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += get(Math.max(0, Math.min(n - 1, k)));
      for (let k = 0; k < n; k++) {
        tmp[k] = sum / (2 * r + 1);
        sum += get(Math.min(n - 1, k + r + 1)) - get(Math.max(0, k - r));
      }
      for (let k = 0; k < n; k++) set(k, tmp[k]!);
    }
  };
  for (let j = 0; j < h; j++) line((k) => a[j * w + k]!, (k, v) => void (a[j * w + k] = v), w);
  for (let i = 0; i < w; i++) line((k) => a[k * w + i]!, (k, v) => void (a[k * w + i] = v), h);
}

/**
 * 画一朵云的 RGBA 像素（行 0 是格子的最下一行，DataTexture 不翻转）。
 * R 通道 = 阴影量 a（0 暖白 … 0.5 冷白 … 1 蓝灰，连续值，不是色调序号；B 同 R）；G 通道 = 云身里蓝灰色块的浓度（0 … CLOUD_SHADE_PEAK，着色器里向 FLAT.cloudShape 混）；A 通道 = 形状覆盖率。颜色在着色器里按 a 三段混色（uPaint = 0 时 a = 0 的像素正好是 FLAT.cloud）。
 * 形状（第 3 轮评审后）：
 *   顶缘 = 圆弧的并集（每个瓣和小凸起一个圆），只加细碎的毛边（CLOUD_EDGE_NOISE × 平均瓣半径，周期约 0.45 / 0.18 个瓣半径的两个倍频）；
 *   底缘 = 云底线（cloudFloor：宽缓的起伏 + 细碎的软起伏）以下切掉，与圆弧并集做平滑相交（圆角 0.015 个云宽），所以没有朝下的尖角和尾巴；
 *   云底最下面 CLOUD_BASE_FADE（本列云高的 20 %）向天空淡出（不透明度 1 → CLOUD_BASE_FADE_TO），云底线以下再拖几缕更淡的水平碎絮（≤ CLOUD_SHRED_ALPHA，碎絮不进"≥ 0.5 才算云"的掩码）；
 *   云身里 2–3 块蓝灰色块（cloudShape().shades，椭圆加不规则的边，软边，离外缘有距离）写进 G 通道；
 *   面积 < CLOUD_ISLAND_MIN 的连通块抹掉（云旁边的小圆点）。
 * 阴影量 = 按"云体相对高度 h"定的三段色调（CLOUD_TONE）+ 每个瓣下缘与瓣间凹缝的冷白，再整体模糊（CLOUD_TONE_BLUR），所以色调之间是软渐变；
 * 阴影量在透明处也有值（用最近一列的云顶 / 云底外推），双线性 / mipmap 采样不会在边缘混进异色。
 * alpha 的软边约 2 个像素：着色器直接把 alpha 当覆盖率混合（mipmap 过滤后就是真实的面积覆盖率），不用屏幕导数。结果按 (shape, w, h) 缓存：调用方不许改它。
 */
export function cloudPixels(shape: number, w: number = CLOUD_TEX.w, h: number = CLOUD_TEX.h): Uint8Array {
  const key = `${shape}:${w}:${h}`;
  const hit = cloudCache.get(key);
  if (hit) return hit;
  const sh = cloudShape(shape);
  const out = new Uint8Array(w * h * 4);
  const seed = shape * 13.7;
  const px = 1 / w;
  const circles = [...sh.blobs, ...sh.bumps];
  const rMean = sh.blobs.reduce((a, b) => a + b.r, 0) / sh.blobs.length;
  const f1 = 2.2 / rMean; // 毛边的两个倍频：周期约 0.45 / 0.18 个瓣半径
  const f2 = 5.5 / rMean;
  const amp = CLOUD_EDGE_NOISE * rMean;
  const round = 0.015;
  const alpha = new Float32Array(w * h);
  const sdf = new Float32Array(w * h); // 带噪声的有向距离（负 = 云内）
  for (let i = 0; i < w; i++) {
    const x = (i + 0.5) * px;
    const floor = cloudFloor(sh, x, seed);
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * px;
      const nz = 0.65 * 2 * (vnoise(x * f1 + seed, y * f1) - 0.5) + 0.35 * 2 * (vnoise(x * f2 - seed, y * f2 + seed) - 0.5); // −1..1
      let d = Math.max(sh.rect.x0 - x, x - sh.rect.x1, y - sh.rect.y1);
      for (const b of circles) d = Math.min(d, Math.sqrt((x - b.cx) * (x - b.cx) + (y - b.cy) * (y - b.cy)) - b.r); // Math.hypot 比 sqrt 慢得多：启动时要算 9 张图
      d += amp * nz;
      // 与云底线平滑相交：smax(d, floor − y)，圆角 round
      const dFloor = floor - y;
      const dd = 0.5 * (d + dFloor + Math.sqrt((d - dFloor) * (d - dFloor) + round * round));
      sdf[j * w + i] = dd;
      alpha[j * w + i] = Math.max(0, Math.min(1, 0.5 - dd * w * 0.5));
    }
  }
  // 连通块：面积 < CLOUD_ISLAND_MIN × 总面积的抹掉（含它周围 2 像素内的软边）
  const label = new Int32Array(w * h);
  const areas: number[] = [0];
  const stack: number[] = [];
  for (let k = 0; k < w * h; k++) {
    if (label[k] || alpha[k]! < 0.5) continue;
    const id = areas.length;
    areas.push(0);
    label[k] = id;
    stack.push(k);
    while (stack.length) {
      const q = stack.pop()!;
      areas[id]!++;
      const x = q % w;
      const y = (q - x) / w;
      const visit = (r: number) => {
        if (!label[r] && alpha[r]! >= 0.5) {
          label[r] = id;
          stack.push(r);
        }
      };
      if (x > 0) visit(q - 1);
      if (x < w - 1) visit(q + 1);
      if (y > 0) visit(q - w);
      if (y < h - 1) visit(q + w);
    }
  }
  const total = areas.reduce((a, v) => a + v, 0);
  const drop = areas.map((a, id) => id > 0 && a < CLOUD_ISLAND_MIN * total);
  if (drop.some(Boolean)) {
    for (let k = 0; k < w * h; k++) {
      if (alpha[k]! <= 0) continue;
      const x = k % w;
      const y = (k - x) / w;
      let keep = false;
      let dropped = false;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const l = label[yy * w + xx]!;
          if (l) {
            if (drop[l]) dropped = true;
            else keep = true;
          }
        }
      if (dropped && !keep) alpha[k] = 0;
    }
  }
  // 每列的云底 / 云顶行（保留下来的不透明像素）；空列用最近的有云的列外推，再平滑
  const top = new Float32Array(w).fill(-1);
  const bot = new Float32Array(w).fill(-1);
  for (let i = 0; i < w; i++)
    for (let j = 0; j < h; j++)
      if (alpha[j * w + i]! >= 0.5) {
        if (bot[i]! < 0) bot[i] = j;
        top[i] = j;
      }
  const present = Array.from(bot, (v) => v >= 0); // 本列有云（外推之前）
  for (let i = 1; i < w; i++)
    if (bot[i]! < 0 && bot[i - 1]! >= 0) {
      bot[i] = bot[i - 1]!;
      top[i] = top[i - 1]!;
    }
  for (let i = w - 2; i >= 0; i--)
    if (bot[i]! < 0 && bot[i + 1]! >= 0) {
      bot[i] = bot[i + 1]!;
      top[i] = top[i + 1]!;
    }
  const smoothCols = (a: Float32Array, r: number) => {
    const o = new Float32Array(w);
    for (let i = 0; i < w; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[Math.max(0, Math.min(w - 1, i + k))]!;
      o[i] = s / (2 * r + 1);
    }
    return o;
  };
  const topS = smoothCols(top, 10);
  const botS = smoothCols(bot, 10);
  const field = new Float32Array(w * h);
  const tau = 0.35 * rMean;
  const fb = 3.5 / rMean;
  for (let i = 0; i < w; i++) {
    const x = (i + 0.5) * px;
    const colH = Math.max(topS[i]! - botS[i]! + 1, 8);
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * px;
      const hn = (j + 0.5 - botS[i]!) / colH + 0.06 * 2 * (vnoise(x * fb + seed * 3, y * fb + 5.5) - 0.5);
      const coolH = 0.5 * smooth01(CLOUD_TONE.coolFrom, CLOUD_TONE.coolFull, hn);
      const shadeH = 0.5 * smooth01(CLOUD_TONE.shadeFrom, 0, hn);
      const gate = smooth01(CLOUD_TONE.creaseFrom, CLOUD_TONE.creaseFull, hn);
      let crease = 0;
      if (gate > 0 && sdf[j * w + i]! < 0.03) {
        // 每个瓣自己的"下缘"：softmax 权重（越靠瓣深处权重越大）平均各圆的受光，圆与圆之间没有硬缝
        let sw = 0;
        let sl = 0;
        let ring = 0; // 主瓣自己的下缘那一圈：落在别的瓣里面的那一段，就是瓣与瓣之间的凹缝
        for (const b of circles) {
          const raw = Math.sqrt((x - b.cx) * (x - b.cx) + (y - b.cy) * (y - b.cy)) - b.r;
          const wgt = Math.exp(-raw / tau);
          const v = Math.max(-1.5, Math.min(1.5, (y - b.cy) / b.r));
          sw += wgt;
          sl += wgt * smooth01(0.3, -0.7, v);
          if (b.r > 0.6 * rMean) ring = Math.max(ring, Math.exp(-((raw / CLOUD_CREASE_W) ** 2)) * smooth01(0.4, -0.2, v));
        }
        crease = Math.min(0.5, (0.9 * (sl / sw) + CLOUD_CREASE_K * ring) * gate);
      }
      field[j * w + i] = Math.min(0.5, coolH + crease) + shadeH;
    }
  }
  blurField(field, w, h, CLOUD_TONE_BLUR);
  // 云身里的蓝灰色块（G 通道）：椭圆（边界加不规则的扰动）× 云内部深度的淡入，再模糊出软边
  const mg = shadeMargin(rMean);
  const shadeAmt = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) * px;
    for (let i = 0; i < w; i++) {
      const dIn = -sdf[j * w + i]!;
      if (dIn <= 0.8 * mg) continue;
      const x = (i + 0.5) * px;
      let v = 0;
      for (const e of sh.shades) {
        const q = Math.sqrt(((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2) + 0.28 * (vnoise(x * 14 + seed, y * 14 + 3.3) - 0.5);
        v = Math.max(v, smooth01(1.0, 0.45, q));
      }
      shadeAmt[j * w + i] = v * smooth01(0.8 * mg, 2 * mg, dIn);
    }
  }
  blurField(shadeAmt, w, h, 5);
  // 最终覆盖率：云体的最下面一段淡出；云底线以下的水平碎絮（只在没有云体的地方，≤ CLOUD_SHRED_ALPHA）
  const shred = (i: number, j: number): number => {
    if (!present[i]) return 0;
    const dy = (botS[i]! - (j + 0.5)) * px; // 在云底线以下多深（格子单位）
    const y = (j + 0.5) * px;
    if (dy < -0.004 || y < 0.006) return 0;
    const depth = 0.034;
    const row = Math.floor(j / 7);
    const rh = hash2(row * 7 + 3, Math.round(seed * 10));
    const seg = smooth01(0.5, 0.62, vnoise(((i + 0.5) * px) * 9 + rh * 30, row * 1.3 + seed));
    const wob = (vnoise(((i + 0.5) * px) * 6 + rh * 11, row * 0.7) - 0.5) * 2.4;
    const prof = smooth01(2.3, 0.9, Math.abs((j % 7) - 3 - wob));
    return CLOUD_SHRED_ALPHA * seg * prof * smooth01(depth, 0, Math.max(0, dy)) * smooth01(-0.004, 0.004, dy);
  };
  for (let k = 0; k < w * h; k++) {
    const i = k % w;
    const j = (k - i) / w;
    const a = Math.round(Math.max(0, Math.min(1, field[k]!)) * 255);
    out[k * 4] = a;
    out[k * 4 + 1] = Math.round(Math.max(0, Math.min(1, shadeAmt[k]! * CLOUD_SHADE_PEAK)) * 255);
    out[k * 4 + 2] = a;
    const colH = Math.max(topS[i]! - botS[i]! + 1, 8);
    const fade = CLOUD_BASE_FADE_TO + (1 - CLOUD_BASE_FADE_TO) * smooth01(0, CLOUD_BASE_FADE, (j + 0.5 - botS[i]!) / colH);
    const body = alpha[k]! * fade;
    out[k * 4 + 3] = Math.round(Math.max(body, alpha[k]! < 0.5 ? shred(i, j) : 0) * 255);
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
/** 阴影量 a 上的纸纹抖动幅度（乘 paintGrain，约 ±0.4）和晕染幅度（乘 paintWashM，约 ±0.5）：交界处出现颗粒和不规则的洇边。 */
const CLOUD_TONE_DITHER = 0.2;
const CLOUD_TONE_WASH = 0.3;

/**
 * 天空球在不透明队列的最后画（RENDER_ORDER.sky）：被建筑、家具、海和沙盖住的天空不再着色。
 * 深度压到远平面（z = w，透视除法后正好是 1）：LEQUAL 下只在深度缓冲还是清屏值的取样点通过，也就是"前面什么都没画"的地方——
 * 和原来"最先画、不写深度、后画的一律盖住它"留下的是同一批取样点。不压的话球面在 500 m 处，会盖住 500 m 以外的远海（实测海天线上差 11–58 个像素）。
 * 只改 z：x、y、w 不变，所以光栅化覆盖的取样点和 vDir 的透视插值都不变。
 */
export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	gl_Position.z = gl_Position.w;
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
 * 云：一个合并的网格，顶点着色器里按共享时间漂移（x = 锚点 x 在云场里绕回），片元着色器从图集取阴影量和覆盖率，按阴影量在三个色板色（uWarm / uCool / uShade）之间混色。
 * 边缘做真正的抗锯齿混合：图集 alpha 本身就是覆盖率（软边约 2 像素，mipmap 过滤后是面积覆盖率，不用屏幕导数），输出 alpha = 覆盖率
 * （材质 transparent、depthWrite = false；云排在透明队列最前，不透明队列——天空球是其中最后一个、不写深度——在它之前已经画完，
 * 窗框、窗帘、藤叶等近处的东西靠深度测试挡住云，远海在地平线以下，和云不在屏幕同一处）。
 * 水彩层加纸纹和一点晕染（晕染坐标是格子内的 uv，每朵云各自一份）。uPaint = 0 时阴影量为 0 的像素输出正好是色板值 FLAT.cloud。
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
uniform vec3 uWarm;
uniform vec3 uCool;
uniform vec3 uShade;
uniform vec3 uShape;
varying vec2 vAtlas;
varying vec2 vLocal;
${PAINT_GLSL}
void main() {
	vec4 t = texture2D(map, vAtlas);
	// 覆盖率就是图集的 alpha（软边约 2 像素，mipmap 过滤后是真实的面积覆盖率）：不用屏幕导数
	float cover = t.a;
	if (cover < 0.004) discard;
	float wash = paintWashM(vLocal * vec2(4.0, 1.8), 0.0);
	// 图集的 R 通道是连续的"阴影量" a（0 暖白、0.5 冷白、1 蓝灰）。纸纹和晕染给 a 加一点抖动（交界处的颗粒打散过渡，晕开的水彩感）；
	// 纯暖白处（a = 0）不扰动，也不乘 uPaint 以外的任何东西，所以 uPaint = 0 时那里正好是色板的 FLAT.cloud
	float live = smoothstep(0.0, 0.06, t.r) * uPaint;
	float a = clamp(t.r + (paintGrain(gl_FragCoord.xy) * ${CLOUD_TONE_DITHER.toFixed(2)} + wash * ${CLOUD_TONE_WASH.toFixed(2)}) * live, 0.0, 1.0);
	vec3 outgoingLight = mix(mix(uWarm, uCool, min(a * 2.0, 1.0)), uShade, max(a * 2.0 - 1.0, 0.0));
	// 云身里的蓝灰色块（图集 G 通道的浓度）：t.g = 0 的地方一位不差
	outgoingLight = mix(outgoingLight, uShape, t.g);
	float cloudMod = wash * uPaintAmt.x * ${CLOUD_WASH_K.toFixed(1)} + paintGrain(gl_FragCoord.xy) * uPaintAmt.y;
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
  tex.colorSpace = THREE.NoColorSpace; // R 是阴影量、A 是覆盖率，都是数据，不是颜色
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}


// ───────────────────────── 沙滩与海 ─────────────────────────

/** 沙和海在 x 方向的半宽（m）；都铺到 z = SEA_END（最远的角必须在相机的远平面 CAMERA_FAR 以内并留出余量，renderOrder.test.ts 核对；地平线以下的天空球是远海色，接缝看不出）。 */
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


/** 反光场中心的方位角（弧度，从 +z 向 +x 量）：太阳方位角 × SEA_FAR.sparkAzK。 */
export const SPARK_AZ = (() => {
  const d = sunDir();
  return SEA_FAR.sparkAzK * Math.atan2(d.x, d.z);
})();
const PIXA = PAINT_PIXEL_ANGLE.toFixed(6);
const g = (v: number) => v.toFixed(3);
/**
 * 远海的内容（SEA_FAR 的说明在 shore.ts）。全部在视角空间里解析地算（俯角 fsDeg、离地平线的像素数 fsY、方位角换成的横向像素数 fsX，
 * 都以 720 p 的像素计）：不用屏幕导数，边缘靠"盒子与像素的重叠"做覆盖率；水平行永远水平。
 * 顺序：地平线暗带 → 色调带 → 涟漪短线（浅 / 深各一半，比周围亮 / 暗约 15 级）→ 反光点（太阳方向一小片，短而稀的 4–10 px 短划，不是逐像素噪点）。
 */
export const SEA_FAR_GLSL = /* glsl */ `
	float fsTan = max(cameraPosition.y - vWorld.y, 0.0) / shd;
	float fsDeg = fsTan * 57.29578;
	float fsY = fsTan / ${PIXA};
	float fsX = atan(sv.x, sv.z) / ${PIXA};
	float farW = smoothstep(${g(SEA_FAR.fadeOff[0])}, ${g(SEA_FAR.fadeOff[1])}, off);
	// 地平线下的暗带：整体往深蓝混 horizonMix，到 horizonDeg[1] 渐渐收掉；下沿有一点横向的起伏
	float fsWob0 = (shoreNoise(vec2(fsX / 190.0 + 3.1, 1.3)) - 0.5) * 0.1;
	col = mix(col, uDeep, ${g(SEA_FAR.horizonMix)} * (1.0 - smoothstep(${g(SEA_FAR.horizonDeg[0])}, ${g(SEA_FAR.horizonDeg[1])}, fsDeg + fsWob0)) * farW);
	${SEA_FAR.bands
    .map((b, i) => {
      const lo = b.c - b.h / 2;
      const hi = b.c + b.h / 2;
      return `{
		float bo = (shoreNoise(vec2(fsX / 170.0 + ${(i * 5.3 + 2.1).toFixed(1)}, ${(i * 1.7 + 0.5).toFixed(1)})) - 0.5) * ${g(2 * SEA_FAR.wobble)} + (shoreNoise(vec2(fsX / 55.0 + ${(i * 9.1 + 4.4).toFixed(1)}, ${(i * 2.3 + 0.9).toFixed(1)})) - 0.5) * ${g(0.8 * SEA_FAR.wobble)};
		float bm = 0.55 + 0.45 * smoothstep(0.25, 0.7, shoreNoise(vec2(fsX / 240.0 + ${(i * 3.7 + 11.0).toFixed(1)}, ${(i * 1.1 + 0.3).toFixed(1)})));
		float bc = smoothstep(${g(lo)} + bo - ${g(SEA_FAR.bandSoft)}, ${g(lo)} + bo + ${g(SEA_FAR.bandSoft)}, fsDeg) * (1.0 - smoothstep(${g(hi)} + bo - ${g(SEA_FAR.bandSoft)}, ${g(hi)} + bo + ${g(SEA_FAR.bandSoft)}, fsDeg));
		col = mix(col, ${b.dark ? "uDeep" : "uMid"}, ${g(SEA_FAR.bandMix)} * bm * bc * farW);
	}`;
    })
    .join("\n\t")}
	// 涟漪（平水段 SEA_FAR.gap 里没有）：每 rowPx 像素一行，行内一段一段（噪声门限），每段浅或深；行位置有抖动和横向的缓慢起伏（总偏移 < 半个行距 − 线半宽，不会被格线切断）
	float rr = floor(fsY / ${g(SEA_FAR.rowPx)});
	float rh = shoreHash(vec2(rr, 5.0));
	float ry = fsY - (rr + 0.5) * ${g(SEA_FAR.rowPx)} - (rh - 0.5) * 1.0 - (shoreNoise(vec2(fsX / 90.0, rr * 0.7)) - 0.5) * 0.8;
	float rcov = clamp(${g(SEA_FAR.rippleW * 0.5 + 0.5)} - abs(ry), 0.0, 1.0);
	float rseg = smoothstep(0.5, 0.6, shoreNoise(vec2(fsX / 26.0 + rh * 50.0, rr * 1.9)));
	col = mix(col, mix(uDeep * 0.9, uNear, step(0.5, shoreHash(vec2(rr, 9.0)))), ${g(SEA_FAR.rippleMix)} * farW * smoothstep(2.0, 7.0, fsY) * rcov * rseg * (1.0 - smoothstep(${g(SEA_FAR.gap[0] - 0.12)}, ${g(SEA_FAR.gap[0])}, fsDeg) * (1.0 - smoothstep(${g(SEA_FAR.gap[1])}, ${g(SEA_FAR.gap[1] + 0.12)}, fsDeg))));
	// 反光场：太阳方向（偏向画面中央）一片，每格（宽 sparkCellW px、高约一个行距）至多一道 4–10 px 长、约 1.5 px 粗的短划，概率随离场中心的方位角和俯角渐小
	float spDa = abs(atan(sv.x, sv.z) - ${SPARK_AZ.toFixed(5)}) * 57.29578;
	float spW = (1.0 - smoothstep(${g(SEA_FAR.sparkAz[0])}, ${g(SEA_FAR.sparkAz[1])}, spDa)) * smoothstep(${g(SEA_FAR.sparkEl[0])}, ${g(SEA_FAR.sparkEl[1])}, fsDeg) * (1.0 - smoothstep(${g(SEA_FAR.sparkEl[2])}, ${g(SEA_FAR.sparkEl[3])}, fsDeg)) * farW;
	float spRow = floor(fsY / ${g(SEA_FAR.rowPx * 1.15)});
	float spCol = floor(fsX / ${g(SEA_FAR.sparkCellW)});
	vec2 spId = vec2(spCol, spRow) + vec2(floor(uTime * 0.7) * 3.1, 0.0);
	float spOn = step(shoreHash(spId + 17.3), ${g(SEA_FAR.sparkDensity)} * spW);
	float spLen = 4.0 + 6.0 * shoreHash(spId + 7.7);
	float spX = fsX - spCol * ${g(SEA_FAR.sparkCellW)} - (6.0 + (${g(SEA_FAR.sparkCellW)} - 12.0) * shoreHash(spId + 41.7));
	float spY = fsY - (spRow + 0.3 + 0.4 * shoreHash(spId + 3.3)) * ${g(SEA_FAR.rowPx * 1.15)};
	col = mix(col, uGlint, ${g(SEA_FAR.sparkMix)} * spOn * clamp(spLen * 0.5 + 0.5 - abs(spX), 0.0, 1.0) * clamp(0.5 + 0.8 * (1.0 - spX * spX / (spLen * spLen * 0.25 + 0.01)) - abs(spY), 0.0, 1.0));
`;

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
uniform vec3 uFar; uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uNear; uniform vec3 uGreen; uniform vec3 uStroke;
uniform vec3 uFoam; uniform vec3 uFoamSoft; uniform vec3 uGlint; uniform vec3 uWet;
uniform float uLevel; uniform float uTime; uniform vec2 uSunXZ; // uSunXZ：指向太阳的水平单位向量
varying vec3 vWorld;
${PAINT_GLSL}
${SHORE_GLSL}
// 沿岸方向（世界 x、透视坐标 qx）的噪声要按"每像素走过几格"淡出：斜着沿岸看时一个像素在 x 方向跨好几米（几格噪声），逐像素乱跳，
// 浪线和白沫碎成 1–2 px 的白点。rate = 噪声频率 × 每像素走多少（解析式，不用屏幕导数）；rate ≥ 0.75 时噪声换成它的均值，0.25 以下原样。
float seaFade(float rate) { return 1.0 - smoothstep(0.25, 0.75, rate); }
// 判水线用的海床（shoreFloor 的同款，沿岸的两个倍频按 x 足迹淡出）：正着看时和 shoreFloor 一位不差（足迹小，rate 远小于 0.25）
float shoreFloorF(vec2 xz, float dxp) {
	return shoreBeach(xz.y) + (mix(0.5, shoreNoise(xz * vec2(0.16, 0.2)), seaFade(0.16 * dxp)) * 0.8 + mix(0.5, shoreNoise(xz * vec2(0.47, 0.3) + 5.0), seaFade(0.47 * dxp)) * 0.2) * ${SCALLOP.toFixed(4)};
}
void main() {
	float dist = distance(cameraPosition.xz, vWorld.xz);
	// 屏幕导数（fwidth）换成解析的像素足迹：同一机位、同一串 GL 命令，导数的末位会在两次渲染之间抖动，整片海面（浪线的抗锯齿）都依赖它，
	// 门里的帧哈希确定性检查因此随机失败（见 cel.ts 的 paintMpp）。dzPx = 地面上一个像素在 z 方向走多少米（横向足迹 + 沿视线的拉长，两项相加，同 fwidth 的 |ddx| + |ddy|）
	vec3 sv = vWorld - cameraPosition;
	float sd3 = length(sv);
	float shd = max(length(sv.xz), 1e-3);
	float pxLat = sd3 * ${PAINT_PIXEL_ANGLE.toFixed(6)};
	float pxAlong = sd3 * pxLat / max(abs(sv.y), 0.05);
	float dzPx = (pxLat * abs(sv.x) + pxAlong * abs(sv.z)) / shd;
	float dxPx = (pxLat * abs(sv.z) + pxAlong * abs(sv.x)) / shd;
	float depth = uLevel - shoreFloorF(vWorld.xz, dxPx);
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
	${SEA_FAR_GLSL}
	// 透视坐标：qy 在屏幕上等距（一个单位约 20 像素）；qx 是离海岸中线的视角（一个单位约 16 像素）
	float qy = 40.0 / max(vWorld.z - 8.0, 3.0);
	float qx = (vWorld.x - ${SHORE.centerX.toFixed(1)}) * qy;
	float dqyPx = 40.0 / max(vWorld.z - 8.0, 3.0) / max(vWorld.z - 8.0, 3.0) * step(3.0, vWorld.z - 8.0) * dzPx; // qy 在一个像素里变多少
	float qxPx = qy * dxPx + abs(vWorld.x - ${SHORE.centerX.toFixed(1)}) * dqyPx; // qx 在一个像素里变多少（沿岸看时 x 足迹很大）
	// 笔触：沿岸方向拉长的软条纹（x 向约 150 像素、y 向约 40 像素），随浪缓慢移动
	float n = mix(0.5, shoreNoise(vec2(qx * 0.08, qy * 0.3)), seaFade(0.24 * qxPx));
	float stroke = mix(0.5, shoreNoise(vec2(qx * 0.07 + 3.0, qy * 0.5 - uTime * 0.12)), seaFade(0.07 * qxPx)) - 0.5;
	float stroke2 = mix(0.5, shoreNoise(vec2(qx * 0.22 + 11.0, qy * 1.3 + uTime * 0.07)), seaFade(0.22 * qxPx)) - 0.5;
	col *= 1.0 + (stroke * 0.26 + stroke2 * 0.12) * uPaint;
	// 向岸推进的白浪线：每一道浪是一段一段的、宽窄不一、两头收尖；近处粗、远处细而稀、靠近地平线时在混叠之前就消失
	float horizon = smoothstep(0.25, 0.7, qy); // 线密度翻倍后，两道线只隔约 12 像素：离地平线 5 像素（qy 0.25）以内整体淡出，免得混叠
	float thick = smoothstep(1.0, 5.0, qy);
	// 沿岸方向的高频起伏叠在相位上：线是弯的，不是尺子线
	float und = (mix(0.5, shoreNoise(vec2(qx * 0.22 + 5.0, qy * 0.7 + 2.0)), seaFade(0.44 * qxPx)) - 0.5) * 2.0 + (mix(0.5, shoreNoise(vec2(qx * 0.7 + 9.0, qy * 1.9)), seaFade(0.7 * qxPx)) - 0.5) * 0.8;
	float cyc = (qy * ${WAVE_FREQ.toFixed(1)} - uTime * ${(WAVE_FREQ * 0.096).toFixed(2)} + n * 4.0 + und) / 6.2832;
	float waveId = floor(cyc + 0.5);
	float dc = cyc - waveId;                                    // 到浪峰的周期数，负 = 海一侧
	float fw = max(${(WAVE_FREQ * 1.2 / (2 * Math.PI)).toFixed(4)} * dqyPx, 0.0001);   // 一个像素对应的周期数（主项 WAVE_FREQ / 2π × dqy，1.2 倍补上噪声项）
	float dpx = dc / fw;                                        // 到浪峰的像素数（带符号）
	// 线宽（像素）：段（40–150 像素长，边缘由 smoothstep 收尖）× 细变化 × 稀疏（远处有的浪整条不画）× 远近
	float segN = mix(0.46, shoreNoise(vec2(qx * 0.16 + waveId * 13.7, waveId * 3.1)), seaFade(0.16 * qxPx)); // 沿岸看时段的明暗平均掉：线连成一道，粗细取平均
	float seg = smoothstep(0.33, 0.58, segN);
	// 深色一笔只画在白线的一部分上（同一个噪声取更高的门槛，所以它一定落在白线之内，长度约白线的 60 %）
	float segDark = smoothstep(${DARK_SEG[0].toFixed(2)}, ${DARK_SEG[1].toFixed(2)}, segN);
	float fine = mix(0.5, shoreNoise(vec2(qx * 0.55 + waveId * 5.3, waveId * 1.7 + 4.0)), seaFade(0.55 * qxPx));
	float keep = step(shoreHash(vec2(waveId, 7.0)), mix(0.45, 1.0, thick));
	float wPx = mix(1.4, ${WAVE_MAX_PX.toFixed(1)}, thick) * seg * (0.45 + 0.55 * fine) * keep * horizon;
	// 抗锯齿：覆盖率 = 以浪峰为中心、宽 wPx 像素的盒子与当前像素的重叠；宽度不到 1 像素时整体淡出，所以线是从 0 渐渐长出来的
	float crest = clamp(wPx * 0.5 + 0.5 - abs(dpx), 0.0, 1.0) * smoothstep(0.0, 1.0, wPx);
	// 紧靠浪峰海一侧的深色一笔：浪峰边缘之后 0.5–5 像素
	// 紧贴白线（没有缝）：从白线海一侧的边缘起，软边渐入、约 3 像素后软边渐出；两头由 segDark 收尖
	float behind = -dpx - wPx * 0.5;
	float dark = smoothstep(-0.5, 0.9, behind) * (1.0 - smoothstep(2.0, 4.5, behind)) * smoothstep(0.0, 2.0, wPx) * segDark;
	col = mix(col, uStroke, dark * ${STROKE_MIX.toFixed(2)});
	// 线宽不到 1.5 像素时，线的颜色向 foamSoft（半透明的平均色）过渡，再由 crest 里的 smoothstep(0, 1, wPx) 淡到没有：沿岸斜着看时线细成一两个像素，不再是孤立的白点
	col = mix(col, mix(uFoamSoft, uFoam, smoothstep(0.8, 1.5, wPx)), crest * 0.9);
	// 水边的沫：两个具名的值，边缘用屏幕空间导数做一像素的软边（不是 step 的台阶）
	// 两条沫带的宽度沿岸被噪声调制：0 到 1.5 倍的原宽（有断口），两条带各用各的噪声；比一个像素还窄时整体淡出
	float foamNS = mix(0.5, shoreNoise(vec2(vWorld.x * 0.33 + 7.0, 1.0)), seaFade(0.33 * dxPx)) * 0.65 + mix(0.5, shoreNoise(vec2(vWorld.x * 0.9 + 2.0, 4.0)), seaFade(0.9 * dxPx)) * 0.35;
	float foamNF = mix(0.5, shoreNoise(vec2(vWorld.x * 0.45 + 19.0, 9.0)), seaFade(0.45 * dxPx)) * 0.7 + mix(0.5, shoreNoise(vec2(vWorld.x * 1.1 + 3.0, 2.0)), seaFade(1.1 * dxPx)) * 0.3;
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
	// 格子宽（qx 方向 2 个单位）在屏幕上不到几个像素时（沿岸斜着看），反光点会碎成逐像素的亮点：按每格的像素数淡出
	float glint = dab * step(26.0, off) * smoothstep(0.14, 0.40, qy) * (1.0 - smoothstep(0.7, 1.4, qy)) * seaFade(2.5 * qxPx);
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
    depthFunc: THREE.LessDepth, // 推迟档（renderOrder.ts 的 deferToTier）：在所有东西之后画，深度相等时输给已经画上去的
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
    depthFunc: THREE.LessDepth, // 推迟档，同沙
    uniforms: {
      uFar: { value: new THREE.Color(FLAT.seaFar) },
      uDeep: { value: new THREE.Color(FLAT.seaDeep) },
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
      uniforms: { uHorizon: { value: new THREE.Color(FLAT.skyHorizon) }, uTop: { value: new THREE.Color(FLAT.skyTop) }, uSea: { value: new THREE.Color(FLAT.seaFar).lerp(new THREE.Color(FLAT.seaDeep), SEA_FAR.horizonMix) }, ...PAINT_UNIFORMS },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
    }),
  );
  sky.name = "sky";
  sky.renderOrder = RENDER_ORDER.sky; // 不透明队列的最后（深度在远平面上，见 SKY_VERT）；不写深度，后面透明队列里的云照常画在它上面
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
    uniforms: {
      map: { value: cloudAtlasTexture() },
      uTime: cloudTime,
      uWarm: { value: new THREE.Color(FLAT.cloud) },
      uCool: { value: new THREE.Color(FLAT.cloudCool) },
      uShade: { value: new THREE.Color(FLAT.cloudShade) },
      uShape: { value: new THREE.Color(FLAT.cloudShape) },
      ...PAINT_UNIFORMS,
    },
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
  });
  const clouds = new THREE.Mesh(cloudGeometry(cloudLayout(CLOUD_SEED)), cloudMat);
  clouds.name = "clouds";
  clouds.renderOrder = RENDER_ORDER.clouds; // 透明队列里最先画（不透明队列，包括天空球，在它之前已经画完）
  clouds.frustumCulled = false; // 位置在着色器里算，包围球不可信
  scene.add(clouds);

  const water = createWaterUniforms();
  const sand = sandMesh(water);
  const sea = seaMesh(water);
  // 原来沙、海（按这个先后）画在建筑和家具之前。现在推迟到它们之后：被墙和家具挡住的海和沙不再着色；档内反过来，先海后沙（水下的沙也不再着色）。
  deferToTier("ground", [sand, sea]);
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
