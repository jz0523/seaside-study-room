import { describe, expect, it } from "vitest";
import { type Save } from "./save";
import { beginFocus, checkTaskText, completeTask, completedByDay, deleteTask, inProgressTasks, prefillTask, resolveFocusTask } from "./tasks";
import { MIN, SHANGHAI, blankSave, deepFreeze, sh } from "./testkit";
import { endFocus, startFocus } from "./timer";

const T0 = sh(2026, 11, 26, 9);
const ok = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error("expected ok");
  return r as Extract<T, { ok: true }>;
};

describe("tasks (spec 6.2)", () => {
  it("text limit is 40 characters as the user sees them (an emoji is 1)", () => {
    expect(checkTaskText("字".repeat(40))).toEqual({ ok: true, text: "字".repeat(40) });
    expect(checkTaskText("字".repeat(41))).toEqual({ ok: false, reason: "tooLong" });
    expect(checkTaskText("👨‍👩‍👧".repeat(40)).ok).toBe(true);
    expect(checkTaskText("👨‍👩‍👧".repeat(41)).ok).toBe(false);
    expect(checkTaskText(`  ${"字".repeat(40)}  `).ok).toBe(true);
    expect(resolveFocusTask(blankSave(), "x".repeat(41), T0)).toEqual({ ok: false, reason: "tooLong" });
  });

  it("no text → no task, save untouched", () => {
    const s = deepFreeze(blankSave());
    expect(resolveFocusTask(s, "   ", T0)).toEqual({ ok: true, save: s, taskId: null });
  });

  it("new text → a new in-progress task; the same text again continues it (whitespace folded)", () => {
    const a = ok(resolveFocusTask(deepFreeze(blankSave()), " 线性代数 ", T0));
    expect(a.save.tasks).toEqual([{ id: a.taskId, text: "线性代数", createdMs: T0, doneMs: null, totalSeconds: 0 }]);
    const b = ok(resolveFocusTask(a.save, "线性代数", T0 + 1));
    expect(b.taskId).toBe(a.taskId);
    expect(b.save).toBe(a.save);
  });

  it("'not yet' keeps the task going and the next segment adds to it; 'done' moves it to the completed list", () => {
    let r = ok(beginFocus(blankSave(), "线性代数 · 第 3 章", T0, SHANGHAI));
    const id = r.taskId!;
    let s = endFocus(r.save, T0 + 30 * MIN, "rest", SHANGHAI).save; // "还没，稍后继续"
    expect(prefillTask(s)!.id).toBe(id);
    r = ok(beginFocus(s, prefillTask(s)!.text, T0 + 40 * MIN, SHANGHAI));
    expect(r.taskId).toBe(id);
    const end = endFocus(r.save, T0 + 60 * MIN, "rest", SHANGHAI);
    expect(end.taskId).toBe(id);
    s = completeTask(end.save, id, T0 + 60 * MIN); // "完成了"
    expect(s.tasks).toEqual([{ id, text: "线性代数 · 第 3 章", createdMs: T0, doneMs: T0 + 60 * MIN, totalSeconds: 3000 }]);
    expect(inProgressTasks(s)).toEqual([]);
    expect(prefillTask(s)).toBeNull();
    expect(completedByDay(s, SHANGHAI)).toEqual([{ day: "2026-11-26", tasks: [s.tasks[0]] }]);
  });

  it("rewriting the text makes a new task and leaves the old one in progress; the same text as a finished task is a new task", () => {
    const a = ok(resolveFocusTask(blankSave(), "背单词", T0));
    const b = ok(resolveFocusTask(a.save, "背单词 Unit 2", T0 + 1));
    expect(b.taskId).not.toBe(a.taskId);
    expect(inProgressTasks(b.save).map((t) => t.text).sort()).toEqual(["背单词", "背单词 Unit 2"]);
    const done = completeTask(b.save, a.taskId!, T0 + 2);
    const c = ok(resolveFocusTask(done, "背单词", T0 + 3));
    expect(c.taskId).not.toBe(a.taskId);
    expect(c.save.tasks.length).toBe(3);
  });

  it("the prefill is the in-progress task worked on most recently, not the newest one", () => {
    let s: Save = blankSave();
    const a = ok(resolveFocusTask(s, "A", T0));
    const b = ok(resolveFocusTask(a.save, "B", T0 + MIN));
    s = startFocus(b.save, T0 + 2 * MIN, a.taskId, SHANGHAI);
    s = endFocus(s, T0 + 30 * MIN, "rest", SHANGHAI).save;
    expect(prefillTask(s)!.text).toBe("A");
    expect(inProgressTasks(s).map((t) => t.text)).toEqual(["A", "B"]);
  });

  it("in-progress tasks can be marked done or deleted from the profile; finished ones cannot be deleted", () => {
    let s = startFocus(ok(resolveFocusTask(blankSave(), "A", T0)).save, T0, null, SHANGHAI);
    const id = s.tasks[0]!.id;
    s = endFocus(startFocus(s, T0, id, SHANGHAI), T0 + 20 * MIN, "rest", SHANGHAI).save;
    s = startFocus(s, T0 + 30 * MIN, id, SHANGHAI);
    const del = deleteTask(deepFreeze(s), id);
    expect(del.tasks).toEqual([]);
    expect(del.sessions.every((x) => x.taskId === null)).toBe(true);
    expect(del.activeSession!.taskId).toBeNull();
    expect(del.daily["2026-11-26"]!.focusSeconds).toBe(1200);
    const done = completeTask(s, id, T0 + 40 * MIN);
    expect(completeTask(done, id, T0 + 50 * MIN)).toBe(done);
    expect(deleteTask(done, id)).toBe(done);
    expect(deleteTask(done, "t-missing")).toBe(done);
  });

  it("the completed list is grouped by local completion date, newest day first, newest first within a day", () => {
    let s: Save = blankSave();
    const ids: string[] = [];
    for (const [i, text] of ["A", "B", "C"].entries()) {
      const r = ok(resolveFocusTask(s, text, T0 + i));
      ids.push(r.taskId!);
      s = r.save;
    }
    s = completeTask(s, ids[0]!, sh(2026, 11, 25, 23, 59));
    s = completeTask(s, ids[1]!, sh(2026, 11, 26, 0, 1));
    s = completeTask(s, ids[2]!, sh(2026, 11, 26, 8));
    expect(completedByDay(s, SHANGHAI).map((g) => [g.day, g.tasks.map((t) => t.text)])).toEqual([
      ["2026-11-26", ["C", "B"]],
      ["2026-11-25", ["A"]],
    ]);
  });
});
