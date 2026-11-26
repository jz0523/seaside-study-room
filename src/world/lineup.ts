import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type Footprint } from "./assets";
import { type Placement } from "./placements";

/** 排排站视图的间距：相邻资产的占地方块之间留多宽（m）、各行之间的行距（m）、带与带之间的空当（m）。 */
export const LINEUP = { gap: 0.4, rowPitch: 1.2, counterGap: 1.6, bandGap: 1.0, yaws: [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2] } as const;

export type LineupRect = { minX: number; maxX: number; minZ: number; maxZ: number };
export type Lineup = {
  placements: Placement[];
  /** M2a 的六件小资产占的 x–z 范围：参考立方和尺子靠它摆，lineup-detail 机位只看它。 */
  small: LineupRect;
  /** M2b / M2c 各组占的 x–z 范围（取景用）：furniture = 接在小件右边的那一排，long = 长桌，shelf = 书架和书排，lounge / loungeLong = 休息室的两带，terrace / outdoor = 露台和室外的两带。 */
  groups: { furniture: LineupRect; long: LineupRect; shelf: LineupRect; lounge: LineupRect; loungeLong: LineupRect; terrace: LineupRect; outdoor: LineupRect };
};

/**
 * 分组（每件资产恰好在一组里，lineup.test.ts 核对）：
 *   small     M2a 的六件小资产，最前一排的左边；
 *   furniture M2b 的小件（占地 ≤ 0.9 m），接在同一排的右边；
 *   counter   12.4 m 长的窗边台面：小件后面，yaw 0 / π 两行，90° / 270° 的两根竖着立在最右边；
 *   long      长桌：台面后面，四个朝向沿 x 排开；
 *   shelf     书架和书排（占地约 1.3 m，书架 3.4 m 高）：排在最后面，不挡别的。
 *   lounge    M2c 休息室的座位家具和小件：单独一带，在所有东西的右边（两根竖着的窗边台面再往右），最前一行和小件同一条线；
 *   loungeLong 休息室的长件（吧台、茶水台、地毯，2.7–3.4 m）：lounge 那一带的后面。
 *   terrace   M2c 露台的家具（躺椅、小圆桌、阳伞、花箱）：休息室两带再往右，最前一行同一条线；
 *   outdoor   室外的展示件（椰子树、小帆船，3.6–5 m）：terrace 那一带的后面。椰子树的原点在树脚，树冠偏向一侧，会伸出自己那一列约 0.7 m（旁边是空的）。
 */
export const LINEUP_GROUPS = {
  small: ["chair_spindle_low", "lamp_brass", "vase_hydrangea", "book_stack", "curtain_l", "curtain_r"],
  furniture: ["chair_windsor", "armchair_reading", "side_table_round", "ladder_library", "sconce_wall", "picture_frame", "book_open", "plant_trailing", "plant_monstera"],
  counter: ["counter_window"],
  long: ["table_long"],
  shelf: ["bookshelf_bay", "book_row_a", "book_row_b", "book_row_c", "book_row_d", "book_row_e", "book_row_f"],
  lounge: ["sofa_two", "beanbag", "stool_bar", "coffee_table", "lamp_floor", "shelf_wall", "tea_set", "snack_plate", "tea_cup"],
  loungeLong: ["bar_counter", "tea_counter", "rug_lounge"],
  terrace: ["lounger_deck", "table_patio", "parasol", "planter_hydrangea"],
  outdoor: ["palm_tree", "sailboat"],
} as const satisfies Record<string, readonly AssetId[]>;

/** 原点不在地面上的资产（壁灯、搁板：原点在背板中心；垂叶绿植：藤垂到盆底以下）在排排站里抬高多少（m）。 */
export const LINEUP_LIFT: Partial<Record<AssetId, number>> = { sconce_wall: 0.4, plant_trailing: 0.7, shelf_wall: 0.6 };

/**
 * 排排站：每件资产按真实尺寸、绕 y 转 0 / 90 / 180 / 270° 各摆一份。纯函数，不碰 three.js。
 * 一"带"= 若干列（每件一列，列宽 = max(宽, 深)，所以转 90° 后不会撞）× 四行（yaw 0 在最前，正面朝 +Z、朝相机），行距至少是带里最大的列宽 + 间距。
 */
