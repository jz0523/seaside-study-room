/**
 * 全项目的颜色都从这里取。渲染器不做 tone mapping，下面的值原样到达屏幕。
 *
 * 受光的表面用 SLOTS：每个槽位自己声明三个颜色，光只负责选哪一个（见 env/cel.ts）：
 *   lit   —— 太阳直射到的地方
 *   shade —— 没被直射、但朝向窗和天空的面（室内大部分墙面、地板、家具顶面）
 *   deep  —— 没被直射、且背对窗和天空的面（天花板、南墙内侧、家具朝北的侧面）
 * 改颜色只改这里；任何一条关系被破坏，palette.test.ts 会失败。所有通道 ≤ 250。
 */
export type Cel = { lit: number; shade: number; deep: number };
const cel = (lit: number, shade: number, deep: number): Cel => ({ lit, shade, deep });

export const SLOTS = {
  wall: cel(0xfaecd0, 0xf1d5ac, 0xe2c092),
  ceiling: cel(0xfaedd4, 0xf3dab4, 0xe9cda2),
  floor: cel(0xf9cf8e, 0xd39662, 0xb47a48),
  /** 接触贴片：家具脚下那一圈更暗的地板。 */
  floorContact: cel(0xd39662, 0xb47a48, 0x9a6236),
  deck: cel(0xf6dcae, 0xd8ab78, 0xbc8c5a),
  /** 主色：墙裙、窗框、台面、桌椅、书架。中位色取自参考图的木头（#ca8447 一带）。 */
  woodHoney: cel(0xf7c683, 0xcf8e52, 0xa8642c),
  woodDark: cel(0xc98a4e, 0x9c5a24, 0x7a4216),
  woodWhite: cel(0xf8f1e2, 0xe9dfca, 0xd9cdb4),
  /** 窗帘和坐垫。 */
  fabricCream: cel(0xfaf0dc, 0xf4cf9c, 0xe4b47e),
  fabricSage: cel(0xc5d6a6, 0xa3bb86, 0x87a06e),
  fabricCoral: cel(0xf0a892, 0xd98c78, 0xc07664),
  leaf: cel(0xc2dc78, 0x86b85a, 0x5f9648),
  petalBlue: cel(0xc8dcf6, 0x9dbde8, 0x7fa2d6),
  petalWhite: cel(0xfaf8ec, 0xe8e4d0, 0xd0d0b8),
  ceramic: cel(0xfaf6ec, 0xe6dccb, 0xcdbfa8),
  terracotta: cel(0xdf9a72, 0xc47f5a, 0xa96a4a),
  brass: cel(0xf4cf6a, 0xd0a044, 0xa87a2c),
  paper: cel(0xf9f3e6, 0xebe2d0, 0xdbd0ba),
  bookBlue: cel(0xbcd4ea, 0x98b6d6, 0x7c9abc),
  bookRose: cel(0xf4c4c0, 0xdca29e, 0xc08682),
  cork: cel(0xdcb88a, 0xc4a074, 0xae8a62),
  /** 灯光参考球；参考方块的棋盘格贴图乘在它上面。 */
  refGrey: cel(0xb4b4b4, 0x8c8c8c, 0x767676),
  /** 占位物专用：不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: cel(0xd9cbf0, 0xc0b0e0, 0xa898cc),
  placeholderAvatar: cel(0xbcaae6, 0xa392d4, 0x8c7cc0),
} as const satisfies Record<string, Cel>;
export type SlotName = keyof typeof SLOTS;
export const isSlotName = (s: string): s is SlotName => Object.prototype.hasOwnProperty.call(SLOTS, s);
/** 用木纹变体的槽位（见 env/cel.ts 的 celFor）。 */
export const WOOD_SLOTS: ReadonlySet<SlotName> = new Set(["floor", "deck", "woodHoney", "woodDark"]);

/** 不受光的颜色：天、海、沙、云、灯泡、描边、界面元素。天、海、云、墨线取自参考图的实测值。 */
export const FLAT = {
  skyTop: 0x6cb5fa,
  skyHorizon: 0xbcdaf6,
  cloud: 0xf0ecea,
  cloudShade: 0xd8e0ee,
  seaFar: 0x4eb8ec,
  seaMid: 0x63cae7,
  seaNear: 0xa6d6e4,
  foam: 0xf6faf8,
  foamSoft: 0xd4f2f0,
  glint: 0xfaf6e0,
  sandDry: 0xf6e2b6,
  sandWet: 0xdcbf8e,
  /** 亮着的灯泡 / 灯罩内侧：GLB 里材质名 pal.glow 的零件用它，不受光。 */
  lampGlow: 0xfae8a8,
  outline: 0x5c300c,
  hoverRing: 0xfafafa,
} as const;

// ---- 以下是旧的 PALETTE（场景目前还在用），Task 3 切换到 SLOTS / FLAT 后删除 ----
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
