/**
 * 画质自适应（M5 批次 B；规格 10"连续 3 秒帧时间 > 25 ms 时降一档"）：质量档的定义和自动换档的判断，都是纯的（node 里单测）。
 * 应用层（main.ts）每画一帧把真实的帧间隔（requestAnimationFrame 两次渲染之间的时间差）交给控制器，控制器说要换到哪一档，
 * 应用层再去改像素比（renderer.setPixelRatio）和 NPC 的描边 / 动画频率（avatar/crowd.ts 的 setDetail）。
 *
 * ── 档 ──
 * 每档是一个对象（设置页按它显示"现在改了什么"）：
 *   pixelScale / pixelCap  内部渲染的像素比 = min(设备像素比 × pixelScale, pixelCap)。帧代价花在片元上，这是最大的一项。
 *                          high 的封顶就是原来的 PIXEL_RATIO_CAP（1.25）。只有封顶的话，设备像素比 1 的屏上 high 和 medium 一样大，
 *                          所以再乘一个比例：设备像素比 1 的屏上三档是 1.0 / 0.85 / 0.7，1.5 的屏上是 1.25 / 1.0 / 0.8。
 *   npcOutlineM            离镜头超过这么远（米）的 NPC 不画描边（每个角色省 2 次绘制调用）。Infinity = 全画。
 *   npcAnimFullM / npcAnimEvery  离镜头超过 npcAnimFullM 米、或者不在画面里的 NPC，动画每 npcAnimEvery 帧才推一次（时间累计着推，不会变慢）。
 *   msaa                   4× MSAA。默认画布的抗锯齿在创建 WebGL 上下文时就定了，关掉它要重建上下文（全部 GPU 资源重传、阴影重烘），
 *                          或者改成画到离屏的多重采样目标再拷屏（整条管线变了、帧哈希跟着变）。都不值得：三档都开着，只是如实写在这里。
 *
 * ── 换档（只在设置为"自动"时）──
 *   帧间隔先做指数平滑（时间常数 SMOOTH_MS），判断看平滑后的值，不看单帧（单帧一卡不算卡顿；"连续 3 秒"指平滑后的值连续 3 秒都超）。
 *   目标间隔：平时 1000 / 60；入座专注限到 30 fps 时 1000 / 30——限帧本身不算卡顿。
 *   卡：平滑间隔 > 目标 × SLOW_RATIO（平时 25 ms，限帧时 50 ms），连续 SLOW_FOR_MS → 降一档。
 *   顺：平滑间隔 ≤ 目标 × SMOOTH_RATIO（平时 20 ms：60 Hz 的屏上一帧都没掉），连续 RISE_FOR_MS → 升一档。
 *       计划原文是"帧时间 < 12 ms"：requestAnimationFrame 的间隔被垂直同步卡在刷新周期上（60 Hz 的屏上永远 ≈ 16.7 ms），量不到 12 ms，
 *       GPU 计时（EXT_disjoint_timer_query）在 Chrome 里默认关着，所以"顺"改成"每一帧都按时到"。
 *   冷却：换档之后 COOLDOWN_MS 内不再换，也不累计卡 / 顺（新像素比下的头几帧不算数，也不会来回抖）；平滑值照常更新。
 *   降档没用：降档后冷却结束时，平滑间隔和降档前相差不到 SAME_RATIO（约 10 %）——帧没变快，瓶颈不在渲染（例如 Chrome 省电模式
 *         把 rAF 限到 30 fps，间隔恒为 33.3 ms）——退回原来那一档，并且停止自动降档（hold），直到目标间隔变了（开始 / 结束限帧、改设置）
 *         或者平滑间隔离当时的值超过 HOLD_RELEASE_RATIO（约 15 %）。没有这一条，30 fps 的浏览器会一路降到 low 且永不回升。
 *   退避：从某一档掉下来过 n 次，再升回这一档要连续顺 RISE_FOR_MS × 2^(n−1)（最多 RISE_MAX_MS）——不然"顺 20 s → 升档 → 卡 3 s → 降档"
 *         会每 23 s 卡一次。
 *   不算的帧：间隔 > GAP_MS（标签页刚从后台回来的第一帧、窗口拖动、断点）整帧跳过；目标间隔变了（开始 / 结束限帧）时平滑值和计数重来。
 */
import { type QualitySetting } from "../game/save";
import { PIXEL_RATIO_CAP } from "../env/renderer";

export type QualityTier = "high" | "medium" | "low";
export const QUALITY_TIERS: readonly QualityTier[] = ["high", "medium", "low"];

