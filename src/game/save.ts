/**
 * 存档（规格 7.3）：类型、新存档、读取时的结构校验与修复、节流写入。
 *
 * ── 更新方式：不可变 ──
 * src/game/ 里所有改存档的函数都**返回一个新的 Save**，从不就地修改传进来的对象；没改动的部分（数组、对象）
 * 与旧存档共享。没有任何变化时返回原对象本身（调用方可以用 `===` 判断要不要写盘 / 重画）。
 * 测试会把输入深度冻结来保证这一点。
 *
 * ── 读取：什么时候"修"，什么时候"整份作废" ──
 * 整份作废（原始字符串存到 `seaside-study.v1.backup-<ms>`，返回新存档，status = "reset"）：
 *   不是合法 JSON；顶层不是对象（数组、数字、null…）；`schemaVersion` 不是 1（包括未来的版本——不认识就不猜）。
 * 其余逐字段修（原始字符串同样备份一份，status = "repaired"，problems 里写修了什么）：
 *   - profile：名字不合法（不是字符串 / 空 / 超过 16 字）→ 重新随机；外观 → validateLook 逐项回退；语言不认识 → 跟随浏览器。
 *   - settings：每一项不合法就回退默认值；音量夹到 [0, 1]。
 *   - tasks / sessions / wallNotes：单条不合法（缺字段、类型错、时间戳不是有限数、id 重复）就丢掉这一条，其余保留；
 *     文字超长截断；数组超过上限只留最新的那些（按时间）。会话指向不存在的事项 → taskId 置 null。
 *   - daily：键不是真实日期或值不合法的那一天丢掉；秒数夹到 [0, 90000]（一天最长 25 小时）。
 *   - activeSession：不合法 → null（这一段丢掉）；lastSeenMs 早于 startMs → 改成 startMs。
 * 认识的字段之外多出来的字段静默忽略，不算问题。
 * 修过或作废之后立刻把干净的存档写回主键（下次读取就不会再备份一次）；备份最多留 3 份（旧的删掉）。
 *
 * ── 存储不可用 ──
 * 取 storage 本身抛错、getItem 抛错、写回抛错 → 本次会话用内存存档，`volatile: true`（界面提示"关闭页面后记录不会保留"）。
 * src/game/ 不碰 window / localStorage：调用方把 `() => window.localStorage` 传进来。
 */
import { type AvatarSpec, DEFAULT_AVATAR, validateLook } from "../avatar/looks";
import { type Lang, detectLang, isLang } from "../i18n/strings";
import { type DayKey, isDayKey } from "./calendar";
import { randomName } from "./names";
import { graphemeCount, normalizeLine, normalizeMultiline, truncateGraphemes } from "./text";

export const SAVE_KEY = "seaside-study.v1";
export const BACKUP_PREFIX = `${SAVE_KEY}.backup-`;
export const SCHEMA_VERSION = 1;

/** 名字最多 16 字（规格 3.6）。 */
export const NAME_MAX = 16;
/** 专注内容（事项）最多 40 字（规格 3.1）。 */
export const TASK_TEXT_MAX = 40;
/** 便利贴最多 100 字（规格 6.4）。 */
export const WALL_TEXT_MAX = 100;
/** 便利贴颜色数（颜色本身由界面决定，这里只存 0..4 的索引）。 */
export const WALL_COLORS = 5;

/** 各数组的上限（读取时超过就只留最新的；写入时 sessions 超过也丢最旧的）。 */
export const LIMITS = { tasks: 2000, sessions: 5000, wallNotes: 50, dailyDays: 20000, backups: 3 } as const;
/** 一天最多 25 小时（夏令时结束那天）。 */
export const DAY_SECONDS_MAX = 25 * 3600;
/** 合法时间戳的范围（JS Date 的范围）。 */
const MS_MAX = 8.64e15;

export type PomodoroMode = "off" | "25/5" | "50/10";
export const POMODORO_MODES: readonly PomodoroMode[] = ["off", "25/5", "50/10"];
export type EndReason = "rest" | "close" | "afk";

