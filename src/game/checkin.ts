/**
 * 打卡、连续天数、热力图和主页统计（规格 3.5、3.6）。
 *
 * "今天"的秒数 = 存档里已经结束的段（daily）+ 正在进行的那一段落在今天的部分：专注到第 25 分钟时就能打卡，
 * 不用等这一段结束。正在进行的段按与 endFocus 相同的拆分算，所以"现在结束"时记下的秒数和这里看到的一样。
 */
import { type Calendar, type DayKey, addDays, splitSecondsByDay, weekdayOf } from "./calendar";
import { type DayRecord, type Save, DAY_SECONDS_MAX, LIMITS } from "./save";

/** 当日累计 ≥ 25 分钟打卡。 */
export const CHECKIN_SECONDS = 25 * 60;

/**
 * 热力图的档位下限（秒）：0 档 = 没学；1 档 = 不到 25 分钟；2 档 = 25 分钟–1 小时（正好是打卡线）；
 * 3 档 = 1–3 小时；4 档 = ≥ 3 小时。
 */
export const HEAT_THRESHOLDS = [0, 1, CHECKIN_SECONDS, 3600, 3 * 3600] as const;
export type HeatLevel = 0 | 1 | 2 | 3 | 4;

/** 热力图默认显示 26 周（≈ 6 个月），按周排成列。 */
export const HEATMAP_WEEKS = 26;

export const heatLevel = (seconds: number): HeatLevel => (seconds >= HEAT_THRESHOLDS[4] ? 4 : seconds >= HEAT_THRESHOLDS[3] ? 3 : seconds >= HEAT_THRESHOLDS[2] ? 2 : seconds >= HEAT_THRESHOLDS[1] ? 1 : 0);

/** 正在进行的专注段到 now 为止按日期拆开的秒数（没有进行中的段时为空）。 */
export function activeSecondsByDay(save: Save, now: number, cal: Calendar): Map<DayKey, number> {
  const out = new Map<DayKey, number>();
  const a = save.activeSession;
  if (!a) return out;
  for (const p of splitSecondsByDay(a.startMs, now, cal)) out.set(p.day, (out.get(p.day) ?? 0) + p.seconds);
  return out;
}

/** 某一天的专注秒数（默认算上正在进行的段）。 */
export function daySeconds(save: Save, day: DayKey, now: number, cal: Calendar, includeActive = true): number {
  const stored = save.daily[day]?.focusSeconds ?? 0;
  return includeActive ? Math.min(DAY_SECONDS_MAX, stored + (activeSecondsByDay(save, now, cal).get(day) ?? 0)) : stored;
}

/**
 * 给 daily 里列出的这些天补上打卡（秒数 ≥ 25 分钟且还没打卡的）。返回新的 daily（没变化时原对象）和刚打卡的日期。
 * endFocus 用它处理"结束时才跨过 25 分钟"的那些天（含跨午夜那一段的前一天）。
 */
export function markCheckIns(daily: Record<DayKey, DayRecord>, days: Iterable<DayKey>): { daily: Record<DayKey, DayRecord>; newly: DayKey[] } {
  let out = daily;
  const newly: DayKey[] = [];
  for (const day of days) {
    const r = out[day];
    if (!r || r.checkedIn || r.focusSeconds < CHECKIN_SECONDS) continue;
    if (out === daily) out = { ...daily };
    out[day] = { ...r, checkedIn: true };
    newly.push(day);
  }
  return { daily: out, newly };
}

export type CheckInResult = { save: Save; justCheckedIn: boolean; day: DayKey };

/**
 * 专注期间定时调用（例如每秒一次）：今天累计（含进行中的段）≥ 25 分钟且今天还没打卡 → 打卡，`justCheckedIn = true`
 * （界面播一次盖章；之后再调用都是 false，每天只一次）。打卡的同时把 activeSession.lastSeenMs 推到 now（等于一次心跳），
 * 这样即使马上关页面，补记的时长也不会少于打卡时看到的 25 分钟。
 */
export function updateCheckIn(save: Save, now: number, cal: Calendar): CheckInResult {
  const day = cal.dayKey(now);
  const rec = save.daily[day];
  if (rec?.checkedIn) return { save, justCheckedIn: false, day };
  if (daySeconds(save, day, now, cal) < CHECKIN_SECONDS) return { save, justCheckedIn: false, day };
  const a = save.activeSession;
  return {
    save: {
      ...save,
      daily: { ...save.daily, [day]: { focusSeconds: rec?.focusSeconds ?? 0, checkedIn: true } },
      activeSession: a && now > a.lastSeenMs ? { ...a, lastSeenMs: now } : a,
    },
    justCheckedIn: true,
    day,
  };
}

/** 连续打卡天数：截至今天（今天还没打卡则截至昨天）往前数，连续打了卡的天数。 */
export function streak(save: Save, now: number, cal: Calendar): number {
  const today = cal.dayKey(now);
  let day = save.daily[today]?.checkedIn ? today : addDays(today, -1);
  let n = 0;
  while (save.daily[day]?.checkedIn && n <= LIMITS.dailyDays) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

export type HeatDay = {
  day: DayKey;
  seconds: number;
  level: HeatLevel;
  /** 0 = 周一 … 6 = 周日（格子的行）。 */
  weekday: number;
  /** 第几周（格子的列，0 = 最早的一周）。 */
  week: number;
};

/**
 * 近 6 个月的热力图：从 `weeks − 1` 周前的那个周一到今天（今天之后的格子不给），每天的秒数（含进行中的段）和 0–4 档。
 */
export function heatmap(save: Save, now: number, cal: Calendar, weeks = HEATMAP_WEEKS): HeatDay[] {
  const today = cal.dayKey(now);
  const first = addDays(today, -weekdayOf(today) - 7 * (weeks - 1));
  const live = activeSecondsByDay(save, now, cal);
  const out: HeatDay[] = [];
  for (let i = 0, day = first; day <= today; i++, day = addDays(day, 1)) {
    const seconds = Math.min(DAY_SECONDS_MAX, (save.daily[day]?.focusSeconds ?? 0) + (live.get(day) ?? 0));
    out.push({ day, seconds, level: heatLevel(seconds), weekday: i % 7, week: Math.floor(i / 7) });
  }
  return out;
}

export type FocusStats = { todaySeconds: number; weekSeconds: number; totalSeconds: number; streak: number; checkedInToday: boolean };

/** 主页的统计：今日 / 本周（周一开始）/ 累计专注秒数（都含进行中的段）、连续打卡天数、今天打卡了没有。 */
export function focusStats(save: Save, now: number, cal: Calendar): FocusStats {
  const today = cal.dayKey(now);
  const monday = addDays(today, -weekdayOf(today));
  const live = activeSecondsByDay(save, now, cal);
  const sec = (day: DayKey) => (save.daily[day]?.focusSeconds ?? 0) + (live.get(day) ?? 0);
  let week = 0;
  let total = 0;
  const days = new Set([...Object.keys(save.daily), ...live.keys()]);
  for (const day of days) {
    const s = sec(day);
    total += s;
    if (day >= monday && day <= today) week += s;
  }
  return { todaySeconds: sec(today), weekSeconds: week, totalSeconds: total, streak: streak(save, now, cal), checkedInToday: save.daily[today]?.checkedIn ?? false };
}
