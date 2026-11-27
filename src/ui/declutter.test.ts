import { describe, expect, test } from "vitest";
import { DECLUTTER, declutterBubbles, type BubbleBox, type BubbleShift } from "./declutter";

const box = (x: number, y: number, depth: number, w = 120, h = 40, visible = true): BubbleBox => ({ visible, x, y, w, h, depth });
const run = (boxes: BubbleBox[]) => {
  const out: BubbleShift[] = boxes.map(() => ({ dy: 0, hidden: false }));
  declutterBubbles(boxes, boxes.length, [], out);
  return out;
};
/** 气泡挪完之后的矩形（尖角在 y + dy，气泡在它上方 tail 处）。 */
const rect = (b: BubbleBox, s: BubbleShift) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, y1: b.y + s.dy - DECLUTTER.tail, y0: b.y + s.dy - DECLUTTER.tail - b.h });

describe("declutterBubbles", () => {
  test("bubbles that do not touch stay where they are", () => {
    const out = run([box(100, 300, 3), box(400, 300, 5), box(700, 200, 8)]);
    expect(out.every((s) => s.dy === 0 && !s.hidden)).toBe(true);
  });

  test("bubbles that keep the gap between them are left alone", () => {
    // 两个 120 宽的气泡并排，中间空 gap 像素
    const out = run([box(100, 300, 3), box(220 + DECLUTTER.gap, 300, 5)]);
    expect(out[1]).toEqual({ dy: 0, hidden: false });
  });

  test("even a small corner overlap (critic round 1 measured 12-15 px) is resolved: moved clear by the gap, or hidden", () => {
    // 右下角叠住 12 × 12 px（面积不到 3 %，原来 15 % 的门槛放过了它）
    const boxes = [box(400, 300, 3), box(508, 300 - 40 + 12, 6)];
    const out = run(boxes);
    expect(out[0]).toEqual({ dy: 0, hidden: false });
    if (!out[1]!.hidden) {
      const a = rect(boxes[0]!, out[0]!);
      const b = rect(boxes[1]!, out[1]!);
      expect(b.y1).toBeLessThanOrEqual(a.y0 - DECLUTTER.gap + 1e-9);
    }
    expect(out[1]!.hidden || out[1]!.dy < 0).toBe(true);
  });

  test("the farther of two overlapping bubbles moves up just clear of the nearer one", () => {
    const boxes = [box(400, 300, 3), box(440, 275, 6)];
    const out = run(boxes);
    expect(out[0]).toEqual({ dy: 0, hidden: false });
    expect(out[1]!.hidden).toBe(false);
    expect(out[1]!.dy).toBeLessThan(0);
    expect(-out[1]!.dy).toBeLessThanOrEqual(40); // 最多挪 1 个气泡高
    const a = rect(boxes[0]!, out[0]!);
    const b = rect(boxes[1]!, out[1]!);
    expect(b.y1).toBeLessThanOrEqual(a.y0 - DECLUTTER.gap + 1e-9);
  });

  test("near bubbles are placed first whatever the input order", () => {
    const boxes = [box(440, 275, 6), box(400, 300, 3)];
    const out = run(boxes);
    expect(out[1]).toEqual({ dy: 0, hidden: false });
    expect(out[0]!.dy).toBeLessThan(0);
  });

  test("a bubble that would have to move more than its own height is hidden", () => {
    // 远的那个几乎和近的重合、尖角还更低：要挪 40 + 7 + … > 40
    const out = run([box(400, 300, 3), box(400, 330, 6)]);
    expect(out[1]!.hidden).toBe(true);
    expect(out[0]!.hidden).toBe(false);
  });

  test("a far bubble on top of a nearer person's head is moved or hidden, never left there", () => {
    // 远的气泡的矩形正好落在近处那个人的头上（近处气泡尖角的下方）
    const near = box(400, 200, 2);
    const far = box(400, 200 + DECLUTTER.tail + 40 + 10, 9);
    const out = run([near, far]);
    expect(out[1]!.hidden || out[1]!.dy < 0).toBe(true);
    if (!out[1]!.hidden) {
      const r = rect(far, out[1]!);
      expect(r.y1 <= near.y || r.y0 >= near.y + 40 * DECLUTTER.head).toBe(true);
    }
  });

  test("a near person's big head (headPx) keeps a far bubble off it even well below the near bubble", () => {
    const near = { ...box(400, 30, 1), headPx: 260 };
    const far = box(380, 200, 8);
    expect(run([near, far])[1]!.hidden).toBe(true);
    // 不给 headPx 时只按一个气泡高算头：这么低的远处气泡不受影响
    expect(run([box(400, 30, 1), far])[1]).toEqual({ dy: 0, hidden: false });
  });

  test("when moving up runs into a third bubble the far one is hidden", () => {
    const boxes = [box(400, 300, 2), box(400, 252, 3), box(410, 310, 7)];
    const out = run(boxes);
    expect(out[0]!.hidden || out[1]!.hidden).toBe(false);
    expect(out[2]!.hidden).toBe(true);
  });

  test("invisible boxes do not take part", () => {
    const out = run([box(400, 300, 3, 120, 40, false), box(400, 300, 6)]);
    expect(out[0]).toEqual({ dy: 0, hidden: false });
    expect(out[1]).toEqual({ dy: 0, hidden: false });
  });

  describe("the screen edge, the HUD and people right in front of the camera (critic round 1)", () => {
    const VIEW = { x0: 0, y0: 0, x1: 1280, y1: 720 };
    // 左上角的计时条（专注时）和右上角的视角按钮、底部的"回到座位"
    const HUD = [
      { x0: 16, y0: 16, x1: 302, y1: 62 },
      { x0: 1130, y0: 16, x1: 1264, y1: 52 },
      { x0: 497, y0: 612, x1: 783, y1: 660 },
    ];
    const runOn = (boxes: BubbleBox[], blocks = HUD) => {
      const out: BubbleShift[] = boxes.map(() => ({ dy: 0, hidden: false }));
      declutterBubbles(boxes, boxes.length, [], out, { view: VIEW, blocks, nBlocks: blocks.length });
      return out;
    };

    test("a bubble whose anchor projects above the top edge is hidden, not clamped (the cut-off bubble in ui-focus-hud)", () => {
      expect(runOn([box(80, -12, 2.2)])[0]!.hidden).toBe(true);
      expect(runOn([box(80, 760, 4)])[0]!.hidden).toBe(true);
      expect(runOn([box(-30, 300, 4)])[0]!.hidden).toBe(true);
    });

    test("a bubble any part of which would leave the screen is hidden", () => {
      // 尖角在画面里，但气泡的上沿出了画面（尖角离上沿不到 tail + h）
      expect(runOn([box(640, 30, 4)])[0]!.hidden).toBe(true);
      // 尖角离左边 20 px：120 宽的气泡左半边出了画面
      expect(runOn([box(20, 400, 4)])[0]!.hidden).toBe(true);
      // 同样的气泡挪到画面中间就照常显示
      expect(runOn([box(640, 400, 4)])[0]).toEqual({ dy: 0, hidden: false });
    });

    test("a bubble is never left on a HUD element: one that would sit on the timer pill is hidden (moving up leaves the screen)", () => {
      // 尖角在计时条正下方一点：气泡的下半截压在计时条上
      const out = runOn([box(150, 90, 4)]);
      expect(out[0]!.hidden).toBe(true);
    });

    test("a bubble just above the bottom dock moves up clear of it by the gap", () => {
      const b = box(640, 640, 5);
      const out = runOn([b]);
      expect(out[0]!.hidden).toBe(false);
      const r = rect(b, out[0]!);
      expect(r.y1).toBeLessThanOrEqual(HUD[2]!.y0 - DECLUTTER.gap + 1e-9);
    });

    test("bubbles away from every HUD element are unaffected by it", () => {
      expect(runOn([box(640, 360, 4), box(900, 300, 6)])).toEqual([
        { dy: 0, hidden: false },
        { dy: 0, hidden: false },
      ]);
    });

    test("only the first nBlocks entries count as HUD", () => {
      const out: BubbleShift[] = [{ dy: 0, hidden: false }];
      declutterBubbles([box(640, 640, 5)], 1, [], out, { view: VIEW, blocks: HUD, nBlocks: 2 });
      expect(out[0]).toEqual({ dy: 0, hidden: false });
    });

    test(`someone closer than ${DECLUTTER.minDepth} m gets no bubble, but their head still keeps a farther bubble off it`, () => {
      const near = { ...box(640, 200, DECLUTTER.minDepth - 0.3), headPx: 300 };
      const far = box(620, 380, 6);
      const out = runOn([near, far]);
      expect(out[0]!.hidden).toBe(true);
      expect(out[1]!.hidden).toBe(true);
      // 同一个人在 minDepth 之外：气泡照常显示
      expect(runOn([box(640, 300, DECLUTTER.minDepth + 0.1)])[0]).toEqual({ dy: 0, hidden: false });
    });
  });

  test("the same input gives the same output (deterministic) and reuses the arrays it is given", () => {
    const boxes = [box(400, 300, 3), box(440, 275, 6), box(300, 310, 4)];
    const order: number[] = [];
    const out: BubbleShift[] = boxes.map(() => ({ dy: 0, hidden: false }));
    const refs = [...out];
    declutterBubbles(boxes, 3, order, out);
    const first = out.map((s) => ({ ...s }));
    declutterBubbles(boxes, 3, order, out);
    expect(out).toEqual(first);
    expect(out.every((s, i) => s === refs[i])).toBe(true);
    expect(order).toEqual([0, 2, 1]);
  });
});
