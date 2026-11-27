import { describe, expect, it } from "vitest";
import { STILL_THERE_AFTER_MS, STILL_THERE_TIMEOUT_MS, endIfAfk, pomodoroCue, stillThere } from "./pomodoro";
import { MIN, SHANGHAI, blankSave, sh } from "./testkit";
import { startFocus } from "./timer";

const T0 = sh(2026, 11, 26, 9);

describe("pomodoro (spec 3.4): reminders only, never a state change", () => {
  it("off never reminds", () => {
    expect(pomodoroCue({ mode: "off", phase: "focus", sinceMs: T0, now: T0 + 999 * MIN, shown: 0 })).toEqual({ cue: null, due: 0, nextMs: null });
  });

  it("25/5 while focusing: 'break' at 25 min, again every further 25 min if the player keeps going", () => {
    const at = (min: number, shown: number) => pomodoroCue({ mode: "25/5", phase: "focus", sinceMs: T0, now: T0 + min * MIN, shown });
    expect(at(24.99, 0)).toEqual({ cue: null, due: 0, nextMs: T0 + 25 * MIN });
    expect(at(25, 0)).toEqual({ cue: "break", due: 1, nextMs: T0 + 50 * MIN });
    expect(at(30, 1).cue).toBeNull();
    expect(at(50, 1)).toMatchObject({ cue: "break", due: 2 });
  });

  it("missed reminders (tab asleep) come back as one cue, not a burst", () => {
    const r = pomodoroCue({ mode: "25/5", phase: "focus", sinceMs: T0, now: T0 + 80 * MIN, shown: 0 });
    expect(r).toMatchObject({ cue: "break", due: 3 });
    expect(pomodoroCue({ mode: "25/5", phase: "focus", sinceMs: T0, now: T0 + 80 * MIN, shown: r.due }).cue).toBeNull();
  });

  it("while resting: 'back' once after the break length (5 or 10 min)", () => {
    expect(pomodoroCue({ mode: "25/5", phase: "rest", sinceMs: T0, now: T0 + 4 * MIN, shown: 0 })).toEqual({ cue: null, due: 0, nextMs: T0 + 5 * MIN });
    expect(pomodoroCue({ mode: "25/5", phase: "rest", sinceMs: T0, now: T0 + 5 * MIN, shown: 0 })).toEqual({ cue: "back", due: 1, nextMs: null });
    expect(pomodoroCue({ mode: "25/5", phase: "rest", sinceMs: T0, now: T0 + 30 * MIN, shown: 1 }).cue).toBeNull();
    expect(pomodoroCue({ mode: "50/10", phase: "rest", sinceMs: T0, now: T0 + 9 * MIN, shown: 0 }).cue).toBeNull();
    expect(pomodoroCue({ mode: "50/10", phase: "rest", sinceMs: T0, now: T0 + 10 * MIN, shown: 0 }).cue).toBe("back");
  });

  it("50/10 while focusing: 'break' at 50 min", () => {
    expect(pomodoroCue({ mode: "50/10", phase: "focus", sinceMs: T0, now: T0 + 49 * MIN, shown: 0 }).cue).toBeNull();
    expect(pomodoroCue({ mode: "50/10", phase: "focus", sinceMs: T0, now: T0 + 50 * MIN, shown: 0 }).cue).toBe("break");
  });
});

describe("'still there?'", () => {
  it("asks after 3 hours of continuous focus, expires 10 minutes later; answering restarts the 3 hours", () => {
    expect(STILL_THERE_AFTER_MS).toBe(180 * MIN);
    expect(STILL_THERE_TIMEOUT_MS).toBe(10 * MIN);
    expect(stillThere(T0, null, T0 + 180 * MIN - 1).state).toBe("none");
    expect(stillThere(T0, null, T0 + 180 * MIN)).toEqual({ state: "ask", askMs: T0 + 180 * MIN, expireMs: T0 + 190 * MIN });
    expect(stillThere(T0, null, T0 + 190 * MIN).state).toBe("expired");
    expect(stillThere(T0, T0 + 185 * MIN, T0 + 200 * MIN)).toEqual({ state: "none", askMs: T0 + 365 * MIN, expireMs: T0 + 375 * MIN });
  });

  it("on timeout the segment ends at the moment the question popped up (reason afk), not when it expired", () => {
    const s = startFocus(blankSave(), T0, null, SHANGHAI);
    expect(endIfAfk(s, T0 + 189 * MIN, null, SHANGHAI)).toBeNull();
    const r = endIfAfk(s, T0 + 4 * 60 * MIN, null, SHANGHAI)!;
    expect(r.session).toMatchObject({ startMs: T0, endMs: T0 + 180 * MIN, endReason: "afk" });
    expect(r.save.daily["2026-11-26"]!.focusSeconds).toBe(3 * 3600);
    expect(r.save.activeSession).toBeNull();
    expect(endIfAfk(blankSave(), T0, null, SHANGHAI)).toBeNull();
  });
});
