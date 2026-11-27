/**
 * 日期边界（规格 3.5、6.1："浏览器本地时区"的午夜、`YYYY-MM-DD` 的日期键）。
 *
 * 全部玩法函数都接收一个 `Calendar`，不自己读时区：默认 `localCalendar()` = 浏览器本地时区，测试里用
 * `zonedCalendar("Asia/Shanghai")` / `zonedCalendar("America/New_York")` 之类固定下来，不依赖跑测试的机器。
 *
 * 用 IANA 时区 + Intl 算"本地日期"，不是"固定偏移 × 24 小时"：夏令时那天是 23 或 25 小时，午夜照样落在本地 00:00。
 * 日期键之间的加减（热力图、连续天数、本周）只做公历日期运算（`addDays`），和时区无关。
 */

/** 本地日期键 `YYYY-MM-DD`。字符串比较 = 日期先后。 */
export type DayKey = string;

export type Calendar = {
  /** 时间戳所在的本地日期。 */
  dayKey(ms: number): DayKey;
  /** 时间戳所在那一天的第一个毫秒（本地 00:00；那天 00:00 不存在时是这一天实际开始的时刻）。 */
  startOfDay(ms: number): number;
  /** 下一个本地日期的第一个毫秒（> ms）。 */
  nextMidnight(ms: number): number;
};

const HOUR = 3_600_000;

type Parts = { y: number; m: number; d: number; h: number; mi: number; s: number };

const pad2 = (n: number) => (n < 10 ? "0" : "") + n;
export const keyOf = (y: number, m: number, d: number): DayKey => `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;

/**
 * 某个 IANA 时区（undefined = 运行环境的本地时区）的日历。startOfDay 先用时区偏移直接算，
 * 算出来的点不满足"是这一天、前一毫秒不是这一天"时退回二分查找，所以午夜被跳过的时区也对。
 */
export function zonedCalendar(timeZone?: string): Calendar {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = (ms: number): Parts => {
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(ms)) if (part.type !== "literal") p[part.type] = Number(part.value);
    return { y: p.year!, m: p.month!, d: p.day!, h: p.hour! % 24, mi: p.minute!, s: p.second! };
  };
  const dayKey = (ms: number): DayKey => {
    const p = parts(ms);
    return keyOf(p.y, p.m, p.d);
  };
  const offset = (ms: number) => {
    const p = parts(ms);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
  };
  const cache = new Map<DayKey, number>();
  const startOfDay = (ms: number): number => {
    const p = parts(ms);
    const key = keyOf(p.y, p.m, p.d);
    const hit = cache.get(key);
    if (hit !== undefined && hit <= ms) return hit;
    const midnightAsUtc = Date.UTC(p.y, p.m - 1, p.d);
    let start = midnightAsUtc - offset(ms);
    start = midnightAsUtc - offset(start);
    if (!(start <= ms && dayKey(start) === key && dayKey(start - 1) !== key)) {
      // 午夜不存在（夏令时在 00:00 跳）之类：二分找这一天的第一个毫秒（一天最长 25 小时，50 小时前一定是更早的日期）。
      let lo = ms - 50 * HOUR;
      let hi = ms;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (dayKey(mid) === key) hi = mid;
        else lo = mid;
      }
      start = hi;
    }
    if (cache.size > 512) cache.clear();
    cache.set(key, start);
    return start;
  };
  // 一天长 23–25 小时：今天开始后 26 小时一定落在明天里。
  const nextMidnight = (ms: number): number => {
    const next = startOfDay(startOfDay(ms) + 26 * HOUR);
    return next > ms ? next : ms + 1;
  };
  return { dayKey, startOfDay, nextMidnight };
}

/** 浏览器本地时区（默认实现）。 */
export const localCalendar = (): Calendar => zonedCalendar(undefined);

/** 日期键 → [年, 月, 日]。 */
const ymd = (key: DayKey): [number, number, number] => {
  const [y, m, d] = key.split("-").map(Number);
  return [y!, m!, d!];
};

/** 日期键加减天数（公历运算，与时区无关）。 */
export function addDays(key: DayKey, days: number): DayKey {
  const [y, m, d] = ymd(key);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** 星期几：0 = 周一 … 6 = 周日。 */
export function weekdayOf(key: DayKey): number {
  const [y, m, d] = ymd(key);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** 两个日期键相差几天（b − a）。 */
export function daysBetween(a: DayKey, b: DayKey): number {
  const [y1, m1, d1] = ymd(a);
  const [y2, m2, d2] = ymd(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / (24 * HOUR));
}

/** 是不是一个真实存在的 `YYYY-MM-DD`。 */
export function isDayKey(x: unknown): x is DayKey {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = ymd(x);
  return m >= 1 && m <= 12 && d >= 1 && addDays(x, 0) === x && y >= 1970;
}

/**
 * 把 [startMs, endMs) 按本地日期拆开，返回每天的整秒数。秒数按"从开头累计的整秒"之差算：各天加起来正好是
 * floor((end − start) / 1000)，不会因为每天各自取整多出或少掉一秒。没有长度时返回空数组。
 */
export function splitSecondsByDay(startMs: number, endMs: number, cal: Calendar): Array<{ day: DayKey; seconds: number }> {
  const out: Array<{ day: DayKey; seconds: number }> = [];
  if (!(endMs > startMs)) return out;
  let cur = startMs;
  let doneSec = 0;
  for (let guard = 0; cur < endMs && guard < 100_000; guard++) {
    let next = Math.min(endMs, cal.nextMidnight(cur));
    if (!(next > cur)) next = endMs;
    const cumSec = Math.floor((next - startMs) / 1000);
    const day = cal.dayKey(cur);
    const seconds = cumSec - doneSec;
    doneSec = cumSec;
    const last = out[out.length - 1];
    if (last && last.day === day) last.seconds += seconds;
    else if (seconds > 0) out.push({ day, seconds });
    cur = next;
  }
  return out;
}
