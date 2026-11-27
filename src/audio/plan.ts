/**
 * 音频的纯逻辑（M5 批次 A；规格 8）：选曲、交叉淡化的时刻、房间 → 海浪的滤波和音量、音量的感知曲线。
 * 不碰 Web Audio 和 DOM：混音器（mixer.ts）每 CHECK_MS 读一次 <audio> 的 currentTime / duration 和玩家位置，交给这里算该做什么。
 */
import { type Room, type RoomId, type Vec2 } from "../layout";

/** 音乐曲间的交叉淡化（秒）：下一首提前这么久开始，两边按等功率曲线交叉。 */
export const MUSIC_FADE_S = 4;
/** 海浪、雨声的循环接缝：两个 <audio> 元素在文件末尾前这么久交叉（避开原生 loop 在 MP3 末尾的空白）。 */
export const LOOP_FADE_S = 2;
/** 交叉开始前多久让下一个元素先开始缓冲（流式加载，接缝处不等网络）。 */
export const PRIME_S = 8;
/** 换房间时海浪的滤波和音量过渡多久（秒）。 */
export const ROOM_FADE_S = 1.5;
/** 混音器多久检查一次（毫秒）：交叉淡化的时刻、房间。不每帧做。 */
export const CHECK_MS = 250;

/** 海浪按房间的参数：低通截止频率（Hz）和音量倍数。图书馆闷而轻，休息室清楚一些，露台不滤。 */
export type WaveRoom = { cutoffHz: number; gain: number };
export const WAVES_BY_ROOM: Readonly<Record<RoomId, WaveRoom>> = Object.freeze({
  library: Object.freeze({ cutoffHz: 900, gain: 0.45 }),
  lounge: Object.freeze({ cutoffHz: 2800, gain: 0.7 }),
  terrace: Object.freeze({ cutoffHz: 20000, gain: 1.0 }),
});

/** 点在哪个房间里（矩形往里缩 inset 米：墙的一半厚度，门洞里不算任何房间）；都不在 → null。 */
export function roomAt(rooms: readonly Room[], p: Vec2, inset = 0): RoomId | null {
  for (const r of rooms) {
    const { x0, z0, x1, z1 } = r.rect;
    if (p.x > x0 + inset && p.x < x1 - inset && p.z > z0 + inset && p.z < z1 - inset) return r.id;
  }
  return null;
}

/** 玩家现在算在哪个房间：在某个房间里就是它；在门洞、墙边（哪个都不在）就保持上一个。 */
export function trackRoom(prev: RoomId, rooms: readonly Room[], p: Vec2, inset = 0): RoomId {
  return roomAt(rooms, p, inset) ?? prev;
}

/** 音量滑块（0–1）→ gain：感知曲线 v²（滑块一半 ≈ 响度一半）。非法值当 0。 */
export function volumeGain(v: number): number {
  const c = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  return c * c;
}

/** 等功率交叉：进度 p（0–1）时出去的一边和进来的一边各自的 gain（平方和恒为 1）。 */
export function equalPower(p: number): { out: number; in: number } {
  const c = Math.min(1, Math.max(0, p));
  return { out: Math.cos((c * Math.PI) / 2), in: Math.sin((c * Math.PI) / 2) };
}

/** 等功率曲线的采样（给 AudioParam.setValueCurveAtTime）：dir = "in" 从 0 到 1，"out" 从 1 到 0；n ≥ 2 个点。 */
export function equalPowerCurve(dir: "in" | "out", n = 32): Float32Array {
  const k = Math.max(2, Math.floor(n));
  const a = new Float32Array(k);
  for (let i = 0; i < k; i++) {
    const g = equalPower(i / (k - 1));
    a[i] = dir === "in" ? g.in : g.out;
  }
  return a;
}

