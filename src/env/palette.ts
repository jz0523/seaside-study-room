/**
 * 全项目的颜色都从这里取。这些是"基准色"：渲染器不做 tone mapping，MeshBasicMaterial 会原样显示它们；
 * 但卡通着色的表面要乘以所受的光，所以在直射阳光下朝上的浅色表面可能超过 1.0 而被截断——灯光门会检查这一点。
 */
export const PALETTE = {
  sky: 0xbfe6f5,
  sea: 0x4fb7c9,
  sand: 0xf1dfb8,
  wall: 0xfaf3e3,
  ceiling: 0xfffaf0,
  /** 浅蜂蜜色木地板。锁灯后背阴处显示约 rgb(196,169,126)、光斑里约 rgb(247,209,154)（R 不得顶到 255）。 */
  floor: 0xe6c9a0,
  /** 露台木板：比室内地板略灰、略淡（日晒过的木头）。 */
  deck: 0xdcc6a4,
  outline: 0x4a3426,
  refGrey: 0x808080,
  /** 占位物专用：故意选一个不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: 0xc9b8e8,
  placeholderAvatar: 0xa794d6,
} as const;
