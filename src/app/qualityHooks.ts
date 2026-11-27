/**
 * M5 批次 B 的测试钩子（画质自适应）：读现在的档和控制器的内部状态、往控制器里喂假的帧间隔（端到端测试验证掉档 / 冷却 / 回升；
 * 无头浏览器的真实帧间隔不可控）、为了量帧代价强制某一档（冻结的截图机位平时固定在 high）。
 */
import { type QualityController, type QualitySpec, type QualityTier } from "./quality";
import { type CrowdDetail } from "../avatar/crowd";

export type QualityView = {
  setting: string;
  tier: QualityTier;
  spec: QualitySpec;
  pixelRatio: number;
  bufferWidth: number;
  bufferHeight: number;
  /** 喂假帧间隔中（真实帧间隔不再交给控制器）。 */
  fake: boolean;
  forced: QualityTier | null;
  controller: ReturnType<QualityController["info"]>;
  crowd: { outlined: number; throttled: number; detail: CrowdDetail } | null;
};

declare global {
  interface Window {
    __quality(): QualityView;
    /** on = true：之后的真实帧间隔不再交给控制器（只有 __qualityFeed 喂的算）；false = 恢复。 */
    __qualityFake(on: boolean): void;
    /** 喂 count 帧、每帧间隔 ms（capped = 按 30 fps 限帧判断），换档照常生效；返回期间的换档（第几帧、换到哪一档）。 */
    __qualityFeed(ms: number, count: number, capped?: boolean): Array<{ frame: number; to: QualityTier }>;
    /** 量帧代价用：不管设置和冻结，强制用某一档（null = 取消）。 */
    __qualityForce(tier: QualityTier | null): void;
  }
}

export type QualityHookContext = {
  view(): QualityView;
  setFake(on: boolean): void;
  feed(ms: number, capped: boolean): QualityTier | null;
  force(tier: QualityTier | null): void;
};

const NAMES = ["__quality", "__qualityFake", "__qualityFeed", "__qualityForce"] as const;

export function installQualityHooks(ctx: QualityHookContext): () => void {
  window.__quality = () => ctx.view();
  window.__qualityFake = (on) => ctx.setFake(on);
  window.__qualityFeed = (ms, count, capped = false) => {
    const out: Array<{ frame: number; to: QualityTier }> = [];
    for (let i = 0; i < count; i++) {
      const to = ctx.feed(ms, capped);
      if (to) out.push({ frame: i + 1, to });
    }
    return out;
  };
  window.__qualityForce = (tier) => ctx.force(tier);
  return () => {
    for (const n of NAMES) delete (window as unknown as Record<string, unknown>)[n];
  };
}
