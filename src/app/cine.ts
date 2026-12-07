/**
 * 宣传片机位（2026-12-07，tools/promo/）：录制时由脚本每帧给一个镜头位置 / 朝向 / 视野，覆盖跟随玩家的镜头；模拟照常跑（NPC、玩家、气泡都在动）。
 * 全部为 null 时（平时）什么都不做。
 */
import { type Pose } from "../camera/math";

export type Cine = {
  /** 镜头位置和看向的点；null = 用跟随镜头。 */
  pose: Pose | null;
  /** 垂直视野（度）；null = 正常视野。 */
  fov: number | null;
  /** 玩家小人是否可见；null = 照跟随镜头的判断（第一人称时隐藏）。 */
  avatar: boolean | null;
  /** 渲染的像素比；null = 按画质档。 */
  pixelRatio: number | null;
};

export const cine: Cine = { pose: null, fov: null, avatar: null, pixelRatio: null };

declare global {
  interface Window {
    /** 设置宣传片机位（只改给出的字段）。 */
    __cine(c: Partial<Cine>): void;
  }
}
