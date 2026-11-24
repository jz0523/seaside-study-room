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

test("a multi-key patch notifies once", () => {
  const store = createStore({ a: 1, b: 1, c: 1 });
  const fn = vi.fn();
  store.subscribe(fn);
  store.set({ a: 2, b: 2 });
  expect(fn).toHaveBeenCalledTimes(1);
  expect(store.get()).toEqual({ a: 2, b: 2, c: 1 });
});

test("an unchanged key next to a changed key still notifies once", () => {
  const store = createStore({ a: 1, b: 1 });
  const fn = vi.fn();
  store.subscribe(fn);
  store.set({ a: 1, b: 2 });
  expect(fn).toHaveBeenCalledTimes(1);
  expect(store.get()).toEqual({ a: 1, b: 2 });
});

test("set from inside a subscriber is not lost and does not loop", () => {
  const store = createStore({ a: 0, b: 0 });
  const seen: Array<{ a: number; b: number }> = [];
  store.subscribe((s) => {
    seen.push(s);
    if (s.a === 1) store.set({ b: 5 });
  });
  store.set({ a: 1 });
  expect(store.get()).toEqual({ a: 1, b: 5 });
  expect(seen.length).toBe(2);
  expect(seen[seen.length - 1]).toEqual({ a: 1, b: 5 });
});