export type Task = { id: string; text: string; createdMs: number; doneMs: number | null; totalSeconds: number };
export type Session = { id: string; taskId: string | null; startMs: number; endMs: number; endReason: EndReason };
export type DayRecord = { focusSeconds: number; checkedIn: boolean };
export type WallNote = { id: string; text: string; color: number; createdMs: number };
export type ActiveSession = { taskId: string | null; startMs: number; lastSeenMs: number };
/** 画质（M5 批次 B，app/quality.ts）：auto = 卡顿时自动降档、流畅时回升；其余 = 固定在那一档。 */
export type QualitySetting = "auto" | "high" | "medium" | "low";
export const QUALITY_SETTINGS: readonly QualitySetting[] = ["auto", "high", "medium", "low"];
/**
 * fps（2026-11-28 手机与平板适配）：整体的帧率上限（不只是专注时）。不写 = 跟着设备：触屏设备 30、桌面 60（不限）。
 * 只有在设置里点过才写进存档，所以桌面的存档和以前逐字节相同；旧存档没有这个字段，读进来也不补。
 */
export type Settings = { pomodoro: PomodoroMode; focusFps: 30 | 60; volumes: { music: number; waves: number; rain: number }; quality: QualitySetting; fps?: 30 | 60 };
export type Profile = { name: string; avatar: AvatarSpec; lang: Lang };

export type Save = {
  schemaVersion: 1;
  profile: Profile;
  settings: Settings;
  tasks: Task[];
  sessions: Session[];
  daily: Record<DayKey, DayRecord>;
  wallNotes: WallNote[];
  activeSession: ActiveSession | null;
};

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  pomodoro: "off",
  focusFps: 30,
  volumes: Object.freeze({ music: 0.5, waves: 0.6, rain: 0 }),
  quality: "auto",
}) as Settings;

/** 存储：只用到 Web Storage 的这几个方法（key / length 可选，用来清理旧备份）。 */
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key?(index: number): string | null;
  readonly length?: number;
};

export type NewSaveOptions = { random: () => number; browserLang?: string; lang?: Lang };

/** 全新的存档：随机名字（按语言）、默认外观、语言跟随浏览器、默认设置、什么记录都没有。 */
export function createSave(opts: NewSaveOptions): Save {
  const lang = opts.lang ?? detectLang(opts.browserLang);
  return {
    schemaVersion: 1,
    profile: { name: randomName(lang, opts.random), avatar: validateLook(DEFAULT_AVATAR), lang },
    settings: { ...DEFAULT_SETTINGS, volumes: { ...DEFAULT_SETTINGS.volumes } },
    tasks: [],
    sessions: [],
    daily: {},
    wallNotes: [],
    activeSession: null,
  };
}

/** 一个不和 taken 里任何 id 重复的新 id：`<前缀>-<时间戳 36 进制>`，撞了就加 `-2`、`-3`…（确定的，不用随机数）。 */
export function newId(prefix: string, now: number, taken: (id: string) => boolean): string {
  const base = `${prefix}-${Math.max(0, Math.floor(now)).toString(36)}`;
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
}

// ───────────────────────────── 校验 ─────────────────────────────

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isMs = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= MS_MAX;
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 64;
const clamp01 = (x: unknown, fallback: number): number => (typeof x === "number" && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : fallback);

/** 名字是否合法（规范化之后 1–16 字）。 */
export const isValidName = (x: unknown): x is string => typeof x === "string" && normalizeLine(x).length > 0 && graphemeCount(normalizeLine(x)) <= NAME_MAX;

/** 只留最新的 n 条（按 time 降序挑，再按原顺序排回去）。 */
function keepNewest<T>(items: T[], n: number, time: (t: T) => number): T[] {
  if (items.length <= n) return items;
  const keep = new Set(items.slice().sort((a, b) => time(b) - time(a)).slice(0, n));
  return items.filter((t) => keep.has(t));
}

type Ctx = { problems: string[]; random: () => number; browserLang?: string };

