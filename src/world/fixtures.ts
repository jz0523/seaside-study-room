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
  // 扶手椅的真模型半宽 0.36、半深 0.357（半对角 0.507）：0.35 时椅背和扶手的外侧面全在半径之外，从背后走过来点不中。
  // 0.52 盖住整件；边桌最近点离座位 0.7 m，相邻扶手椅相距 1.41 m 且取最近的座位，不会误选。
  armchair: { pickRadius: 0.52, ownChair: true, ringAt: "seat" },
  stool: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  bean: { pickRadius: 0.5, ownChair: false, ringAt: "approach" },
  sofa: { pickRadius: 0.75, ownChair: false, ringAt: "approach" },
  lounger: { pickRadius: 1.15, ownChair: false, ringAt: "approach" },
};
