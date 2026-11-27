/** 只给 src/game/ 的测试用的小工具：固定时区的日历、内存存储、深度冻结、一份空白存档。 */
import { zonedCalendar } from "./calendar";
import { createRng } from "./rng";
import { type Save, type StorageLike, createSave } from "./save";

/** UTC+8，没有夏令时。 */
export const SHANGHAI = zonedCalendar("Asia/Shanghai");
/** 固定 UTC−5（IANA 的 Etc/GMT+5 符号是反的）。 */
export const UTC_MINUS_5 = zonedCalendar("Etc/GMT+5");
/** UTC−5 / 夏令时 UTC−4。 */
export const NEW_YORK = zonedCalendar("America/New_York");

const H = 3_600_000;
/** 上海本地时间 → 时间戳。 */
export const sh = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, mo - 1, d, h, mi, s, ms) - 8 * H;
/** UTC−5 本地时间 → 时间戳。 */
export const m5 = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, mo - 1, d, h, mi, s, ms) + 5 * H;

export const MIN = 60_000;

/** 递归冻结：被测函数要是就地改了输入，严格模式下会直接抛错。 */
export function deepFreeze<T>(x: T): T {
  if (typeof x === "object" && x !== null && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

/** 一份空白存档（英文、固定种子的名字）。 */
export const blankSave = (): Save => createSave({ random: createRng(1), lang: "en" });

/** 内存里的 Web Storage（带 key / length）。 */
export function memStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string>; writes: number } {
  const data = new Map(Object.entries(initial));
  const s = {
    data,
    writes: 0,
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      s.writes++;
      data.set(k, String(v));
    },
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
  return s;
}
