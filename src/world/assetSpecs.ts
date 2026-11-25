import { DIMS } from "../layout";

export type AssetId = "chair_spindle_low" | "counter_window" | "lamp_brass" | "vase_hydrangea" | "book_stack" | "curtain_l" | "curtain_r";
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
  chair_spindle_low: { size: [0.42, null, 0.42], tol: 0.04, maxTriangles: 1400, seatY: DIMS.seatHeight, maxHeight: DIMS.tableHeight },
  // 宽和深在资产门里用布局的 counter-window 障碍物矩形核对；这里只管高度
  counter_window: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 2600 },
  lamp_brass: { size: [0.3, 0.42, 0.3], tol: 0.06, maxTriangles: 1100 },
  vase_hydrangea: { size: [0.34, 0.42, 0.34], tol: 0.07, maxTriangles: 2200 },
  book_stack: { size: [0.24, null, 0.18], tol: 0.03, maxTriangles: 300, maxHeight: 0.16 },
  // 窗帘从窗帘杆（3.08）垂到墙裙压条上方（0.76）；x 方向最多伸进窗洞 0.30
  curtain_l: { size: [0.62, 2.34, 0.16], tol: 0.06, maxTriangles: 1800 },
  curtain_r: { size: [0.62, 2.34, 0.16], tol: 0.06, maxTriangles: 1800 },
};
