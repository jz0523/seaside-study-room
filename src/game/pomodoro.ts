/**
 * 番茄钟与"还在吗"（规格 3.4）。只算"该不该提醒"，从不切换专注 / 休息状态。
 *
 * 番茄钟（off | 25/5 | 50/10）：
 * - 专注中：从这一段开始起，每满一个专注时长（25 / 50 分钟）提醒一次"该休息了"。玩家不休息就接着每满一个专注时长再提醒。
 * - 休息中：休息满一个休息时长（5 / 10 分钟）提醒一次"该回来了"——只在玩家真的处于休息时才算（sinceMs = 这次休息开始的时刻，
 *   由调用方给；刚进页面、还没专注过的休息不用提醒，调用方传 phase 之前自己判断）。
 * - 调用方记"已经提醒了几次"（shown），提醒后把 shown 设成返回的 due（错过的几次只补一次，不连响）。
 *
 * "还在吗"：从这一段开始（或上一次点"还在"）起连续专注 3 小时 → 弹窗；弹窗后 10 分钟无响应 → 自动结束这段专注，
 * 结束时间记为弹窗时刻（= 应该弹窗的时刻 askMs；页面一直开着时两者相差不到一次检查的间隔）。
 */
import { type Calendar } from "./calendar";
import { type PomodoroMode, type Save } from "./save";
import { type FocusEnd, endFocus } from "./timer";

const MIN = 60_000;
export const POMODORO_LENGTHS: Record<Exclude<PomodoroMode, "off">, { focusMs: number; breakMs: number }> = {
  "25/5": { focusMs: 25 * MIN, breakMs: 5 * MIN },
  "50/10": { focusMs: 50 * MIN, breakMs: 10 * MIN },
};

export type PomodoroCue = "break" | "back";
export type PomodoroInput = { mode: PomodoroMode; phase: "focus" | "rest"; sinceMs: number; now: number; shown: number };
export type PomodoroState = {
  /** 现在要提醒什么（null = 不用提醒）："break" = 该休息了，"back" = 该回来了。 */
  cue: PomodoroCue | null;
  /** 到 now 为止应该提醒过的次数。 */
  due: number;
  /** 下一次提醒的时刻（没有下一次时 null），调用方可以据此定时。 */
  nextMs: number | null;
};

export function pomodoroCue({ mode, phase, sinceMs, now, shown }: PomodoroInput): PomodoroState {
  if (mode === "off") return { cue: null, due: 0, nextMs: null };
  const { focusMs, breakMs } = POMODORO_LENGTHS[mode];
  const elapsed = Math.max(0, now - sinceMs);
  if (phase === "focus") {
    const due = Math.floor(elapsed / focusMs);
    return { cue: due > shown ? "break" : null, due, nextMs: sinceMs + (due + 1) * focusMs };
  }
  const due = elapsed >= breakMs ? 1 : 0;
  return { cue: due > shown ? "back" : null, due, nextMs: due ? null : sinceMs + breakMs };
}

/** 连续专注多久问"还在吗"。 */
export const STILL_THERE_AFTER_MS = 3 * 60 * MIN;
/** 问了之后多久没响应就自动结束。 */
export const STILL_THERE_TIMEOUT_MS = 10 * MIN;

export type StillThere = {
  /** none = 还不用问；ask = 弹窗中（显示倒计时到 expireMs）；expired = 超时，该以 askMs 结束这段了。 */
  state: "none" | "ask" | "expired";
  askMs: number;
  expireMs: number;
};

/** startMs = 这段专注的开始；ackMs = 上一次点"还在"的时刻（没点过为 null）。 */
export function stillThere(startMs: number, ackMs: number | null, now: number): StillThere {
  const askMs = Math.max(startMs, ackMs ?? startMs) + STILL_THERE_AFTER_MS;
  const expireMs = askMs + STILL_THERE_TIMEOUT_MS;
  return { state: now < askMs ? "none" : now < expireMs ? "ask" : "expired", askMs, expireMs };
}

/** 超时了就结束这段专注（结束时间 = 弹窗时刻，endReason "afk"）并返回结果；没超时或没在专注时返回 null。 */
export function endIfAfk(save: Save, now: number, ackMs: number | null, cal: Calendar): FocusEnd | null {
  const a = save.activeSession;
  if (!a) return null;
  const s = stillThere(a.startMs, ackMs, now);
  return s.state === "expired" ? endFocus(save, s.askMs, "afk", cal) : null;
}
