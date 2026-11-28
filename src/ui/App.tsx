import { useEffect, useState } from "preact/hooks";
import { type Store, type UiState } from "../app/store";
import { type StringKey } from "../i18n/strings";
import { DoneAsk } from "./DoneAsk";
import { EntryScreen } from "./EntryScreen";
import { FocusCard } from "./FocusCard";
import { FocusHud } from "./FocusHud";
import { AvatarButton, Dock, Hint, StandButton, ViewButton } from "./Hud";
import { Profile, type PreviewFactory, type ProfileActions } from "./Profile";
import { ReturnSeat } from "./ReturnSeat";
import { Stamp } from "./Stamp";
import { StillThere } from "./StillThere";
import { StorageNotice } from "./StorageNotice";
import { Toast } from "./Toast";
import { WallPanel, type WallActions } from "./WallPanel";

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
  /** M4 批次 D：左上角的头像 → 我的主页。 */
  onOpenProfile(): void;
} & Omit<ProfileActions, "onClose"> &
  Omit<WallActions, "onClose"> & {
    /** 关掉主页 / 便利贴面板（焦点回到画布）。 */
    onCloseOverlay(): void;
  };

/** 界面里要用、但不是状态的东西（M4 批次 D：主页的 3D 预览由应用层建，它手里有角色的 GLB）。 */
export type UiServices = { preview: PreviewFactory | null };

/** 界面只做组合：每块是 src/ui/ 下自己的组件；显示什么全部由 store 决定（状态机在 app/focus.ts）。 */
export function App({ store, actions: a, services }: { store: Store<UiState>; actions: UiActions; services: UiServices }) {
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
  const calm = !s.focusing && s.panel === null && s.overlay === null;
  const seatedRest = s.phase === "seated" && calm;
  const showReturn = calm && s.reservedSeat !== null && s.reservedUntilMs !== null && (s.phase === "free" || s.phase === "path" || s.phase === "seated");
  const showHint = calm && (s.phase === "free" || s.phase === "seated");
  // 头像：专注时收起（规格 3.1 第 4 条"其余界面全部收起"）；坐下 / 起身的那一下也不显示（那时打开主页会和专注卡片叠在一起）
  const showAvatar = calm && (s.phase === "free" || s.phase === "path" || s.phase === "seated");
  // 触屏（2026-11-28）：没有悬停，提示只有两种——走动时和坐着时，各用触屏版的说法
  const hint: StringKey = s.touch
    ? s.phase === "seated"
      ? "hintSeatedTouch"
      : "hintMoveTouch"
    : s.phase === "seated"
      ? "hintSeated"
      : s.hover
        ? "hintSit"
        : s.hoverSpot === "tea"
          ? "hintTea"
          : s.hoverSpot === "wall"
            ? "hintWall"
            : s.hoverTaken
              ? "seatTaken"
              : "hintMove";
  const close = { onClose: a.onCloseOverlay };
  // 触屏、摇杆在画面上（站着或在走、没有面板）：style.css 让底部的提示条让开左下角的摇杆
  const stick = s.touch && calm && (s.phase === "free" || s.phase === "path");
  return (
    <div class={stick ? `${root} stick` : root}>
      {calm && <ViewButton lang={lang} mode={s.mode} onToggle={a.onToggleView} touch={s.touch} />}
      <div class="corner-tl">
        {showAvatar && <AvatarButton lang={lang} name={s.playerName} onOpen={a.onOpenProfile} />}
        {s.focusing && s.focusStartMs !== null && <FocusHud lang={lang} text={s.focusText} startMs={s.focusStartMs} nowMs={s.nowMs} onRest={a.onRest} />}
        {s.volatile && <StorageNotice lang={lang} />}
        {s.otherTab && !s.volatile && <StorageNotice lang={lang} kind="otherTab" />}
      </div>
      <Dock>
        {showReturn && <ReturnSeat lang={lang} untilMs={s.reservedUntilMs!} nowMs={s.nowMs} onReturn={a.onReturn} />}
        {seatedRest && <StandButton lang={lang} onStand={a.onStand} />}
        {showHint && <Hint lang={lang} hint={hint} />}
      </Dock>
      <Toast lang={lang} seq={s.toastSeq} toastKey={s.toastKey} />
      <Stamp lang={lang} seq={s.stampSeq} nowMs={s.nowMs} />
      {s.panel === "card" && <FocusCard key={s.cardSeq} lang={lang} prefill={s.cardPrefill} onStart={a.onStart} onSkip={a.onSkip} touch={s.touch} />}
      {s.panel === "doneAsk" && <DoneAsk lang={lang} text={s.doneText ?? ""} seconds={s.doneSeconds} onAnswer={a.onDone} />}
      {s.panel === "stillThere" && s.askExpireMs !== null && <StillThere lang={lang} expireMs={s.askExpireMs} nowMs={s.nowMs} onHere={a.onStillHere} />}
      {s.overlay === "profile" && (
        <Profile key={s.overlaySeq} lang={lang} save={s.save} nowMs={s.nowMs} tab={s.profileTab} preview={services.preview} quality={{ tier: s.qualityTier, scale: s.renderScale }} touch={s.touch} actions={{ ...a, ...close }} />
      )}
      {s.overlay === "wall" && <WallPanel key={s.overlaySeq} lang={lang} save={s.save} actions={{ ...a, ...close }} touch={s.touch} />}
    </div>
  );
}
