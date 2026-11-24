export type Axis = { x: number; z: number };

const DRAG_THRESHOLD = 5; // 像素；小于它算点击
type AnyEvent = Event & Record<string, any>;

function typingInTextField(): boolean {
  const el = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export class Input {
  onClick: ((clientX: number, clientY: number) => void) | null = null;
  onDrag: ((dx: number, dy: number) => void) | null = null;
  onHover: ((clientX: number, clientY: number) => void) | null = null;
  onWheel: ((deltaPixels: number) => void) | null = null;
  onKey: ((code: string) => void) | null = null;

  private readonly keys = new Set<string>();
  private pointer: { x: number; y: number; dragging: boolean } | null = null;
  private readonly cleanup: Array<() => void> = [];

  /** win 收键盘和指针移动 / 抬起；el（画布）收按下和滚轮。 */
  constructor(win: EventTarget, el: EventTarget, isTyping: () => boolean = typingInTextField) {
    const on = (target: EventTarget, type: string, fn: (e: AnyEvent) => void, opts?: AddEventListenerOptions) => {
      const handler = fn as EventListener;
      target.addEventListener(type, handler, opts);
      this.cleanup.push(() => target.removeEventListener(type, handler, opts));
    };

    on(win, "keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
      this.keys.add(e.code);
      this.onKey?.(e.code);
    });
    on(win, "keyup", (e) => this.keys.delete(e.code));
    on(win, "blur", () => {
      this.keys.clear();
      this.pointer = null;
    });

    on(el, "pointerdown", (e) => {
      if (e.button !== 0) return;
      this.pointer = { x: e.clientX, y: e.clientY, dragging: false };
    });
    on(win, "pointermove", (e) => {
      const p = this.pointer;
      if (!p) {
        this.onHover?.(e.clientX, e.clientY);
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
    on(win, "pointerup", (e) => {
      const p = this.pointer;
      this.pointer = null;
      if (p && !p.dragging && e.button === 0) this.onClick?.(e.clientX, e.clientY);
    });
    on(win, "pointercancel", () => {
      this.pointer = null;
    });
    on(
      el,
      "wheel",
      (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        this.onWheel?.(e.deltaY * unit);
      },
      { passive: false },
    );
  }

  /** x：右为正；z：前为正。 */
  axis(): Axis {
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
