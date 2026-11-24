/** 全项目的颜色都从这里取。渲染器不做 tone mapping，所以这些值就是最终落到屏幕上的"基准色"。 */
export const PALETTE = {
  sky: 0xbfe6f5,
  sea: 0x4fb7c9,
  sand: 0xf1dfb8,
  wall: 0xfaf3e3,
  ceiling: 0xfffaf0,
  floor: 0xd9a766,
  deck: 0xcfa77a,
  outline: 0x4a3426,
  refGrey: 0x808080,
  /** 占位物专用：故意选一个不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: 0xc9b8e8,
  placeholderAvatar: 0xa794d6,
} as const;
