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

  test("a small overlap below the threshold is left alone", () => {
    // 横向只重叠 10 px（120 宽的 8 %）
    const out = run([box(100, 300, 3), box(210, 300, 5)]);
    expect(out[1]).toEqual({ dy: 0, hidden: false });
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
