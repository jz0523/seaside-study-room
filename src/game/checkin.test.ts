import { describe, expect, it } from "vitest";
import { addDays } from "./calendar";
import { CHECKIN_SECONDS, HEAT_THRESHOLDS, focusStats, heatLevel, heatmap, streak, updateCheckIn } from "./checkin";
import { type DayRecord, type Save } from "./save";
import { MIN, SHANGHAI, blankSave, deepFreeze, sh } from "./testkit";
import { endFocus, startFocus } from "./timer";

const withDays = (days: Record<string, Partial<DayRecord>>, extra: Partial<Save> = {}): Save => ({
  ...blankSave(),
  daily: Object.fromEntries(Object.entries(days).map(([k, v]) => [k, { focusSeconds: 0, checkedIn: false, ...v }])),
  ...extra,
});
const checked = (...days: string[]) => withDays(Object.fromEntries(days.map((d) => [d, { focusSeconds: 1800, checkedIn: true }])));

describe("check-in (spec 3.5)", () => {
  it("fires once the day reaches 25 minutes during a running segment, once per day; it also counts as a heartbeat", () => {
    const T0 = sh(2026, 11, 26, 9);
    const s = deepFreeze(startFocus(blankSave(), T0, null, SHANGHAI));
    expect(updateCheckIn(s, T0 + 24 * MIN + 59_999, SHANGHAI)).toMatchObject({ justCheckedIn: false, save: s });
    const hit = updateCheckIn(s, T0 + 25 * MIN, SHANGHAI);
    expect(hit.justCheckedIn).toBe(true);
    expect(hit.day).toBe("2026-11-26");
    expect(hit.save.daily["2026-11-26"]).toEqual({ focusSeconds: 0, checkedIn: true });
    expect(hit.save.activeSession!.lastSeenMs).toBe(T0 + 25 * MIN);
    const again = updateCheckIn(hit.save, T0 + 40 * MIN, SHANGHAI);
    expect(again.justCheckedIn).toBe(false);
    expect(again.save).toBe(hit.save);
    // 这一段结束时不会再报一次"刚刚打卡"
    const end = endFocus(hit.save, T0 + 40 * MIN, "rest", SHANGHAI);
    expect(end.newlyCheckedIn).toEqual([]);
    expect(end.save.daily["2026-11-26"]).toEqual({ focusSeconds: 2400, checkedIn: true });
  });

  it("earlier segments of the day count towards it", () => {
    const T0 = sh(2026, 11, 26, 15);
    const s = startFocus(withDays({ "2026-11-26": { focusSeconds: 20 * 60 } }), T0, null, SHANGHAI);
    expect(updateCheckIn(s, T0 + 4 * MIN, SHANGHAI).justCheckedIn).toBe(false);
    expect(updateCheckIn(s, T0 + 5 * MIN, SHANGHAI).justCheckedIn).toBe(true);
    expect(updateCheckIn(withDays({ "2026-11-26": { focusSeconds: CHECKIN_SECONDS } }), T0, SHANGHAI).justCheckedIn).toBe(true);
  });

  it("only today's part of a segment that started yesterday counts for today", () => {
    const s = startFocus(blankSave(), sh(2026, 11, 25, 23, 50), null, SHANGHAI);
    expect(updateCheckIn(s, sh(2026, 11, 26, 0, 20), SHANGHAI).justCheckedIn).toBe(false);
    expect(updateCheckIn(s, sh(2026, 11, 26, 0, 25), SHANGHAI).justCheckedIn).toBe(true);
  });
});

describe("streak", () => {
  const today = sh(2026, 3, 2, 10);
  it("counts back from today when today is checked in", () => {
    expect(streak(checked("2026-03-02", "2026-03-01", "2026-02-28"), today, SHANGHAI)).toBe(3);
  });
  it("counts back from yesterday when today is not checked in yet (crossing the month end)", () => {
    expect(streak(checked("2026-03-01", "2026-02-28", "2026-02-27"), today, SHANGHAI)).toBe(3);
    const s = withDays({ "2026-03-02": { focusSeconds: 600 }, "2026-03-01": { focusSeconds: 1800, checkedIn: true } });
    expect(streak(s, today, SHANGHAI)).toBe(1);
  });
  it("a gap breaks it; nothing yesterday or today means 0; it crosses year ends", () => {
    expect(streak(checked("2026-03-02", "2026-02-28", "2026-02-27"), today, SHANGHAI)).toBe(1);
    expect(streak(checked("2026-02-28"), today, SHANGHAI)).toBe(0);
    expect(streak(blankSave(), today, SHANGHAI)).toBe(0);
    expect(streak(checked("2026-01-01", "2025-12-31", "2025-12-30"), sh(2026, 1, 1, 23), SHANGHAI)).toBe(3);
  });
  it("uses the local date of the injected zone", () => {
    // 上海 3 月 2 日 01:00 = UTC 3 月 1 日 17:00
    expect(streak(checked("2026-03-02"), sh(2026, 3, 2, 1), SHANGHAI)).toBe(1);
  });
});

describe("heatmap (about 6 months)", () => {
  it("levels: 0 none, 1 under 25 min, 2 from 25 min (the check-in line), 3 from 1 h, 4 from 3 h", () => {
    expect(HEAT_THRESHOLDS).toEqual([0, 1, 1500, 3600, 10800]);
    expect([0, 1, 1499, 1500, 3599, 3600, 10799, 10800, 90000].map(heatLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("runs from a Monday 25 weeks back to today, week by week, with the running segment included", () => {
    const now = sh(2026, 11, 26, 10); // 周四
    const save = startFocus(withDays({ "2026-11-26": { focusSeconds: 1200 }, "2026-11-23": { focusSeconds: 4000 }, "2026-06-01": { focusSeconds: 99 } }), now - 10 * MIN, null, SHANGHAI);
    const map = heatmap(save, now, SHANGHAI);
    expect(map[0]!.day).toBe(addDays("2026-11-23", -7 * 25));
    expect(map[0]).toMatchObject({ weekday: 0, week: 0 });
    expect(map.length).toBe(25 * 7 + 4);
    expect(map.at(-1)).toEqual({ day: "2026-11-26", seconds: 1800, level: 2, weekday: 3, week: 25 });
    expect(map.find((d) => d.day === "2026-11-23")).toMatchObject({ seconds: 4000, level: 3, weekday: 0 });
    expect(map.find((d) => d.day === "2026-06-01")).toMatchObject({ level: 1 });
    expect(map.filter((d) => d.level === 0).length).toBe(map.length - 3);
    expect(heatmap(save, now, SHANGHAI, 1).map((d) => d.day)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
  });
});

it("focusStats: today, this week (from Monday), total, streak — the running segment included", () => {
  const now = sh(2026, 11, 26, 10); // 周四；本周从 11-23 开始
  const save = startFocus(
    withDays({ "2026-11-22": { focusSeconds: 5000, checkedIn: true }, "2026-11-23": { focusSeconds: 1000 }, "2026-11-26": { focusSeconds: 600 } }),
    now - 5 * MIN,
    null,
    SHANGHAI,
  );
  expect(focusStats(save, now, SHANGHAI)).toEqual({ todaySeconds: 900, weekSeconds: 1900, totalSeconds: 6900, streak: 0, checkedInToday: false });
});