export type QualitySpec = {
  id: QualityTier;
  pixelScale: number;
  pixelCap: number;
  npcOutlineM: number;
  npcAnimFullM: number;
  npcAnimEvery: number;
  msaa: true;
};

export const QUALITY: Readonly<Record<QualityTier, QualitySpec>> = Object.freeze({
  high: Object.freeze({ id: "high", pixelScale: 1, pixelCap: PIXEL_RATIO_CAP, npcOutlineM: Infinity, npcAnimFullM: Infinity, npcAnimEvery: 1, msaa: true }),
  medium: Object.freeze({ id: "medium", pixelScale: 0.85, pixelCap: 1.0, npcOutlineM: 10, npcAnimFullM: 15, npcAnimEvery: 3, msaa: true }),
  low: Object.freeze({ id: "low", pixelScale: 0.7, pixelCap: 0.8, npcOutlineM: 10, npcAnimFullM: 15, npcAnimEvery: 3, msaa: true }),
} as const satisfies Record<QualityTier, QualitySpec>);

/**
 * 触屏设备（手机、平板；input/device.ts）上的档（2026-11-28）：手机的设备像素比常是 2.6–3，"比例 × 设备像素比"几乎总是撞到封顶，
 * 所以封顶就是实际的像素比。目标是中端手机稳定 30 fps、留出发热和耗电的余量：
 *   high    封顶 1.25（和桌面一样，不更高）：390 × 844 的竖屏手机上后备缓冲 488 × 1055（0.51 MP，原生分辨率的 42 %）。
 *   medium  封顶 1.0（= CSS 像素）：390 × 844（0.33 MP，33 %）。触屏设备的"自动"从这一档起步（main.ts）。
 *   low     封顶 0.75：293 × 633（0.19 MP，25 %）；另外离镜头 6 m 外的 NPC 不画描边（桌面的 low 是 10 m）、8 m 外动画每 4 帧推一次。
 * 不加新的绘制调用；描边少画的 NPC 每人省 2 次。阴影贴图长边在触屏设备上是 2048（所有档；scene.ts 的 shadowMapMax，main.ts 传入）：
 * 只在启动时定一次，桌面不受影响。4× MSAA 照旧开着（手机的分块 GPU 上它很便宜）。
 */
export const TOUCH_QUALITY: Readonly<Record<QualityTier, QualitySpec>> = Object.freeze({
  high: Object.freeze({ ...QUALITY.high, pixelCap: 1.25 }),
  medium: Object.freeze({ ...QUALITY.medium, pixelCap: 1.0 }),
  low: Object.freeze({ ...QUALITY.low, pixelCap: 0.75, npcOutlineM: 6, npcAnimFullM: 8, npcAnimEvery: 4 }),
} as const satisfies Record<QualityTier, QualitySpec>);

/** 这台设备用哪一张档表。 */
export const qualityTable = (touch: boolean): Readonly<Record<QualityTier, QualitySpec>> => (touch ? TOUCH_QUALITY : QUALITY);

/** 这一档在这块屏上的内部渲染像素比（table 缺省 = 桌面的档）。 */
export const tierPixelRatio = (tier: QualityTier, devicePixelRatio: number, table: Readonly<Record<QualityTier, QualitySpec>> = QUALITY): number => {
  const q = table[tier];
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr * q.pixelScale, q.pixelCap);
};

export const ADAPT = {
  /** 平时的目标帧间隔（60 fps）。 */
  frameMs: 1000 / 60,
  /** 入座专注、限到 30 fps 时的目标帧间隔。 */
  cappedFrameMs: 1000 / 30,
  slowRatio: 1.5,
  slowForMs: 3000,
  smoothRatio: 1.2,
  riseForMs: 20_000,
  riseMaxMs: 320_000,
  cooldownMs: 5000,
  smoothMs: 300,
  gapMs: 250,
  /** 降档后冷却结束时，平滑间隔和降档前相差不到这个比例 = 降档没用（瓶颈不在渲染）。 */
  sameRatio: 0.1,
  /** 降档没用之后，平滑间隔离当时的值超过这个比例才重新允许自动降档。 */
  holdReleaseRatio: 0.15,
} as const;

export type QualityController = {
  /** 现在用的档。 */
  readonly tier: QualityTier;
  readonly setting: QualitySetting;
  /** 设置变了：固定档立刻切过去；切到"自动"时从当前档开始判断。返回新的档（没变也返回）。 */
  setSetting(setting: QualitySetting): QualityTier;
  /**
   * 画了一帧：intervalMs = 和上一次渲染隔了多久（真实的 rAF 时间差），capped = 这一帧是不是在 30 fps 限帧下。
   * 返回要换到的档；不换 = null。
   */
  observe(intervalMs: number, capped: boolean): QualityTier | null;
  /** 调试 / 测试：内部状态。 */
  info(): {
    tier: QualityTier;
    setting: QualitySetting;
    smoothedMs: number;
    slowMs: number;
    fastMs: number;
    sinceChangeMs: number;
    needRiseMs: number;
    drops: Record<QualityTier, number>;
    /** 降档没用之后停止自动降档时记下的平滑间隔（null = 没停）。 */
    holdMs: number | null;
  };
};

