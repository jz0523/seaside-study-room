import { describe, expect, it } from "vitest";
import { LIMITS, type Save } from "./save";
import { MIN, SHANGHAI, UTC_MINUS_5, blankSave, deepFreeze, m5, sh } from "./testkit";
import { activeElapsedMs, endFocus, heartbeat, recoverOnLoad, startFocus } from "./timer";

const T0 = sh(2026, 11, 26, 9);
const withTask = (): Save => ({ ...blankSave(), tasks: [{ id: "t-a", text: "线性代数", createdMs: T0 - 1000, doneMs: null, totalSeconds: 100 }] });

describe("timer (spec 6.1)", () => {
  it("startFocus opens an active session; an unknown task id means no task", () => {
    const s = startFocus(deepFreeze(withTask()), T0, "t-a", SHANGHAI);
    expect(s.activeSession).toEqual({ taskId: "t-a", startMs: T0, lastSeenMs: T0 });
    expect(startFocus(withTask(), T0, "t-nope", SHANGHAI).activeSession!.taskId).toBeNull();
    expect(activeElapsedMs(s, T0 + 90_000)).toBe(90_000);
    expect(activeElapsedMs(blankSave(), T0)).toBe(0);
  });

  it("endFocus records the session, adds the seconds to the day and to the task, clears the active session; input untouched", () => {
    const s = deepFreeze(startFocus(withTask(), T0, "t-a", SHANGHAI));
    const r = endFocus(s, T0 + 30 * MIN + 999, "rest", SHANGHAI);
    expect(r.seconds).toBe(1800);
    expect(r.taskId).toBe("t-a");
    expect(r.session).toEqual({ id: expect.any(String), taskId: "t-a", startMs: T0, endMs: T0 + 30 * MIN + 999, endReason: "rest" });
    expect(r.save.sessions).toEqual([r.session]);
    expect(r.save.daily).toEqual({ "2026-11-26": { focusSeconds: 1800, checkedIn: true } });
    expect(r.newlyCheckedIn).toEqual(["2026-11-26"]);
    expect(r.save.tasks[0]!.totalSeconds).toBe(1900);
    expect(r.save.activeSession).toBeNull();
  });

  it("segments shorter than 10 seconds are dropped (but the active session still ends); exactly 10 s is kept", () => {
    const s = startFocus(withTask(), T0, "t-a", SHANGHAI);
    const short = endFocus(s, T0 + 9999, "rest", SHANGHAI);
    expect(short).toMatchObject({ session: null, seconds: 0, taskId: "t-a", newlyCheckedIn: [] });
    expect(short.save.sessions).toEqual([]);
    expect(short.save.daily).toEqual({});
    expect(short.save.tasks[0]!.totalSeconds).toBe(100);
    expect(short.save.activeSession).toBeNull();
    const ten = endFocus(s, T0 + 10_000, "rest", SHANGHAI);
    expect(ten.seconds).toBe(10);
    expect(ten.save.daily["2026-11-26"]!.focusSeconds).toBe(10);
  });

  it("a segment over local midnight is split between the two dates (UTC+8)", () => {
    const start = sh(2026, 11, 26, 23, 40);
    const s = startFocus(withTask(), start, "t-a", SHANGHAI);
    const r = endFocus(s, sh(2026, 11, 27, 0, 30), "rest", SHANGHAI);
    expect(r.save.daily).toEqual({ "2026-11-26": { focusSeconds: 1200, checkedIn: false }, "2026-11-27": { focusSeconds: 1800, checkedIn: true } });
    expect(r.save.tasks[0]!.totalSeconds).toBe(100 + 3000);
    expect(r.save.sessions.length).toBe(1);
  });

  it("the same instants split differently in UTC−5 — the zone decides, not the machine", () => {
    const s = startFocus(blankSave(), m5(2026, 11, 26, 23, 40), null, UTC_MINUS_5);
    expect(endFocus(s, m5(2026, 11, 27, 0, 30), "rest", UTC_MINUS_5).save.daily).toEqual({
      "2026-11-26": { focusSeconds: 1200, checkedIn: false },
      "2026-11-27": { focusSeconds: 1800, checkedIn: true },
    });
    // 同一段在上海是下午，全在一天里
    const same = startFocus(blankSave(), m5(2026, 11, 26, 23, 40), null, SHANGHAI);
    expect(Object.keys(endFocus(same, m5(2026, 11, 27, 0, 30), "rest", SHANGHAI).save.daily)).toEqual(["2026-11-27"]);
  });

  it("crossing midnight can check in the earlier day too", () => {
    const base = { ...blankSave(), daily: { "2026-11-26": { focusSeconds: 1400, checkedIn: false } } };
    const s = startFocus(base, sh(2026, 11, 26, 23, 50), null, SHANGHAI);
    const r = endFocus(s, sh(2026, 11, 27, 0, 5), "rest", SHANGHAI);
    expect(r.newlyCheckedIn).toEqual(["2026-11-26"]);
    expect(r.save.daily["2026-11-27"]).toEqual({ focusSeconds: 300, checkedIn: false });
  });

  it("two back-to-back segments stay two sessions; the day adds both", () => {
    let s = startFocus(withTask(), T0, "t-a", SHANGHAI);
    s = endFocus(s, T0 + 10 * MIN, "rest", SHANGHAI).save;
    s = startFocus(s, T0 + 10 * MIN, "t-a", SHANGHAI);
    s = endFocus(s, T0 + 25 * MIN, "rest", SHANGHAI).save;
    expect(s.sessions.length).toBe(2);
    expect(s.sessions[0]!.id).not.toBe(s.sessions[1]!.id);
    expect(s.daily["2026-11-26"]!.focusSeconds).toBe(1500);
    expect(s.tasks[0]!.totalSeconds).toBe(100 + 1500);
  });

  it("starting while a segment runs ends that one first (reason rest) — never two at once", () => {
    const s = startFocus(withTask(), T0, "t-a", SHANGHAI);
    const s2 = startFocus(s, T0 + 5 * MIN, null, SHANGHAI);
    expect(s2.sessions).toMatchObject([{ startMs: T0, endMs: T0 + 5 * MIN, endReason: "rest", taskId: "t-a" }]);
    expect(s2.activeSession).toEqual({ taskId: null, startMs: T0 + 5 * MIN, lastSeenMs: T0 + 5 * MIN });
  });

  it("an end time before the start (clock turned back) counts as zero and is dropped; ending with nothing active is a no-op", () => {
    const s = startFocus(blankSave(), T0, null, SHANGHAI);
    expect(endFocus(s, T0 - 60 * MIN, "rest", SHANGHAI)).toMatchObject({ session: null, seconds: 0 });
    const idle = blankSave();
    expect(endFocus(idle, T0, "rest", SHANGHAI).save).toBe(idle);
  });

  it("heartbeat moves lastSeenMs forward only; recoverOnLoad ends the open segment at lastSeenMs with reason close", () => {
    let s = startFocus(withTask(), T0, "t-a", SHANGHAI);
    for (let t = T0 + 15_000; t <= T0 + 20 * MIN; t += 15_000) s = heartbeat(s, t);
    expect(s.activeSession!.lastSeenMs).toBe(T0 + 20 * MIN);
    expect(heartbeat(s, T0 + 5 * MIN)).toBe(s);
    const idle = blankSave();
    expect(heartbeat(idle, T0)).toBe(idle);
    // 页面关了两个小时后再打开：只补记到最后一次心跳
    const r = recoverOnLoad(deepFreeze(s), SHANGHAI);
    expect(r.session).toMatchObject({ startMs: T0, endMs: T0 + 20 * MIN, endReason: "close", taskId: "t-a" });
    expect(r.save.daily["2026-11-26"]!.focusSeconds).toBe(1200);
    expect(r.save.activeSession).toBeNull();
    expect(recoverOnLoad(idle, SHANGHAI).save).toBe(idle);
  });

  it("recovering a segment whose only heartbeat was its start (closed within 10 s) records nothing", () => {
    const s = startFocus(blankSave(), T0, null, SHANGHAI);
    const r = recoverOnLoad(s, SHANGHAI);
    expect(r.session).toBeNull();
    expect(r.save.activeSession).toBeNull();
  });

  it("a deleted task is not credited; the session keeps no task id", () => {
    const s = startFocus(withTask(), T0, "t-a", SHANGHAI);
    const gone = { ...s, tasks: [] };
    const r = endFocus(gone, T0 + 20 * MIN, "rest", SHANGHAI);
    expect(r.session!.taskId).toBeNull();
    expect(r.taskId).toBeNull();
  });

  it("the session log is capped: the oldest entry goes when a new one would pass the limit", () => {
    const sessions = Array.from({ length: LIMITS.sessions }, (_, i) => ({ id: `s-old-${i}`, taskId: null, startMs: i, endMs: i + 1, endReason: "rest" as const }));
    const s = startFocus({ ...blankSave(), sessions }, T0, null, SHANGHAI);
    const r = endFocus(s, T0 + MIN, "rest", SHANGHAI);
    expect(r.save.sessions.length).toBe(LIMITS.sessions);
    expect(r.save.sessions[0]!.id).toBe("s-old-1");
    expect(r.save.sessions.at(-1)).toBe(r.session);
  });
});
