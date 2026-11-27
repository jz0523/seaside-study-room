import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { wallBetween } from "./sight";

const W = LAYOUT.walls;

describe("bubble line of sight (walls with doors and windows)", () => {
  it("same room: always visible", () => {
    expect(wallBetween(W, { x: 2, z: 7 }, { x: 12, z: 3 })).toBe(false);
    expect(wallBetween(W, { x: 15, z: 1 }, { x: 22, z: 5.5 })).toBe(false);
  });
  it("library ↔ lounge: through the doorway yes, through the solid wall no", () => {
    expect(wallBetween(W, { x: 10, z: 4.7 }, { x: 18, z: 4.7 })).toBe(false); // 门洞 z 3.5–5.9
    expect(wallBetween(W, { x: 10, z: 1.5 }, { x: 18.6, z: 0.75 })).toBe(true); // 沙发 A 在中墙实心段后面
  });
  it("library ↔ terrace: through the mid-wall window; lounge ↔ terrace: through the glass", () => {
    expect(wallBetween(W, { x: 10, z: 8.3 }, { x: 16.9, z: 8.3 })).toBe(false); // 中墙的窗 z 7.2–9.4
    expect(wallBetween(W, { x: 18, z: 3 }, { x: 16.9, z: 8.3 })).toBe(false); // 落地玻璃
    expect(wallBetween(W, { x: 2, z: 1 }, { x: 21.4, z: 9.5 })).toBe(true); // 穿过中墙门洞和窗之间的实心段（x = 14 处 z ≈ 6.3）
  });
  it("the low terrace rail does not block", () => {
    expect(wallBetween(W, { x: 18, z: 12 }, { x: 16.9, z: 8.3 })).toBe(false);
  });
});
