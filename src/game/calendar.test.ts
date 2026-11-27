import { describe, expect, it } from "vitest";
import { addDays, daysBetween, isDayKey, localCalendar, splitSecondsByDay, weekdayOf, zonedCalendar } from "./calendar";
import { NEW_YORK, SHANGHAI, UTC_MINUS_5, m5, sh } from "./testkit";

const H = 3_600_000;

describe("calendar: local dates come from an injected time zone, not the machine's", () => {
  it("UTC+8: the day key flips at local midnight; startOfDay / nextMidnight are local 00:00", () => {
    expect(SHANGHAI.dayKey(sh(2026, 3, 1, 23, 59, 59, 999))).toBe("2026-03-01");
    expect(SHANGHAI.dayKey(sh(2026, 3, 2))).toBe("2026-03-02");
    expect(SHANGHAI.startOfDay(sh(2026, 3, 2, 15, 30))).toBe(sh(2026, 3, 2));
    expect(SHANGHAI.nextMidnight(sh(2026, 3, 2, 15, 30))).toBe(sh(2026, 3, 3));
    expect(SHANGHAI.nextMidnight(sh(2026, 3, 2))).toBe(sh(2026, 3, 3));
  });

  it("UTC−5: the same instant can be a different day than in UTC+8", () => {
    const t = Date.UTC(2026, 2, 2, 3, 0); // 03:00Z = 11:00 in Shanghai, 22:00 the day before at UTC−5
    expect(SHANGHAI.dayKey(t)).toBe("2026-03-02");
    expect(UTC_MINUS_5.dayKey(t)).toBe("2026-03-01");
    expect(UTC_MINUS_5.startOfDay(t)).toBe(m5(2026, 3, 1));
    expect(UTC_MINUS_5.nextMidnight(t)).toBe(m5(2026, 3, 2));
  });

  it("daylight saving: New York's 8 March 2026 is 23 hours long and 1 November 2026 is 25; midnight stays at local 00:00", () => {
    const mar8 = NEW_YORK.startOfDay(Date.UTC(2026, 2, 8, 12));
    expect(mar8).toBe(Date.UTC(2026, 2, 8, 5)); // 00:00 EST
    expect(NEW_YORK.nextMidnight(mar8) - mar8).toBe(23 * H);
    expect(NEW_YORK.nextMidnight(mar8)).toBe(Date.UTC(2026, 2, 9, 4)); // 00:00 EDT
    const nov1 = NEW_YORK.startOfDay(Date.UTC(2026, 10, 1, 12));
    expect(nov1).toBe(Date.UTC(2026, 10, 1, 4));
    expect(NEW_YORK.nextMidnight(nov1) - nov1).toBe(25 * H);
  });

  it("every day of 2026 is consistent in zones with DST, half-hour DST and midnight-skipping DST", () => {
    for (const tz of ["Asia/Shanghai", "America/New_York", "America/Santiago", "Australia/Lord_Howe", "Etc/GMT+5"]) {
      const cal = zonedCalendar(tz);
      let t = Date.UTC(2026, 0, 1, 12);
      for (let i = 0; i < 365; i++) {
        const key = cal.dayKey(t);
        const start = cal.startOfDay(t);
        const next = cal.nextMidnight(t);
        expect(cal.dayKey(start), `${tz} ${key}`).toBe(key);
        expect(cal.dayKey(start - 1), `${tz} ${key}`).toBe(addDays(key, -1));
        expect(cal.dayKey(next), `${tz} ${key}`).toBe(addDays(key, 1));
        expect(next - start).toBeGreaterThanOrEqual(23 * H);
        expect(next - start).toBeLessThanOrEqual(25 * H);
        t = next + 12 * H;
      }
    }
  });

  it("the default calendar (the runtime's local zone) is self-consistent", () => {
    const cal = localCalendar();
    const t = Date.UTC(2026, 6, 15, 9, 30);
    expect(cal.dayKey(cal.startOfDay(t))).toBe(cal.dayKey(t));
    expect(cal.dayKey(cal.nextMidnight(t))).toBe(addDays(cal.dayKey(t), 1));
  });
});

describe("splitSecondsByDay", () => {
  it("splits a segment over local midnight (UTC+8 and UTC−5)", () => {
    expect(splitSecondsByDay(sh(2026, 3, 1, 23, 50), sh(2026, 3, 2, 0, 20), SHANGHAI)).toEqual([
      { day: "2026-03-01", seconds: 600 },
      { day: "2026-03-02", seconds: 1200 },
    ]);
    expect(splitSecondsByDay(m5(2026, 3, 1, 23, 50), m5(2026, 3, 2, 0, 20), UTC_MINUS_5)).toEqual([
      { day: "2026-03-01", seconds: 600 },
      { day: "2026-03-02", seconds: 1200 },
    ]);
  });

  it("splits by local date across DST, not by fixed 24-hour days", () => {
    // 8 Mar 23:00 EDT → 9 Mar 01:00 EDT: one hour on each side of midnight. A fixed UTC−5 would put both hours on the 8th.
    expect(splitSecondsByDay(Date.UTC(2026, 2, 9, 3), Date.UTC(2026, 2, 9, 5), NEW_YORK)).toEqual([
      { day: "2026-03-08", seconds: 3600 },
      { day: "2026-03-09", seconds: 3600 },
    ]);
    expect(splitSecondsByDay(Date.UTC(2026, 2, 9, 3), Date.UTC(2026, 2, 9, 5), UTC_MINUS_5)).toEqual([{ day: "2026-03-08", seconds: 7200 }]);
  });

  it("covers several days and the parts always add up to floor(total seconds)", () => {
    const start = sh(2026, 1, 30, 22, 0, 0, 700);
    const end = sh(2026, 2, 2, 1, 0, 0, 300);
    const parts = splitSecondsByDay(start, end, SHANGHAI);
    expect(parts.map((p) => p.day)).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
    expect(parts.reduce((s, p) => s + p.seconds, 0)).toBe(Math.floor((end - start) / 1000));
  });

  it("returns nothing for an empty or backwards range", () => {
    expect(splitSecondsByDay(5000, 5000, SHANGHAI)).toEqual([]);
    expect(splitSecondsByDay(9000, 5000, SHANGHAI)).toEqual([]);
  });
});

describe("day-key arithmetic is plain calendar maths", () => {
  it("addDays crosses months, years and leap days", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-03-31", -31)).toBe("2026-02-28");
  });

  it("weekdayOf is 0 for Monday … 6 for Sunday; daysBetween counts days", () => {
    expect(weekdayOf("2026-11-23")).toBe(0);
    expect(weekdayOf("2026-11-29")).toBe(6);
    expect(daysBetween("2026-02-27", "2026-03-02")).toBe(3);
  });

  it("isDayKey accepts only real YYYY-MM-DD dates", () => {
    expect(isDayKey("2026-02-28")).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-01", "20260101", "", 20260101, null, "2026-02-28T00"]) expect(isDayKey(bad)).toBe(false);
  });
});
