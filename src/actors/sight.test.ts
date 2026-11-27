import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { NEAR_HIDE, tooNearCamera, wallBetween } from "./sight";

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

describe("an NPC whose head is right at the camera is not drawn (head bounding sphere)", () => {
  const head = { x: 18.5, y: 0.85, z: 4.45 };
  const at = (gap: number) => ({ x: head.x, y: head.y, z: head.z + NEAR_HIDE.headRadius + gap });
  it(`hidden when the eye is less than ${NEAR_HIDE.hideM} m from the head sphere, drawn when it is farther`, () => {
    expect(tooNearCamera(at(0.1), head, false)).toBe(true);
    expect(tooNearCamera(at(NEAR_HIDE.hideM - 0.01), head, false)).toBe(true);
    expect(tooNearCamera(at(NEAR_HIDE.hideM + 0.01), head, false)).toBe(false);
    expect(tooNearCamera(at(3), head, false)).toBe(false);
    // 眼点在头里面（镜头穿进头）也算
    expect(tooNearCamera(head, head, false)).toBe(true);
  });
  it(`comes back only once the eye is ${NEAR_HIDE.showM} m away (hysteresis: no flicker on the boundary)`, () => {
    const mid = at((NEAR_HIDE.hideM + NEAR_HIDE.showM) / 2);
    expect(tooNearCamera(mid, head, false)).toBe(false); // 从远处走近：还没到 hideM
    expect(tooNearCamera(mid, head, true)).toBe(true); // 已经隐藏了：退到 showM 以外才回来
    expect(tooNearCamera(at(NEAR_HIDE.showM + 0.01), head, true)).toBe(false);
  });
  it("the distance is 3D: a head 0.4 m beside the eye counts, the same head 2 m below does not", () => {
    expect(tooNearCamera({ x: head.x + 0.4, y: head.y, z: head.z }, head, false)).toBe(true);
    expect(tooNearCamera({ x: head.x + 0.4, y: head.y + 2, z: head.z }, head, false)).toBe(false);
  });
});
