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
  // 吧台凳的真模型 0.384 见方（脚踏圈最宽）：半对角 0.272，0.35 盖得住；相邻两只凳子相距 0.85 m。
  stool: { pickRadius: 0.35, ownChair: true, ringAt: "seat" },
  // 懒人沙发的真模型占地 0.9 × 0.9：半对角 0.636（world/fixtures.test.ts 按包围盒的四个角核对），0.5 时后背的两肩点不中。两只相距 1.96 m，取最近的座位，不会误选。
  bean: { pickRadius: 0.65, ownChair: false, ringAt: "approach" },
  // 沙发的真模型 1.98 × 0.883，座位离中线 ±0.5、沙发 A 的还偏前 0.1：最远的后角离最近的座位 0.733。
  sofa: { pickRadius: 0.75, ownChair: false, ringAt: "approach" },
  lounger: { pickRadius: 1.15, ownChair: false, ringAt: "approach" },
};
