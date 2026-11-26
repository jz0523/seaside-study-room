import { type SlotName } from "../env/palette";

/**
 * 小人身体网格的分区（规格 5.2 节）：整个身体是一个网格、一个材质，顶点色的 R 通道 = 区域编码。
 * 顺序和 blender/build_avatar.py 的 REGIONS 相同：R = (序号 + 0.5) / 8，分界两侧的顶点是分开的（不会插值出中间值）。
 */
export const REGIONS = ["skin", "top", "bottom", "shoes", "ink", "blush", "shine"] as const;
export type Region = (typeof REGIONS)[number];

/** R 通道（0–1）→ 区域序号；不是合法编码返回 -1。编码取每一格的中点，所以量化成 8 位或 16 位都读得回来。 */
export function regionIndex(r: number): number {
  const i = Math.floor(r * 8);
  return i >= 0 && i < REGIONS.length && Math.abs(r * 8 - (i + 0.5)) < 0.25 ? i : -1;
}

/**
 * 默认外观下每个区域用哪个调色板槽位（短棕发的那位：奶油上衣、雾蓝长裤、白鞋）。
 * 这是批次 A 的临时取色：按区域把网格拆成几个材质组、各用一个现成的水彩材质；正式的"单材质 + 每个角色一组颜色 uniform"是批次 B 的事。
 */
export const REGION_SLOT: Record<Region, SlotName> = { skin: "skin", top: "clothCream", bottom: "clothMist", shoes: "woodWhite", ink: "faceInk", blush: "blush", shine: "ceramic" };

/** 进描边外壳的区域：身体的四个；脸上的小片（眼嘴、腮红、高光）贴在皮肤上，不描边。 */
export const OUTLINED_REGIONS: readonly Region[] = ["skin", "top", "bottom", "shoes"];
