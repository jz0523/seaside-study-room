import { type Fixture } from "../layout";

export type FixtureInfo = {
  /** 家具表面落点离座位水平距离不超过这个值，就算点中该座位。 */
  pickRadius: number;
  /** 灰盒阶段是否单独画一把占位椅（沙发、躺椅的座位在家具本体上，不另画）。 */
  ownChair: boolean;
  /** 悬停圈放在座位上，还是放在入座接近点（座位埋在家具体积里时）。 */
  ringAt: "seat" | "approach";
};

/** 用 Record<Fixture, …>：新增一种 Fixture 而忘了在这里登记，类型检查直接报错。 */
export const FIXTURES: Record<Fixture, FixtureInfo> = {
  chair: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  chairLow: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  armchair: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  stool: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  bean: { pickRadius: 0.5, ownChair: false, ringAt: "approach" },
  sofa: { pickRadius: 0.75, ownChair: false, ringAt: "approach" },
  lounger: { pickRadius: 1.15, ownChair: false, ringAt: "approach" },
};
