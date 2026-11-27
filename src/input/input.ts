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

  private readonly keys = new Set<string>();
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
    };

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
      if (!this.pointer) this.onHover?.(e.clientX, e.clientY);
    });
    on(el, "pointerleave", () => this.onHoverEnd?.());
    on<PointerEvent>(win, "pointermove", (e) => {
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
      if (e.button !== 0) return;
      const p = this.pointer;
      this.pointer = null;
      if (p && !p.dragging) this.onClick?.(e.clientX, e.clientY);
    });
    on(win, "pointercancel", () => {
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

  /** x：右为正；z：前为正。 */
  axis(): Axis {
    if (this.blocked()) return { x: 0, z: 0 };
    const has = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    return {
      x: (has("KeyD", "ArrowRight") ? 1 : 0) - (has("KeyA", "ArrowLeft") ? 1 : 0),
      z: (has("KeyW", "ArrowUp") ? 1 : 0) - (has("KeyS", "ArrowDown") ? 1 : 0),
    };
  }

  dispose(): void {
    for (const off of this.cleanup) off();
    this.cleanup.length = 0;
    this.keys.clear();
    this.pointer = null;
  }
}
