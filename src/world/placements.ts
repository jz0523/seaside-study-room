import { type Fixture, type Layout } from "../layout";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";

export type Placement = {
  asset: AssetId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 布局里被这件资产取代的座位或障碍物 id（灰盒不再画它）。装饰物为 null。 */
  replaces: string | null;
};

/** 哪种座位家具已经有模型了。没列出的继续用灰盒占位（M2b 补齐）。 */
export const FIXTURE_ASSET: Partial<Record<Fixture, AssetId>> = { chairLow: "chair_spindle_low" };
/** 哪个障碍物已经有模型了。 */
export const OBSTACLE_ASSET: Record<string, AssetId> = { "counter-window": "counter_window" };

const isAssetId = (s: string): s is AssetId => Object.prototype.hasOwnProperty.call(ASSET_SPECS, s);

/**
 * 布局 → 摆放清单。座位 → 椅子（位置 = seat.pos，yaw = seat.yaw：资产正面朝 +Z，yaw 0 面朝海，椅子不用转）；
 * 障碍物 → 矩形中心、yaw 0（贴墙台面的背板在 +Z，靠海一侧的墙）；layout.decor 原样（资产名不在 ASSET_SPECS 里就抛错）。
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
  return out;
}
