import { useEffect, useState } from "preact/hooks";
import { type Store, type UiState } from "../app/store";
import { type StringKey } from "../i18n/strings";
import { DoneAsk } from "./DoneAsk";
import { EntryScreen } from "./EntryScreen";
import { FocusCard } from "./FocusCard";
import { FocusHud } from "./FocusHud";
import { Dock, Hint, StandButton, ViewButton } from "./Hud";
import { ReturnSeat } from "./ReturnSeat";
import { Stamp } from "./Stamp";
import { StillThere } from "./StillThere";
import { StorageNotice } from "./StorageNotice";
import { Toast } from "./Toast";

export type UiActions = {
  onStand(): void;
  onToggleView(): void;
  onEnter(): void;
  onStart(text: string): void;
  onSkip(): void;
  onRest(): void;
  onDone(done: boolean): void;
  onStillHere(): void;
  onReturn(): void;
};

/** 界面只做组合：每块是 src/ui/ 下自己的组件；显示什么全部由 store 决定（状态机在 app/focus.ts）。 */
export function App({ store, actions: a }: { store: Store<UiState>; actions: UiActions }) {
  const [s, setS] = useState(store.get());
  useEffect(() => {
    setS(store.get()); // 渲染到订阅之间 store 可能已经变过
    return store.subscribe(setS);
  }, [store]);
  const { lang } = s;
  const root = `hud${s.still ? " still" : ""}`;
  if (!s.entered) {
    return (
      <div class={root}>
        <EntryScreen lang={lang} ready={s.ready} progress={s.progress} onEnter={a.onEnter} />
      </div>
    );
  }
  const calm = !s.focusing && s.panel === null;
  const seatedRest = s.phase === "seated" && calm;
  const showReturn = calm && s.reservedSeat !== null && s.reservedUntilMs !== null && (s.phase === "free" || s.phase === "path" || s.phase === "seated");
  const showHint = calm && (s.phase === "free" || s.phase === "seated");
  const hint: StringKey = s.phase === "seated" ? "hintSeated" : s.hover ? "hintSit" : s.hoverTaken ? "seatTaken" : "hintMove";
  return (
    <div class={root}>
      {calm && <ViewButton lang={lang} mode={s.mode} onToggle={a.onToggleView} />}
      <div class="corner-tl">
        {s.focusing && s.focusStartMs !== null && <FocusHud lang={lang} text={s.focusText} startMs={s.focusStartMs} nowMs={s.nowMs} onRest={a.onRest} />}
        {s.volatile && <StorageNotice lang={lang} />}
      </div>
      <Dock>
        {showReturn && <ReturnSeat lang={lang} untilMs={s.reservedUntilMs!} nowMs={s.nowMs} onReturn={a.onReturn} />}
        {seatedRest && <StandButton lang={lang} onStand={a.onStand} />}
        {showHint && <Hint lang={lang} hint={hint} />}
      </Dock>
      <Toast lang={lang} seq={s.toastSeq} toastKey={s.toastKey} />
      <Stamp lang={lang} seq={s.stampSeq} nowMs={s.nowMs} />
      {s.panel === "card" && <FocusCard key={s.cardSeq} lang={lang} prefill={s.cardPrefill} onStart={a.onStart} onSkip={a.onSkip} />}
      {s.panel === "doneAsk" && <DoneAsk lang={lang} text={s.doneText ?? ""} seconds={s.doneSeconds} onAnswer={a.onDone} />}
      {s.panel === "stillThere" && s.askExpireMs !== null && <StillThere lang={lang} expireMs={s.askExpireMs} nowMs={s.nowMs} onHere={a.onStillHere} />}
    </div>
  );
}
