/**
 * 头顶气泡的去重叠（M4 批次 D；界面 critic 第 1 轮之后加了画面边界、HUD 和最近距离；M5 批次 B 加了水平推回和多挪两档）：纯函数，每帧调，不分配
 * （输入、输出、排序用的数组都是调用方预先开好、每帧复用的）。
 *
 * 规则：
 *   1. 按离镜头从近到远排（depth 升序；一样远的按下标）。近的先放，放下就不再动。
 *   2. 每个气泡的矩形 = 尖角在 (x, y)，气泡在尖角上方 tail 像素处、宽 w 高 h。已经放下的气泡还额外占一块"头"的矩形：
 *      尖角下方、边长 max(h × head, headPx) 的方块（近处那个人的头在这里——远处的气泡不该叠在近处人的头上；headPx 是调用方投影出来的头高）。
 *   3. 占用的区域有三种：
 *        别的气泡  四周外扩 gap 像素，碰到一点就算叠住（角叠也不行）；
 *        HUD       调用方给的屏幕矩形（计时条、头像按钮、"回到座位"、提示条、视角按钮），同样外扩 gap、碰到就算；
 *        头        重叠超过自己面积的 overlap 才算（头是个粗略的方块，擦边不算）。
 *      叠住了 → 往上挪，挪到刚好让开所有叠住的那几块；挪完再查一遍，还叠住（挪上去又碰到了别的）就从那里再挪一次，
 *      最多挪 1 + extraSteps 次、总共不超过 (1 + extraSteps) 个"气泡高 + gap"（M4 critic：只试一次时走动画面里 4 个在学的人只显示 2–3 个气泡）；
 *      还不行 → 隐藏（远的让近的）。
 *   4. 给了画面矩形（view）时：尖角不在画面里 → 隐藏。尖角在画面里、只是气泡居中会超出左右边缘（离边不到 edge）→ 气泡水平推回画面里，
 *      尖角留在原处（输出 dx：气泡相对尖角往右挪了多少；小尖角跟着在气泡里偏开），推到尖角离气泡的边不到 tailInset 还不够 → 隐藏。
 *      上下出了画面（挪完之后）→ 隐藏，不夹到边上。
 *   5. 离镜头不到 minDepth 米的不显示（脸贴着镜头的人，头顶的锚点早就出了画面上沿）；但他的头还是占着那块地方，远处的气泡照样要让开。
 *      这块"头"从他的头顶算起（headGap），不从锚点算：他没有气泡，头顶上方那段是空的（M5 最终验收）。
 *      再近（头离镜头不到 0.5 m）的人整个不画，也就不进这里（avatar/crowd.ts、actors/sight.ts 的 tooNearCamera）。
 *   6. 不可见的（离得太远、在镜头背后、不在画面里）不参与，输出 dy = 0、hidden = false（它们本来就不显示）。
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
  /**
   * 尖角往下多少像素是头顶（锚点在头顶上方 BUBBLE.lift 米）；0 / 不给 = 当作就在尖角处。
   * 只用在不显示气泡的近处的人身上（规则 5）：他没有气泡，头顶上方那 lift 米是空的——人离镜头 1 m 时这段空气投影出来有一百多像素，
   * 不该挡住后面的人的气泡（M5 最终验收：lounge-tea 里扶手椅上那人的气泡被近处那张脸上方的空白挡掉了）。
   */
  headGap?: number;
};
/** dx：气泡本身相对尖角水平挪了多少（像素，右为正；尖角不动）；dy：尖角连同气泡往上挪了多少（负数）。 */
export type BubbleShift = { dx: number; dy: number; hidden: boolean };
/** 屏幕上的一块矩形（CSS 像素，页面坐标）。 */
export type ScreenRect = { x0: number; y0: number; x1: number; y1: number };
/**
 * 画面和 HUD（可选）：view = 画布在页面上的矩形；blocks[0..nBlocks) = 已经被界面占着的矩形（调用方每帧复用同一个数组，nBlocks 之后的元素不看）。
 */
export type DeclutterView = {
  view: ScreenRect;
  blocks: readonly ScreenRect[];
  nBlocks: number;
  /**
   * 小屏（2026-11-28 手机适配，declutterBudget）：最多显示几个气泡（近的先放，放满了后面的都隐藏）和往上多挪几次。不给 = 不限、DECLUTTER.extraSteps。
   * 桌面不给这两项，行为和以前完全一样。
   */
  maxShown?: number;
  extraSteps?: number;
};

