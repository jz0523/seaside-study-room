/**
 * 触屏手势（2026-11-28 手机与平板适配）：纯逻辑，不碰 DOM（input.ts 把 pointerType 为 "touch" 的指针事件喂进来，单测直接喂坐标和时刻）。
 *
 * ── 判定 ──
 *   点按：一根手指按下到抬起不超过 TOUCH.tapMs（300 ms），期间离按下点始终不到 TOUCH.tapPx（10 px），
 *         而且这段时间里没有第二根手指参与过捏合 → tap(x, y)：和鼠标点击同一套拾取（走路 / 坐下 / 茶水台 / 软木板）。
 *   拖动：一根手指离按下点 ≥ TOUCH.tapPx 之后就是拖动（不再算点按），之后每次移动 drag(dx, dy)，第一次的位移从按下点算起
 *         （和鼠标一样：越过阈值前走过的那段也转进视角里）。方向交给 CameraRig.drag：视线跟着手指走，往右拖往右看。
 *   捏合：画面上（摇杆之外）同时有两根手指 → 每次移动 pinch(上一次两指距离 / 这一次两指距离)：分开 < 1（拉近）、合拢 > 1（拉远）。
 *         捏合时不转视角；松开一根之后剩下那根接着当拖动（不会再算点按）。第三根及以后的手指不理。
 *   摇杆：按下点在摇杆区（zone() 给的矩形；null = 现在没有摇杆：坐着、专注、面板打开）里、并且还没有摇杆 → 这根手指归摇杆：
 *         摇杆中心就是按下点（夹在区域里），之后每次移动 stick(…)：方向和大小（stickVector），抬起 stick(null)。
 *         摇杆的手指不触发点按、拖动或捏合；另一根手指同时可以在画面别处拖动转视角（一指摇杆、一指环顾）。
 */
export const TOUCH = {
  /** 点按：按下到抬起离按下点始终不到这么多像素（CSS px）。 */
  tapPx: 10,
  /** 点按：按下到抬起不超过这么多毫秒。长按（更久）什么都不做。 */
  tapMs: 300,
  /** 摇杆底盘的半径（px）：拇指离中心这么远 = 推满（正常走路速度）。 */
  stickRadius: 48,
  /** 摇杆死区（推满的比例）：更小的偏移当作没推。之后线性映射到 0–1：小幅度慢走、推满正常速度。 */
  stickDead: 0.12,
  /** 摇杆底盘离屏幕（安全区）边缘的留白（px）。 */
  stickMargin: 20,
} as const;

export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type Insets = { top: number; right: number; bottom: number; left: number };
export const NO_INSETS: Insets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/**
 * 摇杆区：左下角一块（安全区以内）。宽 = 视口宽的 42 %、夹在 [140, 260] px；高 = 视口高的 42 %、夹在 [140, 300] px。
 * 竖屏 390 × 844：164 × 300（下面三分之一多一点的左半边）；横屏 844 × 390：260 × 164。按下点落在这里才会出摇杆，别处的手指照旧点按 / 转视角。
 */
export function stickZone(w: number, h: number, safe: Insets = NO_INSETS): Rect {
  const zw = Math.min(260, Math.max(140, w * 0.42));
  const zh = Math.min(300, Math.max(140, h * 0.42));
  return { x0: safe.left, y0: Math.max(safe.top, h - safe.bottom - zh), x1: Math.min(w - safe.right, safe.left + zw), y1: h - safe.bottom };
}

/** 摇杆不在用时底盘停在哪（中心）：摇杆区左下角，离边 stickMargin。 */
export function stickRest(zone: Rect, radius: number = TOUCH.stickRadius): { x: number; y: number } {
  return { x: zone.x0 + TOUCH.stickMargin + radius, y: zone.y1 - TOUCH.stickMargin - radius };
}

/** 按下点作摇杆中心：夹在摇杆区里（底盘整个在区里、离边留 stickMargin 的一半），所以贴着屏幕边按下时底盘不出屏。 */
export function stickCenter(zone: Rect, x: number, y: number, radius: number = TOUCH.stickRadius): { x: number; y: number } {
  const m = radius + TOUCH.stickMargin / 2;
  const clampTo = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return { x: clampTo(x, zone.x0 + m, zone.x1 - m), y: clampTo(y, zone.y0 + m, zone.y1 - m) };
}

