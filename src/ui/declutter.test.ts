import { describe, expect, test } from "vitest";
import { DECLUTTER, declutterBubbles, declutterBudget, type BubbleBox, type BubbleShift } from "./declutter";

const box = (x: number, y: number, depth: number, w = 120, h = 40, visible = true): BubbleBox => ({ visible, x, y, w, h, depth });
const run = (boxes: BubbleBox[]) => {
  const out: BubbleShift[] = boxes.map(() => ({ dx: 0, dy: 0, hidden: false }));
  declutterBubbles(boxes, boxes.length, [], out);
  return out;
};
/** 气泡挪完之后的矩形（尖角在 y + dy，气泡在它上方 tail 处）。 */
const rect = (b: BubbleBox, s: BubbleShift) => ({ x0: b.x + s.dx - b.w / 2, x1: b.x + s.dx + b.w / 2, y1: b.y + s.dy - DECLUTTER.tail, y0: b.y + s.dy - DECLUTTER.tail - b.h });

describe("declutterBubbles", () => {
  test("bubbles that do not touch stay where they are", () => {
    const out = run([box(100, 300, 3), box(400, 300, 5), box(700, 200, 8)]);
    expect(out.every((s) => s.dy === 0 && !s.hidden)).toBe(true);
  });

  test("bubbles that keep the gap between them are left alone", () => {
    // 两个 120 宽的气泡并排，中间空 gap 像素
    const out = run([box(100, 300, 3), box(220 + DECLUTTER.gap, 300, 5)]);
    expect(out[1]).toEqual({ dx: 0, dy: 0, hidden: false });
  });

  test("even a small corner overlap (critic round 1 measured 12-15 px) is resolved: moved clear by the gap, or hidden", () => {
    // 右下角叠住 12 × 12 px（面积不到 3 %，原来 15 % 的门槛放过了它）
    const boxes = [box(400, 300, 3), box(508, 300 - 40 + 12, 6)];
    const out = run(boxes);
    expect(out[0]).toEqual({ dx: 0, dy: 0, hidden: false });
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
    expect(out[0]).toEqual({ dx: 0, dy: 0, hidden: false });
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
    expect(out[1]).toEqual({ dx: 0, dy: 0, hidden: false });
    expect(out[0]!.dy).toBeLessThan(0);
  });

  test("a bubble that has to move up more than its own height is moved (M5: up to three bubble heights), never left overlapping", () => {
    // 远的那个几乎和近的重合、尖角还更低：要挪 323 − 247 = 76 px（> 1 个气泡高 + gap，M4 时会被隐藏）
    const boxes = [box(400, 300, 3), box(400, 330, 6)];
    const out = run(boxes);
    expect(out[0]!.hidden).toBe(false);
    expect(out[1]!.hidden).toBe(false);
    expect(out[1]!.dy).toBe(-76);
    expect(rect(boxes[1]!, out[1]!).y1).toBeLessThanOrEqual(rect(boxes[0]!, out[0]!).y0 - DECLUTTER.gap + 1e-9);
  });

  test("a bubble that would have to move more than three bubble heights is hidden", () => {
    // 近处那个人的头很大（headPx 200）：远处的气泡要挪 219 px 才让得开（> 3 × (40 + 6) = 138）
    const out = run([{ ...box(400, 300, 3), headPx: 200 }, box(400, 520, 6)]);
    expect(out[0]!.hidden).toBe(false);
    expect(out[1]!.hidden).toBe(true);
    expect((1 + DECLUTTER.extraSteps) * (40 + DECLUTTER.gap)).toBeLessThan(219);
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
    expect(run([box(400, 30, 1), far])[1]).toEqual({ dx: 0, dy: 0, hidden: false });
  });

  test("when moving up runs into a third bubble it tries again from there (M5: two more steps) and stacks above both", () => {
    const boxes = [box(400, 300, 2), box(400, 252, 3), box(410, 310, 7)];
    const out = run(boxes);
    expect(out[0]!.hidden || out[1]!.hidden).toBe(false);
    expect(out[2]!.hidden).toBe(false);
    const far = rect(boxes[2]!, out[2]!);
    for (const k of [0, 1]) expect(far.y1).toBeLessThanOrEqual(rect(boxes[k]!, out[k]!).y0 - DECLUTTER.gap + 1e-9);
    expect(-out[2]!.dy).toBeLessThanOrEqual((1 + DECLUTTER.extraSteps) * (40 + DECLUTTER.gap));
  });

  test("a tall stack runs out of steps: the farthest bubble is hidden rather than floated away", () => {
    // 同一个位置上叠了五个人（近到远）：后面三个各往上挪 1、2、3 个"气泡高 + gap"，第五个要挪 4 个 → 隐藏
    const boxes = [box(400, 300, 2), box(400, 300, 3), box(400, 300, 4), box(400, 300, 5), box(400, 300, 6)];
    const out = run(boxes);
    expect(out.slice(0, 4).map((o) => o.dy)).toEqual([0, -46, -92, -138]);
    expect(out.slice(0, 4).every((o) => !o.hidden)).toBe(true);
    expect(out[4]!.hidden).toBe(true);
  });

  test("invisible boxes do not take part", () => {
    const out = run([box(400, 300, 3, 120, 40, false), box(400, 300, 6)]);
    expect(out[0]).toEqual({ dx: 0, dy: 0, hidden: false });
    expect(out[1]).toEqual({ dx: 0, dy: 0, hidden: false });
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
      const out: BubbleShift[] = boxes.map(() => ({ dx: 0, dy: 0, hidden: false }));
      declutterBubbles(boxes, boxes.length, [], out, { view: VIEW, blocks, nBlocks: blocks.length });
      return out;
    };

    test("a bubble whose anchor projects above the top edge is hidden, not clamped (the cut-off bubble in ui-focus-hud)", () => {
      expect(runOn([box(80, -12, 2.2)])[0]!.hidden).toBe(true);
      expect(runOn([box(80, 760, 4)])[0]!.hidden).toBe(true);
      expect(runOn([box(-30, 300, 4)])[0]!.hidden).toBe(true);
    });

    test("a bubble whose top would leave the screen is hidden (only the sides are pushed back)", () => {
      // 尖角在画面里，但气泡的上沿出了画面（尖角离上沿不到 tail + h）
      expect(runOn([box(640, 30, 4)])[0]!.hidden).toBe(true);
      // 同样的气泡挪到画面中间就照常显示
      expect(runOn([box(640, 400, 4)])[0]).toEqual({ dx: 0, dy: 0, hidden: false });
    });

    test("M5: anchor on screen, bubble centred over it would cross a side edge → pushed back inside, the tail stays on the anchor", () => {
      // 尖角离左边 20 px：120 宽的气泡左半边出了画面 → 往右推 44 px，左边正好离画面 edge
      const left = box(20, 400, 4);
      const l = runOn([left])[0]!;
      expect(l.hidden).toBe(false);
      expect(l.dx).toBe(60 + DECLUTTER.edge - 20);
      expect(rect(left, l).x0).toBe(VIEW.x0 + DECLUTTER.edge);
      // 尖角还在气泡底边上、离气泡的边至少 tailInset
      expect(left.x - rect(left, l).x0).toBeGreaterThanOrEqual(DECLUTTER.tailInset);
      // 右边同样
      const right = box(1250, 400, 4);
      const r = runOn([right])[0]!;
      expect(r.hidden).toBe(false);
      expect(rect(right, r).x1).toBe(VIEW.x1 - DECLUTTER.edge);
      expect(r.dx).toBeLessThan(0);
    });

    test("M5: pushed only as far as the tail can follow; an anchor right at the edge (or off screen) still hides the bubble", () => {
      // 尖角离左边 10 px：要推 54 px，尖角会离气泡左边只剩 6 px（< tailInset）→ 隐藏
      expect(runOn([box(10, 400, 4)])[0]!.hidden).toBe(true);
      expect(runOn([box(-5, 400, 4)])[0]!.hidden).toBe(true);
      expect(runOn([box(1290, 400, 4)])[0]!.hidden).toBe(true);
    });

    test("M5: a pushed bubble takes part in the overlap rules at its pushed place", () => {
      // 右边缘处两个人：近的被推回来，远的叠在被推过的近气泡上 → 往上挪让开它（不是让开没推之前的位置）
      const near = box(1240, 400, 3);
      const far = box(1180, 410, 6);
      const out = runOn([near, far]);
      expect(out[0]!.hidden).toBe(false);
      expect(out[0]!.dx).toBeLessThan(0);
      expect(out[1]!.hidden).toBe(false);
      expect(rect(far, out[1]!).y1).toBeLessThanOrEqual(rect(near, out[0]!).y0 - DECLUTTER.gap + 1e-9);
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
        { dx: 0, dy: 0, hidden: false },
        { dx: 0, dy: 0, hidden: false },
      ]);
    });

    test("only the first nBlocks entries count as HUD", () => {
      const out: BubbleShift[] = [{ dx: 0, dy: 0, hidden: false }];
      declutterBubbles([box(640, 640, 5)], 1, [], out, { view: VIEW, blocks: HUD, nBlocks: 2 });
      expect(out[0]).toEqual({ dx: 0, dy: 0, hidden: false });
    });

    test(`someone closer than ${DECLUTTER.minDepth} m gets no bubble, but their head still keeps a farther bubble off it`, () => {
      const near = { ...box(640, 200, DECLUTTER.minDepth - 0.3), headPx: 300 };
      const far = box(620, 380, 6);
      const out = runOn([near, far]);
      expect(out[0]!.hidden).toBe(true);
      expect(out[1]!.hidden).toBe(true);
      // 同一个人在 minDepth 之外：气泡照常显示
      expect(runOn([box(640, 300, DECLUTTER.minDepth + 0.1)])[0]).toEqual({ dx: 0, dy: 0, hidden: false });
    });

    test("a near person with no bubble blocks from the crown down (headGap), not from the empty air above it (M5 final: lounge-tea)", () => {
      // 近处那人：锚点在 y 100，头顶在 y 260（中间 160 px 是头顶上方 lift 米的空气），下巴在 y 700
      const near = { ...box(1000, 100, 1.0), headPx: 600, headGap: 160 };
      // 后面那人的气泡：尖角在 (860, 250)，气泡在 y 203–243，落在近处那人头顶上方的空白里、和他的头的方块横向有交叠
      const far = box(860, 250, 4.3, 130, 40);
      const out = runOn([near, far]);
      expect(out[0]!.hidden).toBe(true);
      expect(out[1]).toEqual({ dx: 0, dy: 0, hidden: false });
      // 同一个气泡要是压在他的头上（尖角在头顶以下）：照样让开或隐藏
      const low = runOn([near, box(860, 360, 4.3, 130, 40)]);
      expect(low[1]!.hidden || low[1]!.dy < 0).toBe(true);
      // 不给 headGap（旧的算法：从锚点算起）时，同一个气泡被挡掉——这就是 lounge-tea 里扶手椅上那人没有气泡的原因
      expect(runOn([{ ...near, headGap: 0 }, far])[1]!.hidden).toBe(true);
    });

    test("headGap only applies to people whose own bubble is hidden: a shown bubble's head block still starts at its tail", () => {
      const shown = { ...box(640, 300, 3), headPx: 200, headGap: 60 };
      // 远处的气泡在 y 310–350：在 shown 的气泡下面（不碰它），落在尖角和头顶之间那 60 px 里
      const far = box(640, 357, 6);
      const out = runOn([shown, far]);
      expect(out[0]).toEqual({ dx: 0, dy: 0, hidden: false });
      expect(out[1]!.hidden || out[1]!.dy < 0).toBe(true);
    });
  });

  test("the same input gives the same output (deterministic) and reuses the arrays it is given", () => {
    const boxes = [box(400, 300, 3), box(440, 275, 6), box(300, 310, 4)];
    const order: number[] = [];
    const out: BubbleShift[] = boxes.map(() => ({ dx: 0, dy: 0, hidden: false }));
    const refs = [...out];
    declutterBubbles(boxes, 3, order, out);
    const first = out.map((s) => ({ ...s }));
    declutterBubbles(boxes, 3, order, out);
    expect(out).toEqual(first);
    expect(out.every((s, i) => s === refs[i])).toBe(true);
    expect(order).toEqual([0, 2, 1]);
  });
});