/**
 * 小屏上气泡少一点、不往上叠太高（2026-11-28）：按画布面积，每 11 万 CSS 像素一个气泡（四舍五入）、2 到 6 个；短边不到 600 px（手机）时只多挪 1 次（桌面 2 次）。
 * 竖屏 390 × 844 / 横屏 844 × 390：3 个、多挪 1 次；平板 768 × 1024：6 个、多挪 2 次；1280 × 720 的桌面：6 个（和场上 NPC 气泡的上限一样，等于不限）。
 */
export function declutterBudget(w: number, h: number): { maxShown: number; extraSteps: number } {
  const maxShown = Math.max(2, Math.min(6, Math.round((w * h) / 110_000)));
  return { maxShown, extraSteps: Math.min(w, h) < 600 ? 1 : DECLUTTER.extraSteps };
}

export const DECLUTTER = {
  /** 叠在一个"头"上超过自己面积的这么多算"叠住了"（别的气泡和 HUD：碰到就算）。 */
  overlap: 0.15,
  /** 气泡和别的气泡、HUD 之间至少空这么多（像素）。critic 第 1 轮量到 12–15 px 的角叠：2 → 6，而且角叠也算叠住。 */
  gap: 6,
  /** 尖角伸出气泡底边的长度（像素；= style.css 的 --bubble-tail）。 */
  tail: 7,
  /** 已放下的气泡下方"头"的那一块：边长 = 气泡高 × head。 */
  head: 1.1,
  /** 气泡离画面边缘至少这么多像素，不然隐藏（不夹到边上、不被切掉一半）。 */
  edge: 4,
  /** 离镜头不到这么远（米）的人不显示气泡。 */
  minDepth: 1.5,
  /** 第一次往上挪之后还叠住时，再从那里往上挪几次（总高度也按 1 + extraSteps 个"气泡高 + gap"封顶）。 */
  extraSteps: 2,
  /** 水平推回时，尖角离气泡左右边至少这么多像素（圆角 14 px，小尖角半宽 7 px；= style.css 里 .bubble 的 border-radius）。 */
  tailInset: 14,
} as const;

const BUBBLE_RECT = 0;
const HEAD_RECT = 1;
const HUD_RECT = 2;

// 已放下的矩形（模块级的复用数组：每个气泡最多两块，加上 HUD 的那几块）
let rx0: number[] = [];
let ry0: number[] = [];
let rx1: number[] = [];
let ry1: number[] = [];
let rk: number[] = [];

/** 矩形 (a) 和第 i 块占用区是否叠住；叠住时返回要往上挪多少才让开（> 0），否则 0。 */
const conflict = (ax0: number, ay0: number, ax1: number, ay1: number, limit: number, i: number): number => {
  const pad = rk[i] === HEAD_RECT ? 0 : DECLUTTER.gap;
  const bx0 = rx0[i]! - pad;
  const by0 = ry0[i]! - pad;
  const bx1 = rx1[i]! + pad;
  const by1 = ry1[i]! + pad;
  const w = Math.min(ax1, bx1) - Math.max(ax0, bx0);
  const h = Math.min(ay1, by1) - Math.max(ay0, by0);
  if (!(w > 0 && h > 0)) return 0;
  if (rk[i] === HEAD_RECT && w * h <= limit) return 0;
  return ay1 - by0 + (rk[i] === HEAD_RECT ? DECLUTTER.gap : 0);
};

/**
 * boxes[0..n) → out[0..n)（out 的元素调用方预先建好）。order 是排序用的草稿数组（长度会被设成可见的个数）。
 * screen：画面矩形和 HUD 占着的矩形（不给 = 不查画面边界和 HUD，只在气泡之间去重叠）。
 */