export const inRect = (r: Rect, x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;

export type StickVector = {
  /** 相对镜头的移动方向，和键盘的 Input.axis() 同一个约定：x 右为正，z 前（屏幕上方）为正；模长 = mag。 */
  x: number;
  z: number;
  /** 0（没推 / 死区内）到 1（推满）。 */
  mag: number;
  /** 拇指的位置（px）：离中心最多 radius。 */
  tx: number;
  ty: number;
};

/** 手指在 (x, y)、摇杆中心在 (cx, cy) 时的输出。 */
export function stickVector(cx: number, cy: number, x: number, y: number, radius: number = TOUCH.stickRadius, dead: number = TOUCH.stickDead): StickVector {
  const dx = x - cx;
  const dy = y - cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return { x: 0, z: 0, mag: 0, tx: cx, ty: cy };
  const reach = Math.min(d, radius);
  const ux = dx / d;
  const uy = dy / d;
  const m = reach / radius;
  const mag = m <= dead ? 0 : (m - dead) / (1 - dead);
  return { x: ux * mag, z: -uy * mag, mag, tx: cx + ux * reach, ty: cy + uy * reach };
}

/** 捏合的缩放系数（镜头距离乘以它）：两指距离从 prev 变成 cur。分开（cur 更大）< 1 = 拉近。 */
export function pinchFactor(prev: number, cur: number): number {
  if (!(prev > 0) || !(cur > 0)) return 1;
  return prev / cur;
}

/** 一根手指从按下到抬起：算不算点按。 */
export function isTap(maxMovePx: number, durationMs: number): boolean {
  return maxMovePx < TOUCH.tapPx && durationMs <= TOUCH.tapMs;
}

export type StickState = { cx: number; cy: number } & StickVector;

export type GestureOut = {
  tap(x: number, y: number): void;
  drag(dx: number, dy: number): void;
  pinch(factor: number): void;
  /** 摇杆的状态（每次移动都给）；null = 松手了 / 被收起了。 */
  stick(s: StickState | null): void;
};

type Finger = { id: number; sx: number; sy: number; x: number; y: number; t0: number; moved: number; drag: boolean; multi: boolean };

export class TouchGestures {
  private readonly looks: Finger[] = [];
  private stickFinger: { id: number; cx: number; cy: number } | null = null;
  private pinchDist = 0;

  /** zone：现在的摇杆区（null = 没有摇杆）。 */
  constructor(
    private readonly out: GestureOut,
    private readonly zone: () => Rect | null = () => null,
    private readonly radius: number = TOUCH.stickRadius,
  ) {}

  /** 画面上（摇杆之外）现在按着几根手指。 */
  get fingers(): number {
    return this.looks.length;
  }
  get stickActive(): boolean {
    return this.stickFinger !== null;
  }

  down(id: number, x: number, y: number, t: number): void {
    if (this.stickFinger?.id === id || this.looks.some((f) => f.id === id)) return;
    const z = this.zone();
    if (z && !this.stickFinger && inRect(z, x, y)) {
      const c = stickCenter(z, x, y, this.radius);
      this.stickFinger = { id, cx: c.x, cy: c.y };
      this.out.stick({ cx: c.x, cy: c.y, ...stickVector(c.x, c.y, x, y, this.radius) });
      return;
    }
    if (this.looks.length >= 2) return; // 第三根手指：不理
    this.looks.push({ id, sx: x, sy: y, x, y, t0: t, moved: 0, drag: false, multi: false });
    if (this.looks.length === 2) {
      for (const f of this.looks) f.multi = true; // 参与过捏合的手指都不再算点按
      this.pinchDist = this.span();
    }
  }

  move(id: number, x: number, y: number, _t: number): void {
    const s = this.stickFinger;
    if (s && s.id === id) {
      this.out.stick({ cx: s.cx, cy: s.cy, ...stickVector(s.cx, s.cy, x, y, this.radius) });
      return;
    }
    const f = this.looks.find((g) => g.id === id);
    if (!f) return;
    if (this.looks.length === 2) {
      f.x = x;
      f.y = y;
      const d = this.span();
      const k = pinchFactor(this.pinchDist, d);
      this.pinchDist = d;
      if (k !== 1) this.out.pinch(k);
      return;
    }
    f.moved = Math.max(f.moved, Math.hypot(x - f.sx, y - f.sy));
    if (!f.drag && f.moved < TOUCH.tapPx) return;
    f.drag = true;
    const dx = x - f.x;
    const dy = y - f.y;
    f.x = x;
    f.y = y;
    if (dx !== 0 || dy !== 0) this.out.drag(dx, dy);
  }

  up(id: number, x: number, y: number, t: number): void {
    this.release(id, x, y, t, true);
  }

  cancel(id: number): void {
    this.release(id, 0, 0, 0, false);
  }

  /** 摇杆被收起（坐下了、面板打开了）：按着的那根手指不再归摇杆（它抬起时什么都不做）。 */
  dropStick(): void {
    if (!this.stickFinger) return;
    this.stickFinger = null;
    this.out.stick(null);
  }

  /** 全部松开（失焦、标签页切走）。 */
  reset(): void {
    this.looks.length = 0;
    this.dropStick();
  }

  private release(id: number, x: number, y: number, t: number, tapAllowed: boolean): void {
    if (this.stickFinger?.id === id) {
      this.dropStick();
      return;
    }
    const i = this.looks.findIndex((g) => g.id === id);
    if (i < 0) return;
    const [f] = this.looks.splice(i, 1);
    if (tapAllowed && !f!.drag && !f!.multi) {
      const moved = Math.max(f!.moved, Math.hypot(x - f!.sx, y - f!.sy));
      if (isTap(moved, t - f!.t0)) this.out.tap(x, y);
    }
    // 捏合松开一根：剩下那根接着当拖动，从它现在的位置算起
    const rest = this.looks[0];
    if (rest && f!.multi) rest.drag = true;
  }

  private span(): number {
    const [a, b] = this.looks;
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}
