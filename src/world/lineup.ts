import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type Footprint } from "./assets";
import { type Placement } from "./placements";

/** 排排站视图的间距：相邻资产的占地方块之间留多宽（m），以及各行之间的行距（m）。 */
export const LINEUP = { gap: 0.4, rowPitch: 1.2, counterGap: 1.6, yaws: [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2] } as const;

export type Lineup = {
  placements: Placement[];
  /** 小件（除窗边台面外的六件）占的 x–z 范围，取景和参考物摆放用。 */
  small: { minX: number; maxX: number; minZ: number; maxZ: number };
};

const SMALL: AssetId[] = ["chair_spindle_low", "lamp_brass", "vase_hydrangea", "book_stack", "curtain_l", "curtain_r"];

/**
 * 排排站：六件小资产按真实尺寸从左到右排开（相邻占地方块间距 LINEUP.gap，转 90° 后不会撞，因为每列按 max(宽, 深) 算），
 * 每件绕 y 转 0 / 90 / 180 / 270° 各摆一份，第一行（yaw 0，正面朝 +Z、朝相机）在最前，其余三行依次排在它后面。
 * 12.4 m 长的窗边台面单独放在小件后面：yaw 0 和 π 两行，yaw 90° / 270° 的两根竖着立在最右边。纯函数，不碰 three.js。
 */
export function lineupPlacements(fp: ReadonlyMap<AssetId, Footprint>): Lineup {
  const get = (id: AssetId) => {
    const f = fp.get(id);
    if (!f) throw new Error(`lineup: no footprint for ${id}`);
    return f;
  };
  const placements: Placement[] = [];
  let x = 0;
  let maxD = 0;
  for (const id of SMALL) {
    const f = get(id);
    const pitch = Math.max(f.maxX - f.minX, f.maxZ - f.minZ);
    const cx = x + pitch / 2;
    maxD = Math.max(maxD, pitch);
    // 占地中心不一定在原点（椅子的深度方向偏 1 cm）：以原点（= 资产的摆放点）对齐列中心就行，误差远小于间距
    LINEUP.yaws.forEach((yaw, r) => placements.push({ asset: id, x: cx, y: 0, z: -r * LINEUP.rowPitch, yaw, replaces: null }));
    x += pitch + LINEUP.gap;
  }
  const small = { minX: 0, maxX: x - LINEUP.gap, minZ: -(LINEUP.yaws.length - 1) * LINEUP.rowPitch - maxD / 2, maxZ: maxD / 2 };
  const c = get("counter_window");
  const len = c.maxX - c.minX;
  const depth = c.maxZ - c.minZ;
  const zBack = small.minZ - 2.5;
  placements.push({ asset: "counter_window", x: small.minX + len / 2, y: 0, z: zBack, yaw: 0, replaces: null });
  placements.push({ asset: "counter_window", x: small.minX + len / 2, y: 0, z: zBack - LINEUP.counterGap, yaw: Math.PI, replaces: null });
  const xe = small.minX + len + 1.8;
  placements.push({ asset: "counter_window", x: xe, y: 0, z: zBack - len / 2, yaw: Math.PI / 2, replaces: null });
  placements.push({ asset: "counter_window", x: xe + depth + LINEUP.gap + 0.6, y: 0, z: zBack - len / 2, yaw: (Math.PI * 3) / 2, replaces: null });
  return { placements, small };
}

export const LINEUP_ASSETS = Object.keys(ASSET_SPECS) as AssetId[];