function validateProfile(x: unknown, ctx: Ctx): Profile {
  const o = isObj(x) ? x : (ctx.problems.push("profile: not an object"), {} as Record<string, unknown>);
  // 五种语言（2026-11-28）；旧存档的 "zh" / "en" 原样读。未知值 → 按浏览器语言检测，记为问题（备份、回写）
  const lang: Lang = isLang(o.lang) ? o.lang : (ctx.problems.push("profile.lang"), detectLang(ctx.browserLang));
  const name = isValidName(o.name) ? normalizeLine(o.name) : (ctx.problems.push("profile.name"), randomName(lang, ctx.random));
  const avatar = validateLook(o.avatar);
  const raw = isObj(o.avatar) ? o.avatar : {};
  const same =
    avatar.hair === raw.hair && avatar.hairColor === raw.hairColor && avatar.skin === raw.skin && avatar.top === raw.top && avatar.bottom === raw.bottom &&
    Array.isArray(raw.acc) && raw.acc.length === avatar.acc.length && avatar.acc.every((a, i) => raw.acc && (raw.acc as unknown[])[i] === a);
  if (!same) ctx.problems.push("profile.avatar");
  return { name, avatar, lang };
}

function validateSettings(x: unknown, ctx: Ctx): Settings {
  const o = isObj(x) ? x : (ctx.problems.push("settings: not an object"), {} as Record<string, unknown>);
  const pomodoro = POMODORO_MODES.includes(o.pomodoro as PomodoroMode) ? (o.pomodoro as PomodoroMode) : (ctx.problems.push("settings.pomodoro"), DEFAULT_SETTINGS.pomodoro);
  const focusFps = o.focusFps === 30 || o.focusFps === 60 ? o.focusFps : (ctx.problems.push("settings.focusFps"), DEFAULT_SETTINGS.focusFps);
  const v = isObj(o.volumes) ? o.volumes : (ctx.problems.push("settings.volumes"), {} as Record<string, unknown>);
  const d = DEFAULT_SETTINGS.volumes;
  const volumes = { music: clamp01(v.music, d.music), waves: clamp01(v.waves, d.waves), rain: clamp01(v.rain, d.rain) };
  if (volumes.music !== v.music || volumes.waves !== v.waves || volumes.rain !== v.rain) ctx.problems.push("settings.volumes values");
  // M5 加的字段：M4 及更早的存档没有它，补默认值、不算损坏（不备份、照常 "loaded"）；有但不认识才算要修的
  const quality =
    o.quality === undefined ? DEFAULT_SETTINGS.quality : QUALITY_SETTINGS.includes(o.quality as QualitySetting) ? (o.quality as QualitySetting) : (ctx.problems.push("settings.quality"), DEFAULT_SETTINGS.quality);
  // 2026-11-28：fps 可以不写（= 跟着设备）；写了但不是 30 / 60 → 去掉（跟着设备），记一个问题
  if (o.fps === undefined) return { pomodoro, focusFps, volumes, quality };
  if (o.fps === 30 || o.fps === 60) return { pomodoro, focusFps, volumes, quality, fps: o.fps };
  ctx.problems.push("settings.fps");
  return { pomodoro, focusFps, volumes, quality };
}

/** 数组字段的通用流程：不是数组 → 空；逐条校验，不合法丢掉；id 去重；超过上限留最新。 */
function validateList<T extends { id: string }>(field: string, x: unknown, ctx: Ctx, one: (o: Record<string, unknown>) => T | null, max: number, time: (t: T) => number): T[] {
  if (x === undefined) return (ctx.problems.push(`${field}: missing`), []);
  if (!Array.isArray(x)) return (ctx.problems.push(`${field}: not an array`), []);
  const seen = new Set<string>();
  const out: T[] = [];
  let dropped = 0;
  for (const item of x) {
    const v = isObj(item) ? one(item) : null;
    if (!v || seen.has(v.id)) {
      dropped++;
      continue;
    }
    seen.add(v.id);
    out.push(v);
  }
  if (dropped) ctx.problems.push(`${field}: dropped ${dropped}`);
  if (out.length > max) ctx.problems.push(`${field}: over ${max}`);
  return keepNewest(out, max, time);
}

