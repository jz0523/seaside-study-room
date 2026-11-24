import { type CamMode } from "../camera/rig";
import { type Lang } from "../i18n/strings";
import { type Phase } from "../player/controller";

export type Store<T> = {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(fn: (state: T) => void): () => void;
};

/** 极简可订阅 store。set 的值与现有值全等时不通知，所以可以放心每帧调用。 */
export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<(state: T) => void>();
  return {
    get: () => state,
    set(patch) {
      let changed = false;
      for (const k of Object.keys(patch) as Array<keyof T>) if (state[k] !== patch[k]) changed = true;
      if (!changed) return;
      state = { ...state, ...patch };
      for (const fn of [...subs]) fn(state);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

export type UiState = { lang: Lang; mode: CamMode; phase: Phase; hover: boolean };
