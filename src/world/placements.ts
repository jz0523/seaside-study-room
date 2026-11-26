import { type Fixture, type Layout } from "../layout";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { shelfPlacements } from "./shelves";

export type Placement = {
  asset: AssetId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 布局里被这件资产取代的座位或障碍物 id（灰盒不再画它）。装饰物为 null。 */
  replaces: string | null;
};

/**
 * 哪种座位家具有自己的一件模型（一个座位一件）。
 * 沙发和躺椅不在这里：它们的座位在家具本体上，本体取代的是障碍物 sofa-a / sofa-b / lounger-1…3（OBSTACLE_ASSET）。
 */
export const FIXTURE_ASSET: Partial<Record<Fixture, AssetId>> = {
  chairLow: "chair_spindle_low",
  chair: "chair_windsor",
  armchair: "armchair_reading",
  stool: "stool_bar",
  bean: "beanbag",
};
/**
 * 哪个障碍物已经有模型了：矩形中心摆一件。只写资产名 = yaw 0；要转的写 { asset, yaw }。
 * 书架（bookshelf / bookshelf-west）不在这里：它们一跨一件，由 world/shelves.ts 生成（replaces 仍是障碍物 id）。
 * 梯子 yaw 0 时梯顶靠向北墙；龟背竹的原点在盆底中心、收着的一侧朝西墙（blender/README.md 的"坐标"）。
 * M2c：沙发 A 靠北墙、朝海（yaw 0）；沙发 B 靠西墙、朝东（yaw π/2：资产转 90° 后的占地 = 它的 0.9 × 2.0 矩形，资产门核对）；
 *   休息室东北角的龟背竹转 180°：收着的一侧朝东墙。
 */
export const OBSTACLE_ASSET: Record<string, AssetId | { asset: AssetId; yaw: number }> = {
  "counter-window": "counter_window",
  "table-a": "table_long",
  "table-b": "table_long",
  "side-table": "side_table_round",
  ladder: "ladder_library",
  "plant-monstera": "plant_monstera",
  "tea-counter": "tea_counter",
  "bar-counter": "bar_counter",
  "sofa-a": "sofa_two",
  "sofa-b": { asset: "sofa_two", yaw: Math.PI / 2 },
  "coffee-table": "coffee_table",
  "floor-lamp": "lamp_floor",
  "plant-lounge": { asset: "plant_monstera", yaw: Math.PI },
  // M2c 批次 B：露台。躺椅 yaw 0 = 脚朝海（靠背在 −Z）；阳伞是摆件（layout 的 TERRACE_DECOR），杆穿过小桌的桌心
  "lounger-1": "lounger_deck",
  "lounger-2": "lounger_deck",
  "lounger-3": "lounger_deck",
  planter: "planter_hydrangea",
  "patio-table": "table_patio",
};
/** 障碍物 id → 它的资产和 yaw；没有模型的返回 null。 */
export function obstacleAsset(id: string): { asset: AssetId; yaw: number } | null {
  const a = OBSTACLE_ASSET[id];
  return a === undefined ? null : typeof a === "string" ? { asset: a, yaw: 0 } : a;
}

const isAssetId = (s: string): s is AssetId => Object.prototype.hasOwnProperty.call(ASSET_SPECS, s);

/**
 * 布局 → 摆放清单。座位 → 椅子（位置 = seat.pos，yaw = seat.yaw：资产正面朝 +Z，yaw 0 面朝海，椅子不用转）；
 * 障碍物 → 矩形中心、OBSTACLE_ASSET 给的 yaw（多数是 0：贴墙台面的背板在 +Z，靠海一侧的墙）；layout.decor 原样（资产名不在 ASSET_SPECS 里就抛错）；
 * 最后是书架和层板上的东西（world/shelves.ts）。
 */
export function furniturePlacements(layout: Layout): Placement[] {
  const out: Placement[] = [];
  for (const s of layout.seats) {
    const asset = FIXTURE_ASSET[s.fixture];
    if (asset) out.push({ asset, x: s.pos.x, y: 0, z: s.pos.z, yaw: s.yaw, replaces: s.id });
  }
  for (const o of layout.obstacles) {
    const a = obstacleAsset(o.id);
    if (a) out.push({ asset: a.asset, x: (o.rect.x0 + o.rect.x1) / 2, y: 0, z: (o.rect.z0 + o.rect.z1) / 2, yaw: a.yaw, replaces: o.id });
  }
  for (const d of layout.decor) {
    if (!isAssetId(d.asset)) throw new Error(`decor ${d.id}: unknown asset "${d.asset}"`);
    out.push({ asset: d.asset, x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw, replaces: null });
  }
  out.push(...shelfPlacements(layout));
  return out;
}
