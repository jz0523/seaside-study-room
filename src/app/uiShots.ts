/**
 * 界面截图机位（计划批次 E2 要的 ui-focus-card、ui-focus-hud、ui-done-ask，外加这批自查用的几张）：
 * 3D 画面冻在一个固定机位（__shot），界面用固定的假数据显示（固定的名字、事项、时钟），所以截图是确定的。
 * 不走真实的专注流程、不写存档：只往 store 里放这一张图要的状态。tools/capture.mjs 按 UI_SHOT_NAMES 逐个截（中英各一张）。
 */
import { type Lang } from "../i18n/strings";
import { PLAYER_HOLD_MS } from "../actors/seats";
import { type ShotName } from "./shots";
import { type UiState } from "./store";

export const UI_SHOT_NAMES = ["ui-entry", "ui-focus-card", "ui-focus-hud", "ui-done-ask", "ui-still-there", "ui-stamp", "ui-return-seat", "ui-toast", "ui-storage-notice", "ui-props-reading"] as const;
export type UiShotName = (typeof UI_SHOT_NAMES)[number];
export const isUiShotName = (s: string): s is UiShotName => (UI_SHOT_NAMES as readonly string[]).includes(s);

/** 截图里的"现在"：2026-11-26 15:30 UTC（从 UTC−10 到 UTC+8 都还是 11 月 26 日：盖章上的日期按本地时区显示）。 */
export const UI_SHOT_NOW = Date.UTC(2026, 10, 26, 15, 30);
const NAME: Record<Lang, string> = { zh: "困困松果", en: "Sleepy Pine" };
const TASK: Record<Lang, string> = { zh: "线性代数 第三章", en: "Linear algebra, ch. 3" };
/** ui-return-seat 里保留着的座位（从 third-person 机位看得到它面前的窗台面）。 */
export const UI_SHOT_SEAT = "win-4";

const S = 1000;
const quiet: Partial<UiState> = {
  entered: true,
  ready: true,
  progress: 1,
  hover: false,
  volatile: false,
  still: true,
  hoverTaken: false,
  panel: null,
  focusing: false,
  focusText: null,
  focusStartMs: null,
  doneText: null,
  doneSeconds: 0,
  askExpireMs: null,
  reservedSeat: null,
  reservedUntilMs: null,
  stampSeq: 0,
  toastSeq: 0,
  toastKey: null,
  cardPrefill: "",
  nowMs: UI_SHOT_NOW,
};

export type UiShotSpec = {
  pose: ShotName;
  state: Partial<UiState>;
  /** 玩家头顶的气泡（第三人称机位才看得到）。 */
  bubble: { title: string; text: string } | null;
  /** 要在 3D 里保留（摆占座道具）的座位。 */
  reserve: string | null;
};

/** seq：每次调用传一个新的数（卡片的 key、盖章 / 提示的序号），保证这一次真的重新挂载。 */
export function uiShotSpec(name: UiShotName, lang: Lang, seq: number): UiShotSpec {
  const seated = { ...quiet, lang, phase: "seated" as const, mode: "first" as const };
  const free = { ...quiet, lang, phase: "free" as const, mode: "third" as const };
  const focus = (sinceMs: number) => ({ focusing: true, focusText: TASK[lang], focusStartMs: UI_SHOT_NOW - sinceMs });
  const restBubble = { title: NAME[lang], text: lang === "zh" ? "☕ 休息中" : "☕ On a break" };
  switch (name) {
    case "ui-entry":
      return { pose: "library-overview", state: { ...free, entered: false }, bubble: null, reserve: null };
    case "ui-focus-card":
      return { pose: "seated-window", state: { ...seated, panel: "card", cardSeq: seq, cardPrefill: TASK[lang] }, bubble: null, reserve: null };
    case "ui-focus-hud":
      return { pose: "seated-longtable", state: { ...seated, ...focus((20 * 60 + 34) * S) }, bubble: null, reserve: null };
    case "ui-done-ask":
      return { pose: "seated-window", state: { ...seated, panel: "doneAsk", doneText: TASK[lang], doneSeconds: 26 * 60 + 12 }, bubble: null, reserve: null };
    case "ui-still-there":
      return { pose: "seated-longtable", state: { ...seated, ...focus((3 * 3600 + 18) * S), panel: "stillThere", askExpireMs: UI_SHOT_NOW + (9 * 60 + 42) * S }, bubble: null, reserve: null };
    case "ui-stamp":
      return { pose: "seated-window", state: { ...seated, ...focus((25 * 60 + 1) * S), stampSeq: seq }, bubble: null, reserve: null };
    case "ui-return-seat":
      return { pose: "third-person", state: { ...free, reservedSeat: UI_SHOT_SEAT, reservedUntilMs: UI_SHOT_NOW + PLAYER_HOLD_MS - (39 * S) }, bubble: restBubble, reserve: UI_SHOT_SEAT };
    case "ui-toast":
      return { pose: "third-person", state: { ...free, toastSeq: seq, toastKey: "pomoBack" }, bubble: restBubble, reserve: null };
    case "ui-props-reading":
      // 阅读角的小圆桌放不下本子：杯子在桌上，本子摊在扶手椅的坐垫上（world/seatProps.ts）
      return { pose: "reading-corner", state: { ...free, reservedSeat: "read-s", reservedUntilMs: UI_SHOT_NOW + PLAYER_HOLD_MS }, bubble: null, reserve: "read-s" };
    case "ui-storage-notice":
      return { pose: "third-person", state: { ...free, volatile: true }, bubble: restBubble, reserve: null };
  }
}
