import { describe, expect, test, vi } from "vitest";
import { Input } from "./input";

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
    const { win, input } = setup();
    const onHover = vi.fn();
    input.onHover = onHover;
    fire(win, "pointermove", { clientX: 7, clientY: 9 });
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
