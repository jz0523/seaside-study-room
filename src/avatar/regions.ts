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
 * 默认外观下每个区域的颜色取自哪个调色板槽位（奶油上衣、雾蓝长裤、白鞋）。运行时的颜色在 material.ts（DEFAULT_LOOK / FIXED_TONES：
 * 每个角色一组 uniform，只用槽位的 lit 和 shade 两带）；这张表是它的出处，测试核对两边一致。
 */
export const REGION_SLOT: Record<Region, SlotName> = { skin: "skin", top: "clothCream", bottom: "clothMist", shoes: "woodWhite", ink: "faceInk", blush: "blush", shine: "ceramic" };

/** 进描边外壳的区域：身体的四个；脸上的小片（眼嘴、腮红、高光）贴在皮肤上，不描边。 */
export const OUTLINED_REGIONS: readonly Region[] = ["skin", "top", "bottom", "shoes"];

/**
 * 挂在头上 / 拿在手里的东西（发型、配饰、茶杯；M3 批次 C）用的区域：它们和身体用同一个材质（同一组颜色 uniform），区域序号接在身体的 7 个后面。
 * 这些网格不带顶点色：区域来自材质名 wear.<区域>（blender/lib/wear.py 的 WEAR_SLOT 是同一张表；ink 和 shine 是身体已有的两个）。
 *   hair = 发色（随外观变）；teal = 海青（耳机的头梁和外盖、发圈）；cream = 奶油色（耳罩、帽子的翻边和绒球）；knit = 毛线帽的帽身；tea = 杯里的茶。
 */
export const WEAR_REGIONS = ["hair", "teal", "cream", "knit", "tea"] as const;
export type WearRegion = (typeof WEAR_REGIONS)[number];
/** 材质认识的全部区域（uniform 数组的顺序）：身体的 7 个 + 上面 5 个。aRegion = (序号 + 0.5) / 8（身体的编码原样沿用，所以后 5 个的值 > 1）。 */
export const TONE_REGIONS = [...REGIONS, ...WEAR_REGIONS] as const;
export type ToneRegion = (typeof TONE_REGIONS)[number];
export const isToneRegion = (s: string): s is ToneRegion => (TONE_REGIONS as readonly string[]).includes(s);
/** 区域序号 → aRegion 的值。 */
export const regionCode = (region: ToneRegion): number => (TONE_REGIONS.indexOf(region) + 0.5) / 8;