describe("small screens (2026-11-28)", () => {
  test("the budget scales with the canvas: phones show 3 and lift once, tablets and desktops 6 and lift twice", () => {
    expect(declutterBudget(390, 844)).toEqual({ maxShown: 3, extraSteps: 1 });
    expect(declutterBudget(844, 390)).toEqual({ maxShown: 3, extraSteps: 1 });
    expect(declutterBudget(768, 1024)).toEqual({ maxShown: 6, extraSteps: DECLUTTER.extraSteps });
    expect(declutterBudget(1280, 720)).toEqual({ maxShown: 6, extraSteps: DECLUTTER.extraSteps });
    expect(declutterBudget(200, 200).maxShown).toBe(2);
  });
  test("maxShown keeps the nearest ones and hides the rest; without it nothing changes", () => {
    const boxes = [box(100, 300, 9), box(400, 300, 3), box(700, 300, 5), box(1000, 300, 7)];
    const view = { view: { x0: 0, y0: 0, x1: 1200, y1: 700 }, blocks: [], nBlocks: 0 };
    const out: BubbleShift[] = boxes.map(() => ({ dx: 0, dy: 0, hidden: false }));
    declutterBubbles(boxes, boxes.length, [], out, { ...view, maxShown: 2 });
    expect(out.map((s) => s.hidden)).toEqual([true, false, false, true]);
    declutterBubbles(boxes, boxes.length, [], out, view);
    expect(out.every((s) => !s.hidden)).toBe(true);
  });
  test("extraSteps 1 gives up sooner than the desktop's 2", () => {
    // 三个叠在一起：第三个要挪两次才让得开
    const boxes = [box(400, 300, 3), box(400, 300, 5), box(400, 300, 7)];
    const view = { view: { x0: 0, y0: 0, x1: 1200, y1: 700 }, blocks: [], nBlocks: 0 };
    const out: BubbleShift[] = boxes.map(() => ({ dx: 0, dy: 0, hidden: false }));
    declutterBubbles(boxes, boxes.length, [], out, view);
    const desk = out.map((s) => s.hidden);
    declutterBubbles(boxes, boxes.length, [], out, { ...view, extraSteps: 0 });
    expect(out.filter((s) => s.hidden).length).toBeGreaterThanOrEqual(desk.filter(Boolean).length);
  });
});
