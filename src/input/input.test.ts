import { describe, expect, test, vi } from "vitest";
import { Input, isTextEntryTarget } from "./input";

const fire = (target: EventTarget, type: string, props: Record<string, unknown> = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(e);
  return e;
};

function setup(typing = false) {
  const win = new EventTarget();
  const el = new EventTarget();
  const input = new Input(win, el, () => typing);
  return { win, el, input };
}

describe("keyboard", () => {
  test("WASD and arrow keys form an axis; opposite keys cancel", () => {
    const { win, input } = setup();
    fire(win, "keydown", { code: "KeyW" });
    fire(win, "keydown", { code: "ArrowRight" });
    expect(input.axis()).toEqual({ x: 1, z: 1 });
    fire(win, "keydown", { code: "KeyA" });
    expect(input.axis()).toEqual({ x: 0, z: 1 });
    fire(win, "keyup", { code: "KeyW" });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("losing focus releases every key", () => {
    const { win, input } = setup();
    fire(win, "keydown", { code: "KeyS" });
    fire(win, "blur");
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("onKey fires once per press and ignores repeats and modifier chords", () => {
    const { win, input } = setup();
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: "KeyV" });
    fire(win, "keydown", { code: "KeyV", repeat: true });
    fire(win, "keydown", { code: "KeyR", ctrlKey: true });
    expect(onKey.mock.calls).toEqual([["KeyV"]]);
  });

  test("keys are ignored while typing in a text field", () => {
    const { win, input } = setup(true);
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: "KeyW" });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
    expect(onKey).not.toHaveBeenCalled();
  });
});

describe("pointer", () => {
  test("a press and release without moving is a click", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    input.onClick = onClick;
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 100, clientY: 100 });
    fire(win, "pointermove", { clientX: 102, clientY: 101 });
    fire(win, "pointerup", { button: 0, clientX: 102, clientY: 101 });
    expect(onClick.mock.calls).toEqual([[102, 101]]);
    expect(onDrag).not.toHaveBeenCalled();
  });

  test("moving past the threshold is a drag and suppresses the click", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    input.onClick = onClick;
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 100, clientY: 100 });
    fire(win, "pointermove", { clientX: 120, clientY: 100 });
    fire(win, "pointermove", { clientX: 125, clientY: 103 });
    fire(win, "pointerup", { button: 0, clientX: 125, clientY: 103 });
    expect(onDrag.mock.calls).toEqual([[20, 0], [5, 3]]);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("other mouse buttons do nothing", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 2, clientX: 1, clientY: 1 });
    fire(win, "pointerup", { button: 2, clientX: 1, clientY: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  test("moving with no button down reports hover", () => {
    const { el, input } = setup();
    const onHover = vi.fn();
    input.onHover = onHover;
    fire(el, "pointermove", { clientX: 7, clientY: 9 });
    expect(onHover.mock.calls).toEqual([[7, 9]]);
  });

  test("wheel is normalised to pixels and the page does not scroll", () => {
    const { el, input } = setup();
    const onWheel = vi.fn();
    input.onWheel = onWheel;
    const e = fire(el, "wheel", { deltaY: 3, deltaMode: 1 });
    fire(el, "wheel", { deltaY: 120, deltaMode: 0 });
    expect(onWheel.mock.calls).toEqual([[48], [120]]);
    expect(e.defaultPrevented).toBe(true);
  });
});

const fake = (path?: unknown[], target: unknown = null) => {
  const e = new Event("keydown");
  if (path) Object.defineProperty(e, "composedPath", { value: () => path });
  else Object.defineProperty(e, "target", { value: target });
  return e;
};

