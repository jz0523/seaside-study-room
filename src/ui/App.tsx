import { useEffect, useState } from "preact/hooks";
import { type Store, type UiState } from "../app/store";
import { t, type StringKey } from "../i18n/strings";

export type UiActions = { onStand(): void; onToggleView(): void };

export function App({ store, actions }: { store: Store<UiState>; actions: UiActions }) {
  const [s, setS] = useState(store.get());
  useEffect(() => {
    setS(store.get()); // 渲染到订阅之间 store 可能已经变过
    return store.subscribe(setS);
  }, [store]);
  const tr = (key: StringKey) => t(s.lang, key);
  // 点完按钮立刻失焦，否则之后按空格 / 回车会再次触发这个按钮。
  const press = (fn: () => void) => (e: MouseEvent) => {
    (e.currentTarget as HTMLElement).blur();
    fn();
  };
  const hint: StringKey = s.phase === "seated" ? "hintSeated" : s.hover ? "hintSit" : "hintMove";
  return (
    <div class="hud">
      <button class="btn view" data-testid="view" onClick={press(actions.onToggleView)}>
        {tr(s.mode === "third" ? "viewFirst" : "viewThird")} (V)
      </button>
      {s.phase === "seated" && (
        <button class="btn stand" data-testid="stand" onClick={press(actions.onStand)}>
          {tr("stand")}
        </button>
      )}
      {(s.phase === "free" || s.phase === "seated") && (
        <div class="hint" data-testid="hint">
          {tr(hint)}
        </div>
      )}
    </div>
  );
}
