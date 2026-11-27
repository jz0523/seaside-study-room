/**
 * 头顶气泡的去重叠（M4 批次 D）：纯函数，每帧调，不分配（输入、输出、排序用的数组都是调用方预先开好、每帧复用的）。
 *
 * 规则：
 *   1. 按离镜头从近到远排（depth 升序；一样远的按下标）。近的先放，放下就不再动。
 *   2. 每个气泡的矩形 = 尖角在 (x, y)，气泡在尖角上方 tail 像素处、宽 w 高 h。已经放下的气泡还额外占一块"头"的矩形：
 *      尖角下方、边长 max(h × head, headPx) 的方块（近处那个人的头在这里——远处的气泡不该叠在近处人的头上；headPx 是调用方投影出来的头高）。
 *   3. 后放的气泡和已放的任何一块矩形的重叠面积超过自己面积的 overlap → 往上挪，挪到刚好让开所有超标的那几块（再空 gap 像素）；
 *      要挪的距离超过自己的 1 个气泡高 → 隐藏。挪完再查一遍，还有超标的 → 隐藏（远的让近的）。
 *   4. 不可见的（离得太远、在镜头背后、不在画面里）不参与，输出 dy = 0、hidden = false（它们本来就不显示）。
 */
export type BubbleBox = {
  visible: boolean;
  /** 尖角在页面上的位置（CSS 像素）。 */
  x: number;
  y: number;
  /** 气泡本身的宽、高（CSS 像素，不含尖角）。 */
  w: number;
  h: number;
  /** 离镜头多远（米）：越近越先放。 */
  depth: number;
  /**
   * 这个人的头在屏幕上从尖角往下占多高（像素：尖角到下巴的投影长度）；0 = 不知道，按气泡高 × head 算。
   * 近处的人头比气泡大得多，远处的气泡要躲开的是整颗头。
   */
  headPx?: number;
};
export type BubbleShift = { dy: number; hidden: boolean };

export const DECLUTTER = {
  /** 重叠超过自己面积的这么多算"叠住了"。 */
  overlap: 0.15,
  /** 挪开之后和别人之间留的空（像素）。 */
  gap: 2,
  /** 尖角伸出气泡底边的长度（像素；= style.css 的 --bubble-tail）。 */
  tail: 7,
  /** 已放下的气泡下方"头"的那一块：边长 = 气泡高 × head。 */
  head: 1.1,
} as const;

// 已放下的矩形（模块级的复用数组：每个气泡最多两块）
let rx0: number[] = [];
let ry0: number[] = [];
let rx1: number[] = [];
let ry1: number[] = [];

const overlapArea = (ax0: number, ay0: number, ax1: number, ay1: number, i: number) => {
  const w = Math.min(ax1, rx1[i]!) - Math.max(ax0, rx0[i]!);
  const h = Math.min(ay1, ry1[i]!) - Math.max(ay0, ry0[i]!);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * boxes[0..n) → out[0..n)（out 的元素调用方预先建好）。order 是排序用的草稿数组（长度会被设成可见的个数）。
 */
export function declutterBubbles(boxes: readonly BubbleBox[], n: number, order: number[], out: BubbleShift[]): void {
  order.length = 0;
  for (let i = 0; i < n; i++) {
    out[i]!.dy = 0;
    out[i]!.hidden = false;
    if (boxes[i]!.visible) order.push(i);
  }
  // 插入排序：最多十来个，不调 Array.sort（它可能分配）
  for (let k = 1; k < order.length; k++) {
    const v = order[k]!;
    const dv = boxes[v]!.depth;
    let j = k - 1;
    while (j >= 0 && (boxes[order[j]!]!.depth > dv || (boxes[order[j]!]!.depth === dv && order[j]! > v))) {
      order[j + 1] = order[j]!;
      j--;
    }
    order[j + 1] = v;
  }
  if (rx0.length < 2 * n) {
    rx0 = new Array(2 * n).fill(0);
    ry0 = new Array(2 * n).fill(0);
    rx1 = new Array(2 * n).fill(0);
    ry1 = new Array(2 * n).fill(0);
  }
  let placed = 0;
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!;
    const b = boxes[i]!;
    const x0 = b.x - b.w / 2;
    const x1 = b.x + b.w / 2;
    let y1 = b.y - DECLUTTER.tail; // 气泡底边
    let y0 = y1 - b.h;
    const area = Math.max(1, b.w * b.h);
    const limit = area * DECLUTTER.overlap;
    let need = 0;
    for (let r = 0; r < placed; r++) if (overlapArea(x0, y0, x1, y1, r) > limit) need = Math.max(need, y1 - ry0[r]! + DECLUTTER.gap);
    let dy = 0;
    if (need > 0) {
      if (need > b.h) {
        out[i]!.hidden = true;
        continue;
      }
      dy = -need;
      y0 += dy;
      y1 += dy;
      let still = false;
      for (let r = 0; r < placed && !still; r++) if (overlapArea(x0, y0, x1, y1, r) > limit) still = true;
      if (still) {
        out[i]!.hidden = true;
        continue;
      }
    }
    out[i]!.dy = dy;
    // 放下：气泡本身 + 尖角下面"头"的那一块（按没挪过的尖角算：头不会跟着气泡往上挪）
    rx0[placed] = x0;
    ry0[placed] = y0;
    rx1[placed] = x1;
    ry1[placed] = y1;
    placed++;
    const hs = Math.max(b.h * DECLUTTER.head, b.headPx ?? 0);
    rx0[placed] = b.x - hs / 2;
    rx1[placed] = b.x + hs / 2;
    ry0[placed] = b.y;
    ry1[placed] = b.y + hs;
    placed++;
  }
}