export function lineupPlacements(fp: ReadonlyMap<AssetId, Footprint>): Lineup {
  const get = (id: AssetId) => {
    const f = fp.get(id);
    if (!f) throw new Error(`lineup: no footprint for ${id}`);
    return f;
  };
  const pitchOf = (id: AssetId) => {
    const f = get(id);
    return Math.max(f.maxX - f.minX, f.maxZ - f.minZ);
  };
  const placements: Placement[] = [];
  /** 从 (x0, zFront) 起摆一带；zFront 是最前一行的中心。返回这一带占的范围。 */
  const band = (ids: readonly AssetId[], x0: number, zFront: number, minRowPitch: number): LineupRect => {
    const maxD = Math.max(0, ...ids.map(pitchOf));
    const rowPitch = Math.max(minRowPitch, maxD + LINEUP.gap);
    let x = x0;
    for (const id of ids) {
      const pitch = pitchOf(id);
      // 占地中心不一定在原点（椅子的深度方向偏 1 cm）：以原点（= 资产的摆放点）对齐列中心就行，误差远小于间距
      LINEUP.yaws.forEach((yaw, r) => placements.push({ asset: id, x: x + pitch / 2, y: LINEUP_LIFT[id] ?? 0, z: zFront - r * rowPitch, yaw, replaces: null }));
      x += pitch + LINEUP.gap;
    }
    return { minX: x0, maxX: Math.max(x0, x - LINEUP.gap), minZ: zFront - (LINEUP.yaws.length - 1) * rowPitch - maxD / 2, maxZ: zFront + maxD / 2 };
  };

  const small = band(LINEUP_GROUPS.small, 0, 0, LINEUP.rowPitch);
  const furniture = band(LINEUP_GROUPS.furniture, small.maxX + LINEUP.gap, 0, LINEUP.rowPitch);
  const frontMinZ = Math.min(small.minZ, furniture.minZ);

  // 窗边台面：yaw 0 和 π 两行；90° / 270° 的两根竖着立在所有东西的右边
  const c = get("counter_window");
  const len = c.maxX - c.minX;
  const depth = c.maxZ - c.minZ;
  const zBack = frontMinZ - 2.5;
  placements.push({ asset: "counter_window", x: len / 2, y: 0, z: zBack, yaw: 0, replaces: null });
  placements.push({ asset: "counter_window", x: len / 2, y: 0, z: zBack - LINEUP.counterGap, yaw: Math.PI, replaces: null });

  // 长桌：台面后面。yaw 0 / π 横着并排，90° / 270° 竖着接在右边；四份的前沿对齐
  let zFar = zBack - LINEUP.counterGap - depth / 2;
  let x = 0;
  const long: LineupRect = { minX: 0, maxX: 0, minZ: zFar, maxZ: zFar };
  for (const id of LINEUP_GROUPS.long) {
    const f = get(id);
    const w = f.maxX - f.minX;
    const d = f.maxZ - f.minZ;
    const zFront = zFar - LINEUP.bandGap;
    LINEUP.yaws.forEach((yaw, r) => {
      const quarter = r % 2 === 1;
      const [sx, sz] = quarter ? [d, w] : [w, d];
      placements.push({ asset: id, x: x + sx / 2, y: 0, z: zFront - sz / 2, yaw, replaces: null });
      x += sx + LINEUP.gap + 0.2;
    });
    long.maxZ = zFront;
    long.minZ = zFront - Math.max(w, d);
    long.maxX = x - LINEUP.gap - 0.2;
    zFar = long.minZ;
  }
  const shelf = band(LINEUP_GROUPS.shelf, 0, zFar - LINEUP.bandGap - Math.max(0, ...LINEUP_GROUPS.shelf.map(pitchOf)) / 2, 0);

  const xe = Math.max(len, furniture.maxX, long.maxX, shelf.maxX) + 1.8;
  placements.push({ asset: "counter_window", x: xe, y: 0, z: zBack - len / 2, yaw: Math.PI / 2, replaces: null });
  placements.push({ asset: "counter_window", x: xe + depth + LINEUP.gap + 0.6, y: 0, z: zBack - len / 2, yaw: (Math.PI * 3) / 2, replaces: null });
  // 休息室（M2c）：两根竖着的台面再往右。座位家具和小件一带，长件在它后面一带
  const xl = xe + depth + LINEUP.gap + 0.6 + depth / 2 + 1.5;
  const lounge = band(LINEUP_GROUPS.lounge, xl, 0, LINEUP.rowPitch);
  const loungeLong = band(LINEUP_GROUPS.loungeLong, xl, lounge.minZ - LINEUP.bandGap - Math.max(0, ...LINEUP_GROUPS.loungeLong.map(pitchOf)) / 2, 0);
  // 露台与室外（M2c 批次 B）：休息室两带再往右
  const xt = Math.max(lounge.maxX, loungeLong.maxX) + 1.5;
  const terrace = band(LINEUP_GROUPS.terrace, xt, 0, LINEUP.rowPitch);
  const outdoor = band(LINEUP_GROUPS.outdoor, xt, terrace.minZ - LINEUP.bandGap - Math.max(0, ...LINEUP_GROUPS.outdoor.map(pitchOf)) / 2, 0);
  return { placements, small, groups: { furniture, long, shelf, lounge, loungeLong, terrace, outdoor } };
}

export const LINEUP_ASSETS = Object.keys(ASSET_SPECS) as AssetId[];
