/**
 * 计时（规格 6.1）。全部纯函数：时间由调用方传进来（毫秒时间戳），日期边界由 Calendar 决定。
 *
 * - 时长 = 结束时间戳 − 开始时间戳，不按帧累计；标签页在后台时也准确。
 * - 少于 10 秒的段丢弃（不记会话、不加时长，但 activeSession 照样清掉）。
 * - 跨本地午夜的段按日期拆开分别累加到 daily；事项的 totalSeconds 加整段。
 * - 每结束一段写一条 sessions；连续两段之间不合并。
 * - 心跳：专注期间调用方每 15 秒调一次 heartbeat（并写盘）；下次打开页面时 recoverOnLoad 以最后在线时间补记。
 */
import { type Calendar, type DayKey, splitSecondsByDay } from "./calendar";
import { markCheckIns } from "./checkin";
import { type EndReason, type Save, type Session, DAY_SECONDS_MAX, LIMITS, newId } from "./save";

/** 少于这么长的专注段丢弃。 */
export const MIN_SEGMENT_MS = 10_000;
/** 心跳间隔（调用方负责定时）。 */
export const HEARTBEAT_MS = 15_000;

export type FocusEnd = {
  save: Save;
  /** 写下的会话；没有进行中的段或这一段太短被丢弃时为 null。 */
  session: Session | null;
  /** 结束的这一段关联的事项（即使这一段被丢弃也给出，界面据此决定要不要问"完成了吗？"）。 */
  taskId: string | null;
  /** 记下的整秒数（丢弃时 0）。 */
  seconds: number;
  /** 因为这一段而刚刚打卡的日期（可能含跨午夜的前一天）。 */
  newlyCheckedIn: DayKey[];
};

/** 正在进行的段已经专注了多久（毫秒，没有时 0）。 */
export function activeElapsedMs(save: Save, now: number): number {
  const a = save.activeSession;
  return a ? Math.max(0, now - a.startMs) : 0;
}

/**
 * 开始一段专注。taskId 必须是存档里的事项（不存在就当没写内容：null）。
 * 已经有一段在进行时，先以 now 结束它（endReason "rest"）再开始新的——不会有两段同时进行。
 */
export function startFocus(save: Save, now: number, taskId: string | null, cal: Calendar): Save {
  const base = save.activeSession ? endFocus(save, now, "rest", cal).save : save;
  const id = taskId !== null && base.tasks.some((t) => t.id === taskId) ? taskId : null;
  return { ...base, activeSession: { taskId: id, startMs: now, lastSeenMs: now } };
}

/**
 * 结束正在进行的那段专注。endMs 是这一段的结束时刻：点"休息"时是现在；"还在吗"超时是弹窗时刻；关页面补记是最后在线时间。
 * endMs 早于开始时间（时钟被往回调）按 0 秒处理，即丢弃。没有进行中的段时原样返回。
 */
export function endFocus(save: Save, endMs: number, reason: EndReason, cal: Calendar): FocusEnd {
  const a = save.activeSession;
  if (!a) return { save, session: null, taskId: null, seconds: 0, newlyCheckedIn: [] };
  const end = Number.isFinite(endMs) ? Math.max(a.startMs, endMs) : a.lastSeenMs;
  const taskId = a.taskId !== null && save.tasks.some((t) => t.id === a.taskId) ? a.taskId : null;
  const cleared: Save = { ...save, activeSession: null };
  if (end - a.startMs < MIN_SEGMENT_MS) return { save: cleared, session: null, taskId, seconds: 0, newlyCheckedIn: [] };

  const parts = splitSecondsByDay(a.startMs, end, cal);
  const seconds = Math.floor((end - a.startMs) / 1000);
  const daily = { ...save.daily };
  for (const p of parts) {
    const prev = daily[p.day] ?? { focusSeconds: 0, checkedIn: false };
    daily[p.day] = { focusSeconds: Math.min(DAY_SECONDS_MAX, prev.focusSeconds + p.seconds), checkedIn: prev.checkedIn };
  }
  const marked = markCheckIns(daily, parts.map((p) => p.day));

  const ids = new Set(save.sessions.map((s) => s.id));
  const session: Session = { id: newId("s", a.startMs, (id) => ids.has(id)), taskId, startMs: a.startMs, endMs: end, endReason: reason };
  const sessions = [...save.sessions, session];
  if (sessions.length > LIMITS.sessions) sessions.splice(0, sessions.length - LIMITS.sessions);
  const tasks = taskId === null ? save.tasks : save.tasks.map((t) => (t.id === taskId ? { ...t, totalSeconds: t.totalSeconds + seconds } : t));

  return { save: { ...cleared, daily: marked.daily, sessions, tasks }, session, taskId, seconds, newlyCheckedIn: marked.newly };
}

/** 心跳：把 activeSession.lastSeenMs 推到 now（只往前推）。没有进行中的段或时间没往前走时原样返回。 */
export function heartbeat(save: Save, now: number): Save {
  const a = save.activeSession;
  if (!a || !(now > a.lastSeenMs)) return save;
  return { ...save, activeSession: { ...a, lastSeenMs: now } };
}

/** 打开页面时：有未结束的段就以最后在线时间为结束时间补记（endReason "close"）。没有时原样返回。 */
export function recoverOnLoad(save: Save, cal: Calendar): FocusEnd {
  const a = save.activeSession;
  if (!a) return { save, session: null, taskId: null, seconds: 0, newlyCheckedIn: [] };
  return endFocus(save, a.lastSeenMs, "close", cal);
}
