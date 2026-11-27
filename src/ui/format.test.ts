import { describe, expect, it } from "vitest";
import { BUBBLE, clipBubbleText, focusLine, restLine, textWidth } from "./bubble";
import { clockText, durationText, fill, nameInitial, wholeMinutes } from "./format";

describe("timer text", () => {
  it("m:ss under an hour, h:mm:ss from an hour; negative and NaN read 0:00", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(80_000)).toBe("1:20");
    expect(clockText(80_999)).toBe("1:20");
    expect(clockText(25 * 60_000 + 3_000)).toBe("25:03");
    expect(clockText(3_600_000)).toBe("1:00:00");
    expect(clockText(3 * 3_600_000 + 61_000)).toBe("3:01:01");
    expect(clockText(-5)).toBe("0:00");
    expect(clockText(Number.NaN)).toBe("0:00");
  });

  it("fill replaces {names} and leaves unknown ones", () => {
    expect(fill("{time} 后自动结束", { time: "9:41" })).toBe("9:41 后自动结束");
    expect(fill("a {x} {y}", { x: 1 })).toBe("a 1 {y}");
    expect(wholeMinutes(26 * 60 + 59)).toBe(26);
    expect(wholeMinutes(12)).toBe(1);
  });

  it("durations: minutes under an hour, whole hours, hours and minutes (M4 batch D)", () => {
    const zh = { m: "{m} 分钟", h: "{h} 小时", hm: "{h} 小时 {m} 分" };
    expect(durationText(0, zh)).toBe("0 分钟");
    expect(durationText(59, zh)).toBe("0 分钟");
    expect(durationText(26 * 60 + 59, zh)).toBe("26 分钟");
    expect(durationText(3600, zh)).toBe("1 小时");
    expect(durationText(3 * 3600 + 5 * 60, zh)).toBe("3 小时 5 分");
    expect(durationText(-10, zh)).toBe("0 分钟");
    expect(durationText(Number.NaN, { m: "{m} min", h: "{h} h", hm: "{h} h {m} min" })).toBe("0 min");
  });
});

describe("head bubble status lines (spec 3.2)", () => {
  it("focus: 🎯 task · time; no task: 🎯 专注中 · time", () => {
    expect(focusLine("线性代数", 80_000, "专注中")).toBe("🎯 线性代数 · 1:20");
    expect(focusLine(null, 80_000, "专注中")).toBe("🎯 专注中 · 1:20");
    expect(focusLine("   ", 5_000, "Focusing")).toBe("🎯 Focusing · 0:05");
    expect(restLine("休息中")).toBe("☕ 休息中");
  });

  it("a long task is cut, the time never is, and the line fits the bubble so clipBubbleText leaves it alone", () => {
    for (const [task, ms] of [
      ["线性代数第三章习题全部做完", 80_000],
      ["Read chapter three of the algebra book", 3 * 3_600_000 + 5_000],
      ["📚📚📚📚📚📚📚📚📚📚", 59_000],
    ] as const) {
      const line = focusLine(task, ms, "专注中");
      expect(line.endsWith(` · ${clockText(ms)}`), line).toBe(true);
      expect(textWidth(line), line).toBeLessThanOrEqual(BUBBLE.maxChars);
      expect(clipBubbleText(line)).toBe(line);
      expect(line).toContain("…");
    }
  });
});

describe("the avatar button's letter", () => {
  it("first character of a Chinese name; first letter of the first word of an English name, upper-cased; blank gives nothing", () => {
    expect(nameInitial("困困松果")).toBe("困");
    expect(nameInitial("Sleepy Pine")).toBe("S");
    expect(nameInitial("  sleepy pine")).toBe("S");
    expect(nameInitial("海边的猫")).toBe("海");
    expect(nameInitial("éclair cat")).toBe("É");
    expect(nameInitial("   ")).toBe("");
  });
});