function validateTask(o: Record<string, unknown>, ctx: Ctx): Task | null {
  if (!isId(o.id) || typeof o.text !== "string" || !isMs(o.createdMs)) return null;
  const text = normalizeLine(o.text);
  if (!text) return null;
  const short = truncateGraphemes(text, TASK_TEXT_MAX);
  if (short !== o.text) ctx.problems.push("task text normalised");
  const doneMs = o.doneMs === null || o.doneMs === undefined ? null : isMs(o.doneMs) ? o.doneMs : undefined;
  if (doneMs === undefined) return null;
  const total = typeof o.totalSeconds === "number" && Number.isFinite(o.totalSeconds) ? Math.max(0, Math.floor(o.totalSeconds)) : null;
  if (total === null) return null;
  return { id: o.id, text: short, createdMs: o.createdMs, doneMs, totalSeconds: total };
}

const END_REASONS: readonly EndReason[] = ["rest", "close", "afk"];
function validateSession(o: Record<string, unknown>): Session | null {
  if (!isId(o.id) || !isMs(o.startMs) || !isMs(o.endMs) || o.endMs < o.startMs) return null;
  if (!END_REASONS.includes(o.endReason as EndReason)) return null;
  const taskId = o.taskId === null || o.taskId === undefined ? null : isId(o.taskId) ? o.taskId : undefined;
  if (taskId === undefined) return null;
  return { id: o.id, taskId, startMs: o.startMs, endMs: o.endMs, endReason: o.endReason as EndReason };
}

function validateWallNote(o: Record<string, unknown>, ctx: Ctx): WallNote | null {
  if (!isId(o.id) || typeof o.text !== "string" || !isMs(o.createdMs)) return null;
  const text = normalizeMultiline(o.text);
  if (!text) return null;
  const short = truncateGraphemes(text, WALL_TEXT_MAX);
  if (short !== o.text) ctx.problems.push("wall note text normalised");
  const color = typeof o.color === "number" && Number.isInteger(o.color) && o.color >= 0 && o.color < WALL_COLORS ? o.color : (ctx.problems.push("wall note colour"), 0);
  return { id: o.id, text: short, color, createdMs: o.createdMs };
}

function validateDaily(x: unknown, ctx: Ctx): Record<DayKey, DayRecord> {
  if (!isObj(x)) return (ctx.problems.push("daily: not an object"), {});
  const entries: Array<[DayKey, DayRecord]> = [];
  let dropped = 0;
  for (const [key, v] of Object.entries(x)) {
    if (!isDayKey(key) || !isObj(v) || typeof v.focusSeconds !== "number" || !Number.isFinite(v.focusSeconds)) {
      dropped++;
      continue;
    }
    const focusSeconds = Math.min(DAY_SECONDS_MAX, Math.max(0, Math.floor(v.focusSeconds)));
    if (focusSeconds !== v.focusSeconds) ctx.problems.push(`daily ${key}: seconds clamped`);
    const checkedIn = typeof v.checkedIn === "boolean" ? v.checkedIn : (ctx.problems.push(`daily ${key}: checkedIn`), focusSeconds >= 25 * 60);
    entries.push([key, { focusSeconds, checkedIn }]);
  }
  if (dropped) ctx.problems.push(`daily: dropped ${dropped}`);
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (entries.length > LIMITS.dailyDays) ctx.problems.push(`daily: over ${LIMITS.dailyDays}`);
  return Object.fromEntries(entries.slice(-LIMITS.dailyDays));
}

function validateActive(x: unknown, taskIds: Set<string>, ctx: Ctx): ActiveSession | null {
  if (x === null) return null;
  if (!isObj(x) || !isMs(x.startMs) || !isMs(x.lastSeenMs)) return (ctx.problems.push("activeSession"), null);
  let taskId = x.taskId === null || x.taskId === undefined ? null : isId(x.taskId) ? x.taskId : undefined;
  if (taskId === undefined) return (ctx.problems.push("activeSession.taskId"), null);
  if (taskId !== null && !taskIds.has(taskId)) {
    ctx.problems.push("activeSession.taskId dangling");
    taskId = null;
  }
  if (x.lastSeenMs < x.startMs) ctx.problems.push("activeSession.lastSeenMs");
  return { taskId, startMs: x.startMs, lastSeenMs: Math.max(x.startMs, x.lastSeenMs) };
}

export type ValidateResult = { save: Save; problems: string[] } | { save: null; problems: string[] };

