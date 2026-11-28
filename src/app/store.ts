import { type CamMode } from "../camera/rig";
import { type Save } from "../game/save";
import { type Lang } from "../i18n/strings";
import { type Phase } from "../player/controller";
import { type FlowView } from "./focus";
import { type QualityTier } from "./quality";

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

/**
 * 界面读的全部状态（只放原始值：set 逐项全等比较，没变就不通知）。
 *   entered / ready / progress：进入画面（加载进度 0–1，加载完 ready，点"进入"后 entered）。
 *   nowMs：游戏时钟的"现在"（计时器、倒计时用；大约每秒更新一次）。volatile：存档存不下来（显示"关闭页面后记录不会保留"）。
 *   playerName：存档里的名字。still：界面截图机位（关掉动画和过渡，画面确定）。hoverTaken：悬停的座位有人。
 *   其余字段来自专注流程（app/focus.ts 的 FlowView）。
 */
export type UiState = {
  lang: Lang;
  mode: CamMode;
  phase: Phase;
  hover: boolean;
  entered: boolean;
  ready: boolean;
  progress: number;
  nowMs: number;
  volatile: boolean;
  playerName: string;
  still: boolean;
  /** 指针停在一个别人坐着 / 保留着 / 正走过去的座位上（提示"有人"；M4 批次 C）。 */
  hoverTaken: boolean;
  /** 指针停在茶水台 / 分享墙上（提示"去喝杯茶" / "看看分享墙"；M4 批次 D）。 */
  hoverSpot: "tea" | "wall" | null;
  /** 盖在 3D 画面上的大面板（M4 批次 D）：我的主页、便利贴面板；没有 = null。overlaySeq 每打开一次加 1（面板据此重新挂载）。 */
  overlay: "profile" | "wall" | null;
  overlaySeq: number;
  /** 主页打开时先显示哪个标签页（界面截图机位用；平时是"记录"）。 */
  profileTab: "records" | "settings";
  /** 当前存档（主页、便利贴面板读它；存档是不可变的，换了就是新对象）。 */
  save: Save;
  /** 现在用的画质档（M5 批次 B，app/quality.ts；设置为"自动"时会变）和内部渲染像素占屏幕原生像素的比例（像素比 / 设备像素比，设置页显示成百分比）。 */
  qualityTier: QualityTier;
  renderScale: number;
  /** 另一个标签页写了存档（M5 批次 B）：提示"已在别的标签页打开"。 */
  otherTab: boolean;
  /** 触屏设备（2026-11-28，input/device.ts）：操作提示换成触屏版，设置里多一项"画面帧率"。启动时定，之后不变。 */
  touch: boolean;
} & FlowView;