export function createQualityController(setting: QualitySetting = "auto", start: QualityTier = "high"): QualityController {
  let tier: QualityTier = setting === "auto" ? start : setting;
  let mode = setting;
  let ema = ADAPT.frameMs;
  let lastCapped = false;
  let slow = 0;
  let fast = 0;
  let since = Infinity; // 开局没有冷却
  const drops: Record<QualityTier, number> = { high: 0, medium: 0, low: 0 };
  /** 刚降过一档：从哪一档降下来的、降档那一刻的平滑间隔。冷却结束时拿来比较（降档到底有没有让帧变快）。 */
  let check: { from: QualityTier; ema: number } | null = null;
  /** 降档没用（瓶颈不在渲染，例如浏览器把 rAF 限到 30 fps）时记下当时的平滑间隔：在它附近不再自动降档。 */
  let hold: number | null = null;
  const reset = (target: number) => {
    ema = target;
    slow = 0;
    fast = 0;
    check = null;
    hold = null;
  };
  const up = (t: QualityTier): QualityTier | null => (t === "low" ? "medium" : t === "medium" ? "high" : null);
  const down = (t: QualityTier): QualityTier | null => (t === "high" ? "medium" : t === "medium" ? "low" : null);
  const needRise = (): number => {
    const u = up(tier);
    if (!u) return Infinity;
    const n = drops[u];
    return Math.min(ADAPT.riseMaxMs, ADAPT.riseForMs * 2 ** Math.max(0, n - 1));
  };
  const change = (to: QualityTier) => {
    tier = to;
    since = 0;
    slow = 0;
    fast = 0;
    return to;
  };
  return {
    get tier() {
      return tier;
    },
    get setting() {
      return mode;
    },
    setSetting(s) {
      if (s === mode) return tier;
      mode = s;
      reset(lastCapped ? ADAPT.cappedFrameMs : ADAPT.frameMs);
      since = Infinity;
      if (s !== "auto") tier = s;
      return tier;
    },
    observe(intervalMs, capped) {
      if (mode !== "auto") return null;
      if (!(intervalMs > 0) || intervalMs > ADAPT.gapMs) return null;
      const target = capped ? ADAPT.cappedFrameMs : ADAPT.frameMs;
      if (capped !== lastCapped) {
        lastCapped = capped;
        reset(target);
        return null;
      }
      ema += (intervalMs - ema) * Math.min(1, intervalMs / ADAPT.smoothMs);
      since += intervalMs;
      // 冷却期内只更新平滑值，不累计卡 / 顺（新像素比下的头几帧不算数）
      if (since < ADAPT.cooldownMs) return null;
      if (check) {
        // 降档后冷却结束：平滑间隔和降档前差不到 sameRatio，说明降档没让帧变快（瓶颈不在渲染）→ 退回原来那一档，
        // 并且在这个间隔附近不再自动降档（hold），直到目标间隔变了或者间隔明显变了
        const c = check;
        check = null;
        if (Math.abs(ema - c.ema) < c.ema * ADAPT.sameRatio) {
          drops[c.from] = Math.max(0, drops[c.from] - 1); // 这次不算"从这一档掉下来过"（不加退避）
          hold = ema;
          return change(c.from);
        }
      }
      if (hold !== null && Math.abs(ema - hold) > hold * ADAPT.holdReleaseRatio) {
        hold = null;
        slow = 0; // 新情况从头算 3 s
      }
      if (ema > target * ADAPT.slowRatio) {
        slow += intervalMs;
        fast = 0;
      } else if (ema <= target * ADAPT.smoothRatio) {
        fast += intervalMs;
        slow = 0;
      } else {
        slow = 0;
        fast = 0;
      }
      if (slow >= ADAPT.slowForMs && hold === null) {
        const d = down(tier);
        if (!d) return null;
        drops[tier]++;
        check = { from: tier, ema };
        return change(d);
      }
      if (fast >= needRise()) return change(up(tier)!);
      return null;
    },
    info: () => ({ tier, setting: mode, smoothedMs: ema, slowMs: slow, fastMs: fast, sinceChangeMs: since, needRiseMs: needRise(), drops: { ...drops }, holdMs: hold }),
  };
}
