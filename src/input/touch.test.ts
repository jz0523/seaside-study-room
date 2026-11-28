import { describe, expect, it } from "vitest";
import { TOUCH, TouchGestures, inRect, isTap, pinchFactor, stickCenter, stickRest, stickVector, stickZone, type StickState } from "./touch";
import { detectTouch } from "./device";

function rig(zone: ReturnType<typeof stickZone> | null = null) {
  const log: string[] = [];
  const sticks: Array<StickState | null> = [];
  let pinch = 1;
  const drags: Array<[number, number]> = [];
  const g = new TouchGestures(
    {
      tap: (x, y) => log.push(`tap ${x},${y}`),
      drag: (dx, dy) => drags.push([dx, dy]),
      pinch: (k) => (pinch *= k),
      stick: (s) => sticks.push(s),
    },
    () => zone,
  );
  return { g, log, sticks, drags, pinch: () => pinch };
}

describe("device", () => {
  it("is a touch device when the primary pointer is coarse; ?touch= overrides", () => {
    expect(detectTouch((q) => q === "(pointer: coarse)")).toBe(true);
    expect(detectTouch(() => false)).toBe(false);
    expect(detectTouch(() => false, "1")).toBe(true);
    expect(detectTouch(() => true, "0")).toBe(false);
    expect(detectTouch(() => true, "maybe")).toBe(true);
  });
});

describe("tap vs drag", () => {
  it("a short press that barely moves is a tap at the release point", () => {
    const r = rig();
    r.g.down(1, 100, 200, 0);
    r.g.move(1, 104, 203, 80);
    r.g.up(1, 105, 204, 150);
    expect(r.log).toEqual(["tap 105,204"]);
    expect(r.drags).toEqual([]);
  });
  it("moving 10 px or more turns it into a drag (no tap); the first delta counts from the press point", () => {
    const r = rig();
    r.g.down(1, 100, 200, 0);
    r.g.move(1, 106, 200, 20); // under the threshold: nothing yet
    r.g.move(1, 112, 201, 40);
    r.g.move(1, 130, 205, 60);
    r.g.up(1, 130, 205, 80);
    expect(r.log).toEqual([]);
    expect(r.drags).toEqual([
      [12, 1],
      [18, 4],
    ]);
  });
  it("a long press (over 300 ms) is not a tap", () => {
    const r = rig();
    r.g.down(1, 10, 10, 0);
    r.g.up(1, 10, 10, TOUCH.tapMs + 1);
    expect(r.log).toEqual([]);
    expect(isTap(0, TOUCH.tapMs)).toBe(true);
    expect(isTap(TOUCH.tapPx, 10)).toBe(false);
  });
  it("going out past the threshold and coming back is still a drag", () => {
    const r = rig();
    r.g.down(1, 0, 0, 0);
    r.g.move(1, 20, 0, 30);
    r.g.move(1, 0, 0, 60);
    r.g.up(1, 0, 0, 90);
    expect(r.log).toEqual([]);
  });
  it("a cancelled finger never taps", () => {
    const r = rig();
    r.g.down(1, 0, 0, 0);
    r.g.cancel(1);
    r.g.up(1, 0, 0, 50);
    expect(r.log).toEqual([]);
  });
});

describe("pinch", () => {
  it("two fingers spreading zoom in (factor < 1), closing zoom out; no drag, no tap", () => {
    const r = rig();
    r.g.down(1, 100, 300, 0);
    r.g.down(2, 200, 300, 10); // 100 px apart
    r.g.move(2, 300, 300, 30); // 200 px apart
    expect(r.pinch()).toBeCloseTo(0.5);
    r.g.move(1, 200, 300, 50); // 100 px apart again
    expect(r.pinch()).toBeCloseTo(1);
    r.g.up(1, 200, 300, 60);
    r.g.up(2, 300, 300, 70);
    expect(r.log).toEqual([]);
    expect(r.drags).toEqual([]);
  });
  it("after lifting one finger the other keeps dragging from where it is", () => {
    const r = rig();
    r.g.down(1, 100, 300, 0);
    r.g.down(2, 200, 300, 10);
    r.g.move(2, 220, 300, 20);
    r.g.up(1, 100, 300, 30);
    r.g.move(2, 225, 302, 40); // only 5 px: still a drag (it is no longer a tap candidate)
    expect(r.drags).toEqual([[5, 2]]);
    r.g.up(2, 225, 302, 50);
    expect(r.log).toEqual([]);
  });
  it("a third finger is ignored", () => {
    const r = rig();
    r.g.down(1, 0, 0, 0);
    r.g.down(2, 100, 0, 0);
    r.g.down(3, 50, 50, 0);
    expect(r.g.fingers).toBe(2);
    r.g.up(3, 50, 50, 10);
    expect(r.log).toEqual([]);
  });
  it("pinchFactor guards against zero", () => {
    expect(pinchFactor(0, 10)).toBe(1);
    expect(pinchFactor(10, 0)).toBe(1);
    expect(pinchFactor(50, 100)).toBe(0.5);
  });
});