describe("isTextEntryTarget", () => {
  test("detects text-entry targets from the event itself", () => {
    expect(isTextEntryTarget(fake([{ tagName: "INPUT", type: "text" }]))).toBe(true);
    expect(isTextEntryTarget(fake([{ tagName: "INPUT", type: "range" }]))).toBe(false);
    expect(isTextEntryTarget(fake([{ tagName: "INPUT", type: "checkbox" }]))).toBe(false);
    expect(isTextEntryTarget(fake([{ tagName: "TEXTAREA" }]))).toBe(true);
    expect(isTextEntryTarget(fake([{ tagName: "SELECT" }]))).toBe(true);
    expect(isTextEntryTarget(fake([{ tagName: "DIV", isContentEditable: true }]))).toBe(true);
    expect(isTextEntryTarget(fake([{ tagName: "CANVAS" }]))).toBe(false);
    expect(isTextEntryTarget(fake(undefined, null))).toBe(false);
  });
});

describe("robustness", () => {
  test("a move reporting the primary button up clears a stuck press", () => {
    const { win, el, input } = setup();
    const onDrag = vi.fn();
    const onClick = vi.fn();
    input.onDrag = onDrag;
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(win, "pointermove", { clientX: 1, clientY: 1, buttons: 0 });
    fire(win, "pointermove", { clientX: 200, clientY: 1, buttons: 0 });
    fire(win, "pointerup", { button: 0, clientX: 200, clientY: 1 });
    expect(onDrag).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  test("a move with the primary button down still drags", () => {
    const { win, el, input } = setup();
    const onDrag = vi.fn();
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(win, "pointermove", { clientX: 10, clientY: 0, buttons: 1 });
    expect(onDrag.mock.calls).toEqual([[10, 0]]);
  });

  test("pointer capture is requested on press when available", () => {
    const { el } = setup();
    const cap = vi.fn();
    (el as any).setPointerCapture = cap;
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0, pointerId: 7 });
    expect(cap).toHaveBeenCalledWith(7);
  });

  test("a throwing setPointerCapture does not break the press", () => {
    const { win, el, input } = setup();
    (el as any).setPointerCapture = () => {
      throw new Error("nope");
    };
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 0, clientX: 1, clientY: 1, pointerId: 1 });
    fire(win, "pointerup", { button: 0, clientX: 1, clientY: 1 });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("releasing another button does not end a left drag", () => {
    const { win, el, input } = setup();
    const onDrag = vi.fn();
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(win, "pointermove", { clientX: 10, clientY: 0 });
    fire(win, "pointerup", { button: 2, clientX: 10, clientY: 0 });
    fire(win, "pointermove", { clientX: 15, clientY: 0 });
    expect(onDrag.mock.calls).toEqual([[10, 0], [5, 0]]);
  });

  test("releasing another button does not cancel a left click", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 0, clientX: 3, clientY: 3 });
    fire(win, "pointerup", { button: 2, clientX: 3, clientY: 3 });
    fire(win, "pointerup", { button: 0, clientX: 3, clientY: 3 });
    expect(onClick.mock.calls).toEqual([[3, 3]]);
  });

  test("hover comes from the canvas only and only without a press", () => {
    const { win, el, input } = setup();
    const onHover = vi.fn();
    input.onHover = onHover;
    fire(win, "pointermove", { clientX: 1, clientY: 1 });
    expect(onHover).not.toHaveBeenCalled();
    fire(el, "pointerdown", { button: 0, clientX: 1, clientY: 1 });
    fire(el, "pointermove", { clientX: 2, clientY: 2 });
    expect(onHover).not.toHaveBeenCalled();
  });

  test("onHoverEnd fires on pointerleave and on press", () => {
    const { el, input } = setup();
    const end = vi.fn();
    input.onHoverEnd = end;
    fire(el, "pointerleave");
    expect(end).toHaveBeenCalledTimes(1);
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    expect(end).toHaveBeenCalledTimes(2);
  });

  test("a key blocked by a modifier registers once the auto-repeat arrives unblocked", () => {
    const { win, input } = setup();
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: "KeyW", ctrlKey: true });
    expect(input.axis().z).toBe(0);
    fire(win, "keydown", { code: "KeyW", repeat: true });
    expect(input.axis().z).toBe(1);
    expect(onKey).not.toHaveBeenCalled();
  });

  test("keydown without a code is ignored", () => {
    const { win, input } = setup();
    const onKey = vi.fn();
    input.onKey = onKey;
    fire(win, "keydown", { code: undefined });
    expect(onKey).not.toHaveBeenCalled();
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("hiding the page releases keys and the press", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(win, "keydown", { code: "KeyW" });
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(win, "visibilitychange");
    expect(input.axis()).toEqual({ x: 0, z: 0 });
    fire(win, "pointerup", { button: 0, clientX: 0, clientY: 0 });
    expect(onClick).not.toHaveBeenCalled();
  });

  test("pressing Meta releases all keys", () => {
    const { win, input } = setup();
    fire(win, "keydown", { code: "KeyW" });
    fire(win, "keydown", { code: "MetaLeft", metaKey: true });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("horizontal-only wheel is swallowed without a callback", () => {
    const { el, input } = setup();
    const onWheel = vi.fn();
    input.onWheel = onWheel;
    const e = fire(el, "wheel", { deltaY: 0, deltaX: 30, deltaMode: 0 });
    expect(onWheel).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);
  });

  test("page-mode wheel is scaled by 400", () => {
    const { el, input } = setup();
    const onWheel = vi.fn();
    input.onWheel = onWheel;
    fire(el, "wheel", { deltaY: 1, deltaMode: 2 });
    expect(onWheel.mock.calls).toEqual([[400]]);
  });

  test("the drag threshold is measured from the press point", () => {
    const { win, el, input } = setup();
    const onDrag = vi.fn();
    input.onDrag = onDrag;
    fire(el, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(win, "pointermove", { clientX: 3, clientY: 0 });
    fire(win, "pointermove", { clientX: 6, clientY: 0 });
    expect(onDrag.mock.calls).toEqual([[6, 0]]);
  });

  test("a press that did not start on the canvas does not click", () => {
    const { win, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(win, "pointerdown", { button: 0, clientX: 1, clientY: 1 });
    fire(win, "pointerup", { button: 0, clientX: 1, clientY: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  test.each(["pointercancel", "blur"])("%s clears a press", (type) => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    input.onClick = onClick;
    fire(el, "pointerdown", { button: 0, clientX: 1, clientY: 1 });
    fire(win, type);
    fire(win, "pointerup", { button: 0, clientX: 1, clientY: 1 });
    expect(onClick).not.toHaveBeenCalled();
  });

  test("keyup releases a key even while typing or with a modifier held", () => {
    let typing = false;
    const win = new EventTarget();
    const input = new Input(win, new EventTarget(), () => typing);
    fire(win, "keydown", { code: "KeyW" });
    typing = true;
    fire(win, "keyup", { code: "KeyW", ctrlKey: true });
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });

  test("dispose removes exactly what was added and is idempotent", () => {
    const track = (t: EventTarget) => {
      const added: unknown[][] = [];
      const removed: unknown[][] = [];
      const add = t.addEventListener.bind(t);
      const rem = t.removeEventListener.bind(t);
      t.addEventListener = ((a: string, b: EventListener, c?: unknown) => {
        added.push([a, b, c]);
        add(a, b, c as AddEventListenerOptions);
      }) as typeof t.addEventListener;
      t.removeEventListener = ((a: string, b: EventListener, c?: unknown) => {
        removed.push([a, b, c]);
        rem(a, b, c as AddEventListenerOptions);
      }) as typeof t.removeEventListener;
      return { added, removed };
    };
    const win = new EventTarget();
    const el = new EventTarget();
    const w = track(win);
    const c = track(el);
    const input = new Input(win, el);
    input.dispose();
    input.dispose();
    for (const { added, removed } of [w, c]) {
      expect(added.length).toBeGreaterThan(0);
      expect(removed).toHaveLength(added.length);
      for (const a of added) expect(removed).toContainEqual(a);
    }
  });
});

test("dispose removes every listener", () => {
  const { win, el, input } = setup();
  const onClick = vi.fn();
  input.onClick = onClick;
  input.dispose();
  fire(win, "keydown", { code: "KeyW" });
  fire(el, "pointerdown", { button: 0, clientX: 1, clientY: 1 });
  fire(win, "pointerup", { button: 0, clientX: 1, clientY: 1 });
  expect(input.axis()).toEqual({ x: 0, z: 0 });
  expect(onClick).not.toHaveBeenCalled();
});

describe("touch (2026-11-28)", () => {
  const t = (props: Record<string, unknown>) => ({ pointerType: "touch", button: 0, buttons: 1, ...props });
  test("touch pointers go to the gesture machine: a quick tap is a click, a drag turns the view, the mouse path is untouched", () => {
    const { win, el, input } = setup();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    const onHover = vi.fn();
    input.onClick = onClick;
    input.onDrag = onDrag;
    input.onHover = onHover;
    fire(el, "pointerdown", t({ pointerId: 7, clientX: 100, clientY: 100 }));
    fire(el, "pointermove", t({ pointerId: 7, clientX: 101, clientY: 100 }));
    fire(win, "pointerup", t({ pointerId: 7, clientX: 101, clientY: 100 }));
    expect(onClick.mock.calls).toEqual([[101, 100]]);
    expect(onHover).not.toHaveBeenCalled(); // no hover from fingers
    fire(el, "pointerdown", t({ pointerId: 8, clientX: 100, clientY: 100 }));
    fire(win, "pointermove", t({ pointerId: 8, clientX: 140, clientY: 90 }));
    fire(win, "pointerup", t({ pointerId: 8, clientX: 140, clientY: 90 }));
    expect(onDrag.mock.calls).toEqual([[40, -10]]);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("two fingers pinch; a finger in the stick zone drives axis() until it lifts or the stick is dropped", () => {
    const { win, el, input } = setup();
    const onPinch = vi.fn();
    input.onPinch = onPinch;
    input.stickZone = () => ({ x0: 0, y0: 500, x1: 160, y1: 800 });
    fire(el, "pointerdown", t({ pointerId: 1, clientX: 200, clientY: 300 }));
    fire(el, "pointerdown", t({ pointerId: 2, clientX: 300, clientY: 300 }));
    fire(win, "pointermove", t({ pointerId: 2, clientX: 400, clientY: 300 }));
    expect(onPinch.mock.calls[0]![0]).toBeCloseTo(0.5);
    fire(win, "pointerup", t({ pointerId: 1, clientX: 200, clientY: 300 }));
    fire(win, "pointerup", t({ pointerId: 2, clientX: 400, clientY: 300 }));
    fire(el, "pointerdown", t({ pointerId: 3, clientX: 80, clientY: 700 }));
    fire(win, "pointermove", t({ pointerId: 3, clientX: 80, clientY: 600 }));
    expect(input.axis().z).toBeCloseTo(1);
    // the keyboard still wins while a key is held
    fire(win, "keydown", { code: "KeyD" });
    expect(input.axis()).toEqual({ x: 1, z: 0 });
    fire(win, "keyup", { code: "KeyD" });
    input.dropStick();
    expect(input.axis()).toEqual({ x: 0, z: 0 });
    fire(el, "pointerdown", t({ pointerId: 4, clientX: 80, clientY: 700 }));
    fire(win, "pointermove", t({ pointerId: 4, clientX: 130, clientY: 700 }));
    expect(input.axis().x).toBeCloseTo(1);
    fire(win, "pointerup", t({ pointerId: 4, clientX: 130, clientY: 700 }));
    expect(input.axis()).toEqual({ x: 0, z: 0 });
    input.blocked = () => true;
    expect(input.axis()).toEqual({ x: 0, z: 0 });
  });
});
