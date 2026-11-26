import { CHAIR_WINDSOR_TOP, DIMS } from "../layout";

export type AssetId =
  | "chair_spindle_low"
  | "counter_window"
  | "lamp_brass"
  | "vase_hydrangea"
  | "book_stack"
  | "curtain_l"
  | "curtain_r"
  // M2b：图书馆的家具
  | "chair_windsor"
  | "table_long"
  | "armchair_reading"
  | "side_table_round";
export type AssetSpec = {
  /** 预期外形尺寸（米，glTF 坐标：x 宽、y 高、z 深），每项允许 ±tol。null = 不检查该项。 */
  size: [number | null, number | null, number | null];
  tol: number;
  maxTriangles: number;
  /** 座面高（有座位的资产）。 */
  seatY?: number;
  /** 最高点不得超过它。 */
  maxHeight?: number;
};

export const ASSET_SPECS: Record<AssetId, AssetSpec> = {
  // 三角面预算 1400 → 1800：每条腿一个车削珠节（4 × ~110）、椅背顶梁两端的圆耳（2 × 320）
  chair_spindle_low: { size: [0.42, null, 0.42], tol: 0.04, maxTriangles: 1800, seatY: DIMS.seatHeight, maxHeight: DIMS.tableHeight },
  // 宽和深在资产门里用布局的 counter-window 障碍物矩形核对；这里只管高度
  // 三角面预算 2600 → 3000：深色压条 + 40 条板缝压条（每条 12 面）
  counter_window: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 3000 },
  // 发光灯罩半径 0.16 + 黄铜圈 0.172；总高 0.48（含顶上的小帽）
  // 三角面预算 1100 → 1300：灯罩 20 → 32 段（8 条浅棱）
  lamp_brass: { size: [0.34, 0.48, 0.34], tol: 0.04, maxTriangles: 1300 },
  // 三个花头（核心球 + 轮廓球 + 26 朵 16 面的四瓣小花）+ 六片大叶：三角面预算 3000（实测 2864：第 4 轮瓶身 28 段 × 9 环的平滑旋转体）；花头散开 0.36 宽、0.23 深，总高 0.50
  vase_hydrangea: { size: [0.35, 0.49, 0.22], tol: 0.04, maxTriangles: 3000 },
  book_stack: { size: [0.24, null, 0.18], tol: 0.03, maxTriangles: 300, maxHeight: 0.16 },
  // 窗帘从窗帘杆（3.08）垂到墙裙压条上方（0.76）；x 方向最多伸进窗洞 0.30
  // 宽 0.665、高 2.32（下摆落在 y = 0，杆在 2.32）、深 0.113（褶 + 系带）（含圆角；窗洞里最多 0.30，其余在窗间墙一侧）；褶 + 系带 + 挂钩：三角面预算 1800 → 5500 → 2510（第 3 轮第 2 版：24 列 × 20 行的光滑网格，实测 2280，预算 = 实测 + 10 %）
  curtain_l: { size: [0.665, 2.32, 0.115], tol: 0.02, maxTriangles: 2510 },
  curtain_r: { size: [0.665, 2.32, 0.115], tol: 0.02, maxTriangles: 2510 },
  // ── M2b：三角面上限 = 计划 0.5 节的表（预算，不是"实测 + 10 %"）──
  // 长桌椅：坐垫顶 = DIMS.seatHeight；椅背顶 ≤ CHAIR_WINDSOR_TOP（0.86）——对面座位看海的视线从它上面过（layout 的看海规则）
  chair_windsor: { size: [0.46, null, 0.46], tol: 0.04, maxTriangles: 1600, seatY: DIMS.seatHeight, maxHeight: CHAIR_WINDSOR_TOP },
  // 宽和深在资产门里用布局的 table-a 矩形核对（table-b 同尺寸）
  table_long: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 1800 },
  armchair_reading: { size: [0.72, null, 0.74], tol: 0.05, maxTriangles: 1500, seatY: DIMS.seatHeight, maxHeight: 0.86 },
  // 布局里 side-table 是 0.6 × 0.6、高 0.5
  side_table_round: { size: [0.6, 0.5, 0.6], tol: 0.01, maxTriangles: 700 },
};
