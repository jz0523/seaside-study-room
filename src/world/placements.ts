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

/** 哪种座位家具已经有模型了。没列出的继续用灰盒占位（休息室和露台的在 M2c 补齐）。 */
export const FIXTURE_ASSET: Partial<Record<Fixture, AssetId>> = { chairLow: "chair_spindle_low", chair: "chair_windsor", armchair: "armchair_reading" };
/**
 * 哪个障碍物已经有模型了：矩形中心、yaw 0 摆一件。
 * 书架（bookshelf / bookshelf-west）不在这里：它们一跨一件，由 world/shelves.ts 生成（replaces 仍是障碍物 id）。
 * 梯子 yaw 0 时梯顶靠向北墙；龟背竹的原点在盆底中心、收着的一侧朝西墙（blender/README.md 的"坐标"）。
 */
export const OBSTACLE_ASSET: Record<string, AssetId> = {
  "counter-window": "counter_window",
  "table-a": "table_long",
  "table-b": "table_long",
  "side-table": "side_table_round",
  ladder: "ladder_library",
  "plant-monstera": "plant_monstera",
};

const isAssetId = (s: string): s is AssetId => Object.prototype.hasOwnProperty.call(ASSET_SPECS, s);

/**
 * 布局 → 摆放清单。座位 → 椅子（位置 = seat.pos，yaw = seat.yaw：资产正面朝 +Z，yaw 0 面朝海，椅子不用转）；
 * 障碍物 → 矩形中心、yaw 0（贴墙台面的背板在 +Z，靠海一侧的墙）；layout.decor 原样（资产名不在 ASSET_SPECS 里就抛错）；
 * 最后是书架和层板上的东西（world/shelves.ts）。
 */
export function furniturePlacements(layout: Layout): Placement[] {
  const out: Placement[] = [];
  for (const s of layout.seats) {
    const asset = FIXTURE_ASSET[s.fixture];
    if (asset) out.push({ asset, x: s.pos.x, y: 0, z: s.pos.z, yaw: s.yaw, replaces: s.id });
  }
  for (const o of layout.obstacles) {
    const asset = OBSTACLE_ASSET[o.id];
    if (asset) out.push({ asset, x: (o.rect.x0 + o.rect.x1) / 2, y: 0, z: (o.rect.z0 + o.rect.z1) / 2, yaw: 0, replaces: o.id });
  }
  for (const d of layout.decor) {
    if (!isAssetId(d.asset)) throw new Error(`decor ${d.id}: unknown asset "${d.asset}"`);
    out.push({ asset: d.asset, x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw, replaces: null });
  }
  out.push(...shelfPlacements(layout));
  return out;
}