export function declutterBubbles(boxes: readonly BubbleBox[], n: number, order: number[], out: BubbleShift[], screen?: DeclutterView): void {
  order.length = 0;
  for (let i = 0; i < n; i++) {
    out[i]!.dx = 0;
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
  const nBlocks = screen ? screen.nBlocks : 0;
  const cap = 2 * n + nBlocks;
  if (rx0.length < cap) {
    rx0 = new Array(cap).fill(0);
    ry0 = new Array(cap).fill(0);
    rx1 = new Array(cap).fill(0);
    ry1 = new Array(cap).fill(0);
    rk = new Array(cap).fill(0);
  }
  let placed = 0;
  for (let b = 0; b < nBlocks; b++) {
    const r = screen!.blocks[b]!;
    if (!(r.x1 > r.x0 && r.y1 > r.y0)) continue;
    rx0[placed] = r.x0;
    ry0[placed] = r.y0;
    rx1[placed] = r.x1;
    ry1[placed] = r.y1;
    rk[placed] = HUD_RECT;
    placed++;
  }
  const view = screen?.view ?? null;
  const steps = screen?.extraSteps ?? DECLUTTER.extraSteps;
  const maxShown = screen?.maxShown ?? Infinity;
  let shown = 0;
  const addHead = (b: BubbleBox, fromCrown: boolean) => {
    // 尖角下面"头"的那一块（按没挪过的尖角算：头不会跟着气泡往上挪）。fromCrown：从头顶算起（没有气泡的人，见 headGap）
    const gap = fromCrown ? Math.max(0, b.headGap ?? 0) : 0;
    const hs = Math.max(b.h * DECLUTTER.head, (b.headPx ?? 0) - gap);
    rx0[placed] = b.x - hs / 2;
    rx1[placed] = b.x + hs / 2;
    ry0[placed] = b.y + gap;
    ry1[placed] = b.y + gap + hs;
    rk[placed] = HEAD_RECT;
    placed++;
  };
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!;
    const b = boxes[i]!;
    // 脸贴着镜头的人：不显示气泡，但他的头照样挡着后面的人
    if (b.depth < DECLUTTER.minDepth) {
      out[i]!.hidden = true;
      addHead(b, true);
      continue;
    }
    if ((view && (b.x < view.x0 || b.x > view.x1 || b.y < view.y0 || b.y > view.y1)) || shown >= maxShown) {
      out[i]!.hidden = true;
      continue;
    }
    // 水平：尖角在画面里，气泡居中会出左右边 → 推回来（尖角不动，最多推到尖角离气泡的边 tailInset）
    let dx = 0;
    if (view) {
      const lo = view.x0 + DECLUTTER.edge;
      const hi = view.x1 - DECLUTTER.edge;
      if (b.x - b.w / 2 < lo) dx = lo - (b.x - b.w / 2);
      else if (b.x + b.w / 2 > hi) dx = hi - (b.x + b.w / 2);
      if (Math.abs(dx) > b.w / 2 - DECLUTTER.tailInset || b.x + dx - b.w / 2 < lo || b.x + dx + b.w / 2 > hi) {
        out[i]!.hidden = true;
        continue;
      }
    }
    const x0 = b.x + dx - b.w / 2;
    const x1 = b.x + dx + b.w / 2;
    let y1 = b.y - DECLUTTER.tail; // 气泡底边
    let y0 = y1 - b.h;
    const limit = Math.max(1, b.w * b.h) * DECLUTTER.overlap;
    const maxLift = (1 + steps) * (b.h + DECLUTTER.gap);
    let dy = 0;
    let clear = false;
    for (let attempt = 0; attempt <= steps; attempt++) {
      let need = 0;
      for (let r = 0; r < placed; r++) need = Math.max(need, conflict(x0, y0, x1, y1, limit, r));
      if (need === 0) {
        clear = true;
        break;
      }
      if (-dy + need > maxLift) break;
      dy -= need;
      y0 -= need;
      y1 -= need;
    }
    if (!clear) {
      // 最后一次挪完还没查过：查一遍
      let still = false;
      for (let r = 0; r < placed && !still; r++) if (conflict(x0, y0, x1, y1, limit, r) > 0) still = true;
      if (still || -dy > maxLift) {
        out[i]!.hidden = true;
        continue;
      }
    }
    // 气泡（挪完之后）上下必须整个在画面里、离边缘至少 edge：不夹到边上（左右已经推回来了）
    if (view && (y0 < view.y0 + DECLUTTER.edge || y1 > view.y1 - DECLUTTER.edge)) {
      out[i]!.hidden = true;
      continue;
    }
    out[i]!.dx = dx;
    out[i]!.dy = dy;
    rx0[placed] = x0;
    ry0[placed] = y0;
    rx1[placed] = x1;
    ry1[placed] = y1;
    rk[placed] = BUBBLE_RECT;
    placed++;
    shown++;
    addHead(b, false);
  }
}