/**
 * 结构校验一份已经解析过的 JSON（见文件顶部的"修 / 作废"边界）。作废时 save = null。
 * random / browserLang 只在要重新生成名字或语言时用。
 */
export function validateSave(x: unknown, opts: { random: () => number; browserLang?: string }): ValidateResult {
  if (!isObj(x)) return { save: null, problems: ["root: not an object"] };
  if (x.schemaVersion !== SCHEMA_VERSION) return { save: null, problems: [`schemaVersion: ${JSON.stringify(x.schemaVersion)}`] };
  const ctx: Ctx = { problems: [], random: opts.random, browserLang: opts.browserLang };
  const profile = validateProfile(x.profile, ctx);
  const settings = validateSettings(x.settings, ctx);
  const tasks = validateList("tasks", x.tasks, ctx, (o) => validateTask(o, ctx), LIMITS.tasks, (t) => t.createdMs);
  const taskIds = new Set(tasks.map((t) => t.id));
  let sessions = validateList("sessions", x.sessions, ctx, validateSession, LIMITS.sessions, (s) => s.startMs);
  if (sessions.some((s) => s.taskId !== null && !taskIds.has(s.taskId))) {
    ctx.problems.push("sessions: dangling taskId");
    sessions = sessions.map((s) => (s.taskId !== null && !taskIds.has(s.taskId) ? { ...s, taskId: null } : s));
  }
  const daily = validateDaily(x.daily, ctx);
  const wallNotes = validateList("wallNotes", x.wallNotes, ctx, (o) => validateWallNote(o, ctx), LIMITS.wallNotes, (n) => n.createdMs);
  const activeSession = x.activeSession === undefined ? (ctx.problems.push("activeSession: missing"), null) : validateActive(x.activeSession, taskIds, ctx);
  return { save: { schemaVersion: 1, profile, settings, tasks, sessions, daily, wallNotes, activeSession }, problems: ctx.problems };
}

// ───────────────────────────── 读取 ─────────────────────────────

export type LoadStatus = "new" | "loaded" | "repaired" | "reset";
export type LoadResult = {
  save: Save;
  /** true = 存储用不了，这次的记录只在内存里。 */
  volatile: boolean;
  status: LoadStatus;
  /** 原始字符串备份到了哪个键（修过或作废时；备份写不进去时为 null）。 */
  backupKey: string | null;
  /** 修了 / 作废的原因（调试和测试用）。 */
  problems: string[];
  /**
   * 读完之后存储里那份存档的原始文本：读到就原样用（不回写的老存档，例如 M4 没有 settings.quality 的，也是读到的那份），
   * 新建 / 修过 / 作废重来时是写回去的那份；存储用不了或写回失败时 null。交给写入器的 initialText，用来判断"别的页面写过没有"。
   */
  raw: string | null;
};

export type LoadOptions = { now: number; random: () => number; browserLang?: string };

const tryCall = <T>(fn: () => T): { ok: true; value: T } | { ok: false } => {
  try {
    return { ok: true, value: fn() };
  } catch {
    return { ok: false };
  }
};

/** 删掉多余的旧备份（storage 支持 key / length 时），只留最新的 LIMITS.backups 份。 */
function pruneBackups(storage: StorageLike): void {
  if (typeof storage.key !== "function" || typeof storage.length !== "number") return;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(BACKUP_PREFIX)) keys.push(k);
  }
  const ms = (k: string) => Number(k.slice(BACKUP_PREFIX.length).split("-")[0]) || 0;
  keys.sort((a, b) => ms(b) - ms(a));
  for (const k of keys.slice(LIMITS.backups)) storage.removeItem(k);
}

/**
 * 读存档。面对任何输入都不抛错。storage 可以是对象、取对象的函数（取的时候可能抛错：隐私模式）或 null（= 不可用）。
 */
