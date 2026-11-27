/**
 * 事项与完成记录（规格 6.2）。
 *
 * - 专注卡片里写的内容对应一个事项；不写内容（空白）的专注段不关联事项。
 * - 写的内容和某个**进行中**事项的文字相同 → 续接那个事项（时长累加到它）；否则新建一个。
 *   "相同"= 规范化后（去首尾空白、连续空白合成一个空格）逐字相等，区分大小写。和已完成事项同文字 → 新事项。
 * - 改成不同文字 = 新事项，原事项留在进行中（就是上一条的自然结果）。
 * - 结束专注时"完成了" → completeTask；"还没" → 什么都不做（事项保持进行中，下次预填它）。
 * - 进行中的事项可以手动标完成（completeTask）或删除（deleteTask）。已完成的事项不能删（完成记录不丢）。
 * - 专注卡片的预填 = 最近活动过的进行中事项（最后一次专注的结束时刻，没专注过就按创建时刻）。
 * - 内容 ≤ 40 字，按用户看到的字符数（emoji 算 1）。
 */
import { type Calendar, type DayKey } from "./calendar";
import { type Save, type Task, TASK_TEXT_MAX, newId } from "./save";
import { graphemeCount, normalizeLine } from "./text";
import { startFocus } from "./timer";

export type TaskTextCheck = { ok: true; text: string } | { ok: false; reason: "tooLong" };

/** 检查专注内容：规范化后 ≤ 40 字为 ok（空串也 ok，表示不写内容）。 */
export function checkTaskText(raw: string): TaskTextCheck {
  const text = normalizeLine(raw);
  return graphemeCount(text) > TASK_TEXT_MAX ? { ok: false, reason: "tooLong" } : { ok: true, text };
}

/** 每个事项最后一次活动的时刻（最后一段专注的结束、进行中那段的开始，都没有就是创建时刻）。 */
function lastActiveMap(save: Save): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of save.tasks) m.set(t.id, t.createdMs);
  for (const s of save.sessions) if (s.taskId !== null && m.has(s.taskId)) m.set(s.taskId, Math.max(m.get(s.taskId)!, s.endMs));
  const a = save.activeSession;
  if (a?.taskId && m.has(a.taskId)) m.set(a.taskId, Math.max(m.get(a.taskId)!, a.startMs));
  return m;
}

/** 进行中的事项，最近活动的在前。 */
export function inProgressTasks(save: Save): Task[] {
  const last = lastActiveMap(save);
  return save.tasks.filter((t) => t.doneMs === null).sort((a, b) => last.get(b.id)! - last.get(a.id)! || b.createdMs - a.createdMs);
}

/** 专注卡片的预填：最近活动过的进行中事项（没有时 null）。 */
export const prefillTask = (save: Save): Task | null => inProgressTasks(save)[0] ?? null;

export type ResolveResult = { ok: true; save: Save; taskId: string | null } | { ok: false; reason: "tooLong" };

/** 专注卡片点"开始"时：把写的内容对应到一个事项（续接同文字的进行中事项或新建）。空内容 → taskId null。 */
export function resolveFocusTask(save: Save, raw: string, now: number): ResolveResult {
  const check = checkTaskText(raw);
  if (!check.ok) return check;
  if (!check.text) return { ok: true, save, taskId: null };
  const same = inProgressTasks(save).find((t) => t.text === check.text);
  if (same) return { ok: true, save, taskId: same.id };
  const ids = new Set(save.tasks.map((t) => t.id));
  const task: Task = { id: newId("t", now, (id) => ids.has(id)), text: check.text, createdMs: now, doneMs: null, totalSeconds: 0 };
  return { ok: true, save: { ...save, tasks: [...save.tasks, task] }, taskId: task.id };
}

/** resolveFocusTask + startFocus：专注卡片"开始"的一步到位。 */
export function beginFocus(save: Save, raw: string, now: number, cal: Calendar): ResolveResult {
  const r = resolveFocusTask(save, raw, now);
  return r.ok ? { ok: true, save: startFocus(r.save, now, r.taskId, cal), taskId: r.taskId } : r;
}

/** 标记完成（"完成了"或主页手动标）。不存在或已经完成时原样返回。 */
export function completeTask(save: Save, taskId: string, now: number): Save {
  const t = save.tasks.find((x) => x.id === taskId);
  if (!t || t.doneMs !== null) return save;
  return { ...save, tasks: save.tasks.map((x) => (x.id === taskId ? { ...x, doneMs: now } : x)) };
}

/**
 * 删除一个进行中的事项。已完成或不存在时原样返回。指向它的会话记录保留但 taskId 置 null（时长仍算在当天里）；
 * 如果正在专注它，这一段继续，只是不再关联事项。
 */
export function deleteTask(save: Save, taskId: string): Save {
  const t = save.tasks.find((x) => x.id === taskId);
  if (!t || t.doneMs !== null) return save;
  const a = save.activeSession;
  return {
    ...save,
    tasks: save.tasks.filter((x) => x.id !== taskId),
    sessions: save.sessions.some((s) => s.taskId === taskId) ? save.sessions.map((s) => (s.taskId === taskId ? { ...s, taskId: null } : s)) : save.sessions,
    activeSession: a && a.taskId === taskId ? { ...a, taskId: null } : a,
  };
}

/** 完成记录：已完成的事项按完成日期（本地）倒序分组，同一天里后完成的在前。 */
export function completedByDay(save: Save, cal: Calendar): Array<{ day: DayKey; tasks: Task[] }> {
  const done = save.tasks.filter((t): t is Task & { doneMs: number } => t.doneMs !== null).sort((a, b) => b.doneMs - a.doneMs);
  const out: Array<{ day: DayKey; tasks: Task[] }> = [];
  for (const t of done) {
    const day = cal.dayKey(t.doneMs);
    const last = out[out.length - 1];
    if (last && last.day === day) last.tasks.push(t);
    else out.push({ day, tasks: [t] });
  }
  return out;
}