/**
 * 出错之后（M5 合并前审查：原来出错次数从不清零，一个坏文件或一次网络抖动就永久关掉那一层）：
 *   音乐 —— 失败过的文件记下来，选下一首时跳过；失败的覆盖了全部曲目才关掉这一层（每首最多试一次，有限）。
 *   循环层（海浪、雨声：只有一个文件）—— 最多试 LOOP_MAX_TRIES 次，两次之间退避 loopRetryMs；
 *   元素真的开始播放（playing）时计数清零。
 */
export const LOOP_MAX_TRIES = 3;
/** 循环层第 errors 次失败后等多久再试（毫秒）：2 s、4 s。 */
export const loopRetryMs = (errors: number): number => 2000 * 2 ** Math.max(0, errors - 1);

/** 下一首没失败过的（next 是播放列表的下一首；最多问 2 × all.length + 2 次）。all 全部失败过 → null。 */
export function nextPlayable(all: readonly string[], failed: ReadonlySet<string>, next: () => string | null): string | null {
  if (all.length === 0 || all.every((u) => failed.has(u))) return null;
  for (let i = 0; i < all.length * 2 + 2; i++) {
    const u = next();
    if (u === null) return null;
    if (!failed.has(u)) return u;
  }
  return null;
}

/**
 * 从当前值 from 出发的等功率曲线（M5 合并前审查）：淡出 = from × out(t)，从 from 降到 0；淡入 = from + (1 − from) × in(t)，从 from 升到 1。
 * from 为 1 / 0 时就是 equalPowerCurve。deck 还在起始淡入的中途（gain 不到 1）就要淡出时，曲线从 1 开始会突然跳一下。
 */
export function equalPowerFrom(dir: "in" | "out", from: number, n = 32): Float32Array {
  const f = Number.isFinite(from) ? Math.min(1, Math.max(0, from)) : dir === "in" ? 0 : 1;
  const a = equalPowerCurve(dir, n);
  for (let i = 0; i < a.length; i++) a[i] = dir === "out" ? f * a[i]! : f + (1 - f) * a[i]!;
  return a;
}

/**
 * 一个正在播的文件现在该做什么（每 CHECK_MS 调一次）：
 *   "wait"  —— 还早；
 *   "prime" —— 让下一个元素开始缓冲（交叉前 PRIME_S 秒起）；
 *   "fade"  —— 开始交叉淡化，淡化长度 fadeS（文件剩下的时间不够 fade 时就用剩下的：旧的一边正好在文件末尾降到 0）。
 * 时长未知（元数据还没到）时一直 "wait"。很短的文件（< 2 × fade）把淡化缩到时长的一半。
 */
export type SeamStep = { kind: "wait" } | { kind: "prime" } | { kind: "fade"; fadeS: number };
export function seamStep(currentTime: number, duration: number, fade: number, prime = PRIME_S): SeamStep {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return { kind: "wait" };
  const f = Math.min(fade, duration / 2);
  const start = duration - f;
  if (currentTime >= start) return { kind: "fade", fadeS: Math.max(0.05, Math.min(f, duration - currentTime)) };
  if (currentTime >= start - prime) return { kind: "prime" };
  return { kind: "wait" };
}

/** 洗一轮：随机顺序（Fisher–Yates），第一首不等于上一轮的最后一首（只有一首时没办法）。random 返回 [0, 1)。 */
export function shuffleRound<T>(items: readonly T[], last: T | null, random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  if (a.length > 1 && last !== null && a[0] === last) {
    const j = 1 + Math.floor(random() * (a.length - 1));
    [a[0], a[j]] = [a[j]!, a[0]!];
  }
  return a;
}

/** 播放列表：一轮放完再洗牌；新一轮的第一首不和上一轮最后一首相同。 */
export type Playlist<T> = { next(): T | null };
export function createPlaylist<T>(items: readonly T[], random: () => number): Playlist<T> {
  let queue: T[] = [];
  let last: T | null = null;
  return {
    next() {
      if (items.length === 0) return null;
      if (queue.length === 0) queue = shuffleRound(items, last, random);
      last = queue.shift()!;
      return last;
    },
  };
}