describe("stick", () => {
  const zone = stickZone(390, 844, { top: 47, right: 0, bottom: 34, left: 0 });
  it("the zone is the bottom-left corner inside the safe area", () => {
    expect(zone).toEqual({ x0: 0, y0: 844 - 34 - 300, x1: 390 * 0.42, y1: 810 });
    const land = stickZone(844, 390, { top: 0, right: 47, bottom: 21, left: 47 });
    expect(land.x0).toBe(47);
    expect(land.x1).toBe(47 + 260);
    expect(land.y1).toBe(369);
    expect(land.y1 - land.y0).toBeCloseTo(390 * 0.42);
    expect(stickZone(300, 200).x1 - stickZone(300, 200).x0).toBe(140);
  });
  it("rests at the zone's bottom-left corner and floats to the press point (clamped inside the zone)", () => {
    const rest = stickRest(zone);
    expect(rest).toEqual({ x: TOUCH.stickMargin + TOUCH.stickRadius, y: 810 - TOUCH.stickMargin - TOUCH.stickRadius });
    expect(stickCenter(zone, 100, 700)).toEqual({ x: 100, y: 700 });
    const edge = stickCenter(zone, 2, 809);
    expect(edge.x).toBe(TOUCH.stickRadius + TOUCH.stickMargin / 2);
    expect(edge.y).toBe(810 - TOUCH.stickRadius - TOUCH.stickMargin / 2);
    expect(inRect(zone, edge.x, edge.y)).toBe(true);
  });
  it("direction is camera-relative like the keyboard (up = forward, right = right); a small push walks slowly, a full push walks at full speed", () => {
    const up = stickVector(100, 100, 100, 100 - TOUCH.stickRadius);
    expect(up.z).toBeCloseTo(1);
    expect(up.x).toBeCloseTo(0);
    const right = stickVector(100, 100, 100 + 200, 100);
    expect(right.x).toBeCloseTo(1);
    expect(right.mag).toBe(1);
    expect(right.tx).toBe(100 + TOUCH.stickRadius); // the thumb stops at the rim
    const dead = stickVector(100, 100, 103, 100);
    expect(dead.mag).toBe(0);
    const half = stickVector(100, 100, 100, 100 + TOUCH.stickRadius * 0.56);
    expect(half.mag).toBeCloseTo((0.56 - TOUCH.stickDead) / (1 - TOUCH.stickDead));
    expect(half.z).toBeLessThan(0);
    expect(stickVector(5, 5, 5, 5).mag).toBe(0);
  });
  it("a finger pressed in the zone drives the stick (never taps or turns the view); release stops it", () => {
    const r = rig(zone);
    r.g.down(1, 80, 700, 0);
    expect(r.g.stickActive).toBe(true);
    r.g.move(1, 80, 700 - 60, 20);
    const s = r.sticks[r.sticks.length - 1]!;
    expect(s.cx).toBe(80);
    expect(s.z).toBeCloseTo(1);
    r.g.up(1, 80, 640, 40);
    expect(r.sticks[r.sticks.length - 1]).toBeNull();
    expect(r.log).toEqual([]);
    expect(r.drags).toEqual([]);
  });
  it("one finger on the stick and another dragging the view work at the same time", () => {
    const r = rig(zone);
    r.g.down(1, 80, 700, 0);
    r.g.down(2, 300, 300, 5);
    r.g.move(1, 130, 700, 10);
    r.g.move(2, 340, 300, 15);
    expect(r.sticks[r.sticks.length - 1]!.x).toBeCloseTo(1);
    expect(r.drags).toEqual([[40, 0]]);
    // a second finger in the zone while the stick is held is a look finger, not a second stick
    r.g.up(2, 340, 300, 20);
    r.g.down(3, 60, 760, 25);
    expect(r.g.fingers).toBe(1);
    r.g.up(3, 60, 760, 40);
    expect(r.log).toEqual(["tap 60,760"]);
  });
  it("with no stick (zone null) a press in the corner is an ordinary tap", () => {
    const r = rig(null);
    r.g.down(1, 80, 700, 0);
    r.g.up(1, 80, 700, 50);
    expect(r.log).toEqual(["tap 80,700"]);
  });
  it("dropStick releases a held stick; its finger lifting later does nothing", () => {
    const r = rig(zone);
    r.g.down(1, 80, 700, 0);
    r.g.dropStick();
    expect(r.sticks[r.sticks.length - 1]).toBeNull();
    r.g.up(1, 80, 700, 30);
    expect(r.log).toEqual([]);
  });
});
