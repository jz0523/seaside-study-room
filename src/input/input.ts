import { TouchGestures, type Rect, type StickState } from "./touch";

export type Axis = { x: number; z: number };

const DRAG_THRESHOLD = 5; // 像素；小于它算点击
const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "number", "password", "url", "tel"]);

type Target = { tagName?: string; type?: string; isContentEditable?: boolean } | null;

/** 事件本身的目标是否是文本输入（看事件，不看 document.activeElement）。 */
export function isTextEntryTarget(e: Event): boolean {
  const t = (e.composedPath?.()[0] ?? e.target) as Target;
  if (!t) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  if (t.tagName === "INPUT") return TEXT_INPUT_TYPES.has((t.type ?? "").toLowerCase());
  return false;
}

export class Input {
  onClick: ((clientX: number, clientY: number) => void) | null = null;
  onDrag: ((dx: number, dy: number) => void) | null = null;
  onHover: ((clientX: number, clientY: number) => void) | null = null;
  onHoverEnd: (() => void) | null = null;
  onWheel: ((deltaPixels: number) => void) | null = null;
  onKey: ((code: string) => void) | null = null;
  /**
   * 现在是否不接收键盘（M4：进入画面、专注卡片等面板盖在 3D 画面上时为 true）：按键不记、不触发 onKey，axis() 恒为 0。
   * 点击和拖拽不用它挡——面板的遮罩盖住了画布，指针事件本来就落不到画布上。
   */
  blocked: () => boolean = () => false;
  /**
   * 触屏（2026-11-28）：pointerType 为 "touch" 的指针不走下面鼠标的那一套，交给 TouchGestures（touch.ts）：点按 = onClick（同一套拾取），
   * 拖动 = onDrag，捏合 = onPinch（镜头距离乘以 factor），摇杆 = onStick（画摇杆用）+ axis()。鼠标和笔的行为完全不变。
   * stickZone：现在的摇杆区（null = 没有摇杆：坐着、专注、面板打开、不是触屏设备）。
   */
  onPinch: ((factor: number) => void) | null = null;
  onStick: ((s: StickState | null) => void) | null = null;
  stickZone: () => Rect | null = () => null;

  private readonly keys = new Set<string>();
  private stick: StickState | null = null;
  private readonly touch = new TouchGestures(
    {
      tap: (x, y) => this.onClick?.(x, y),
      drag: (dx, dy) => this.onDrag?.(dx, dy),
      pinch: (k) => this.onPinch?.(k),
      stick: (s) => {
        this.stick = s;
        this.onStick?.(s);
      },
    },
    () => this.stickZone(),
  );
  private pointer: { x: number; y: number; dragging: boolean } | null = null;
  private readonly cleanup: Array<() => void> = [];

  /** win 收键盘、拖拽和抬起；el（画布）收按下、悬停和滚轮。 */
  constructor(win: EventTarget, el: EventTarget, isTyping: (e: Event) => boolean = isTextEntryTarget) {
    const on = <E extends Event>(
      target: EventTarget,
      type: string,
      fn: (e: E) => void,
      opts?: AddEventListenerOptions,
    ) => {
      const handler = fn as unknown as EventListener;
      target.addEventListener(type, handler, opts);
      this.cleanup.push(() => target.removeEventListener(type, handler, opts));
    };
    const releaseAll = () => {
      this.keys.clear();
      this.pointer = null;
      this.touch.reset();
    };
    const isTouch = (e: PointerEvent) => e.pointerType === "touch";

    on<KeyboardEvent>(win, "keydown", (e) => {
      if (!e.code) return;
      if (e.code === "MetaLeft" || e.code === "MetaRight") {
        this.keys.clear(); // macOS 按住 Cmd 时会丢其他键的 keyup
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e) || this.blocked()) return;
      this.keys.add(e.code);
      if (!e.repeat) this.onKey?.(e.code);
    });
    on<KeyboardEvent>(win, "keyup", (e) => this.keys.delete(e.code));
    on(win, "blur", releaseAll);
    on(win, "visibilitychange", releaseAll);

    on<PointerEvent>(el, "pointerdown", (e) => {
      if (isTouch(e)) {
        this.touch.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
        return;
      }
      if (e.button !== 0) return;
      this.pointer = { x: e.clientX, y: e.clientY, dragging: false };
      this.onHoverEnd?.();
      try {
        if (typeof (el as any).setPointerCapture === "function") (el as any).setPointerCapture(e.pointerId);
      } catch {
        // 捕获失败不影响点击 / 拖拽
      }
    });
    on<PointerEvent>(el, "pointermove", (e) => {
      if (!this.pointer && !isTouch(e)) this.onHover?.(e.clientX, e.clientY);
    });
    on(el, "pointerleave", () => this.onHoverEnd?.());
    on<PointerEvent>(win, "pointermove", (e) => {
      if (isTouch(e)) {
        this.touch.move(e.pointerId, e.clientX, e.clientY, e.timeStamp);
        return;
      }
      const p = this.pointer;
      if (!p) return;
      if (typeof e.buttons === "number" && (e.buttons & 1) === 0) {
        this.pointer = null; // pointerup 丢了：别让相机一直跟着鼠标转
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (!p.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      p.dragging = true;
      p.x = e.clientX;
      p.y = e.clientY;
      this.onDrag?.(dx, dy);
    });
    on<PointerEvent>(win, "pointerup", (e) => {
      if (isTouch(e)) {
        this.touch.up(e.pointerId, e.clientX, e.clientY, e.timeStamp);
        return;
      }
      if (e.button !== 0) return;
      const p = this.pointer;
      this.pointer = null;
      if (p && !p.dragging) this.onClick?.(e.clientX, e.clientY);
    });
    on<PointerEvent>(win, "pointercancel", (e) => {
      if (isTouch(e)) {
        this.touch.cancel(e.pointerId);
        return;
      }
      this.pointer = null;
    });
    on<WheelEvent>(
      el,
      "wheel",
      (e) => {
        e.preventDefault();
        if (e.deltaY === 0) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        this.onWheel?.(e.deltaY * unit);
      },
      { passive: false },
    );
  }

  /** x：右为正；z：前为正。键盘优先；没按方向键时是摇杆（模长 0–1：小幅度慢走）。 */
  axis(): Axis {
    if (this.blocked()) return { x: 0, z: 0 };
    const has = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    const x = (has("KeyD", "ArrowRight") ? 1 : 0) - (has("KeyA", "ArrowLeft") ? 1 : 0);
    const z = (has("KeyW", "ArrowUp") ? 1 : 0) - (has("KeyS", "ArrowDown") ? 1 : 0);
    if (x === 0 && z === 0 && this.stick) return { x: this.stick.x, z: this.stick.z };
    return { x, z };
  }

  /** 摇杆被收起（坐下、专注、面板打开）：按着摇杆的手指松开它（axis 立刻回 0）。 */
  dropStick(): void {
    this.touch.dropStick();
  }

  dispose(): void {
    for (const off of this.cleanup) off();
    this.cleanup.length = 0;
    this.keys.clear();
    this.pointer = null;
    this.touch.reset();
  }
}