export function loadSave(storage: StorageLike | (() => StorageLike | null) | null, opts: LoadOptions): LoadResult {
  const fresh = (status: LoadStatus, problems: string[], backupKey: string | null = null, volatile = false): LoadResult => ({
    save: createSave(opts),
    volatile,
    status,
    backupKey,
    problems,
    raw: null,
  });

  const got = typeof storage === "function" ? tryCall(storage) : { ok: true as const, value: storage };
  const store = got.ok ? got.value : null;
  if (!store) return fresh("new", ["storage unavailable"], null, true);
  const read = tryCall(() => store.getItem(SAVE_KEY));
  if (!read.ok) return fresh("new", ["storage unavailable"], null, true);
  const raw = read.value;

  let result: LoadResult;
  if (typeof raw !== "string") {
    result = fresh("new", []);
  } else {
    const parsed = tryCall(() => JSON.parse(raw) as unknown);
    const v = parsed.ok ? validateSave(parsed.value, opts) : { save: null, problems: ["not JSON"] };
    if (v.save && v.problems.length === 0) return { save: v.save, volatile: false, status: "loaded", backupKey: null, problems: [], raw };
    const backupKey = `${BACKUP_PREFIX}${Math.floor(opts.now)}`;
    const backedUp = tryCall(() => {
      store.setItem(backupKey, raw);
      pruneBackups(store);
    }).ok;
    result = v.save
      ? { save: v.save, volatile: false, status: "repaired", backupKey: backedUp ? backupKey : null, problems: v.problems, raw: null }
      : fresh("reset", v.problems, backedUp ? backupKey : null);
  }
  // 新的、修过的、作废重来的：马上写回，名字不会每次刷新都变，也不会重复备份。
  const text = JSON.stringify(result.save);
  if (!tryCall(() => store.setItem(SAVE_KEY, text)).ok) result = { ...result, volatile: true, problems: [...result.problems, "write failed"], raw: null };
  else result = { ...result, raw: text };
  return result;
}

// ───────────────────────────── 写入 ─────────────────────────────

export type SaveWriter = {
  /** 记下最新的存档；delayMs 之内的多次调用只写最后一次。 */
  save(s: Save): void;
  /** 立刻写掉还没写的（关页面时用）。 */
  flush(): void;
  /** 有没有等着写的。 */
  readonly pending: boolean;
  /** 最近一次写入失败了（配额满、隐私模式）：界面据此提示记录不会保留。 */
  readonly failed: boolean;
  /**
   * 本页最后一次读到或写入的存档原始文本（initialText，之后每次写成功的那串）。和存储里现在的比较，就知道别的页面写过没有——
   * 不能拿内存里的存档 JSON.stringify 去比：读进来时补了缺省值（例如 M4 存档没有 settings.quality）而没回写的话，两边本来就不一样。
   */
  readonly lastText: string | null;
  /** 取消还没写的定时器（不写），之后的 save / flush 也都不再写（页面要用磁盘上的新存档重新加载时，旧的内存存档不能再写回去）。 */
  dispose(): void;
};

export type WriterOptions = {
  /** 读存档时读到 / 写回的原始文本（LoadResult.raw）。 */
  initialText?: string | null;
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onError?: (error: unknown) => void;
};

/**
 * 节流写入：同一轮（delayMs，默认 300 ms；0 = 同一个事件循环任务里合并）里多次 save() 只写一次。
 * storage 为 null（存储不可用）时什么都不写。定时器可以注入（测试用假定时器）。
 */
export function createSaveWriter(storage: StorageLike | null, opts: WriterOptions = {}): SaveWriter {
  const delayMs = opts.delayMs ?? 300;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  let latest: Save | null = null;
  let timer: unknown = null;
  let failed = false;
  let disposed = false;
  let lastText: string | null = opts.initialText ?? null;
  const write = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (!latest || !storage || disposed) {
      latest = null;
      return;
    }
    const s = latest;
    latest = null;
    try {
      const text = JSON.stringify(s);
      storage.setItem(SAVE_KEY, text);
      lastText = text;
      failed = false;
    } catch (e) {
      failed = true;
      opts.onError?.(e);
    }
  };
  return {
    save(s) {
      if (!storage || disposed) return;
      latest = s;
      if (timer === null) timer = setTimer(write, delayMs);
    },
    flush: write,
    get pending() {
      return latest !== null;
    },
    get failed() {
      return failed;
    },
    get lastText() {
      return lastText;
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      latest = null;
    },
  };
}
