import { expect, test, vi } from "vitest";
import { createStore } from "./store";

test("set notifies subscribers with a new state object", () => {
  const store = createStore({ a: 1, b: "x" });
  const fn = vi.fn();
  store.subscribe(fn);
  const before = store.get();
  store.set({ a: 2 });
  expect(fn).toHaveBeenCalledTimes(1);
  expect(store.get()).toEqual({ a: 2, b: "x" });
  expect(store.get()).not.toBe(before);
});

test("a set that changes nothing does not notify", () => {
  const store = createStore({ a: 1, b: "x" });
  const fn = vi.fn();
  store.subscribe(fn);
  store.set({ a: 1 });
  expect(fn).not.toHaveBeenCalled();
});

test("unsubscribe stops notifications", () => {
  const store = createStore({ a: 1 });
  const fn = vi.fn();
  const off = store.subscribe(fn);
  off();
  store.set({ a: 2 });
  expect(fn).not.toHaveBeenCalled();
});
