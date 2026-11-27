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
  woodHoney: cel(0xf7c683, 0xcf8e52, 0xb97434),
  /** 窗边台面（3 块长板）：颜色同 woodHoney，单独的槽位只为了有自己的板变体（env/cel.ts "counter"）。 */
  woodCounter: cel(0xf7c683, 0xcf8e52, 0xb97434),
  /** 墙裙底板（板条之间的竖向板）：颜色同 woodHoney，单独的槽位只为了有自己的竖向板变体（"wainscot"）。 */
  woodWainscot: cel(0xf7c683, 0xcf8e52, 0xb97434),
  /**
   * 长桌桌面（5 条通长的板；板变体见 env/cel.ts "tabletop"）。受光色同 woodHoney；背光两档比 woodHoney 亮一档（M2b 第 1 轮）：
   * 参考图里桌面是全画最亮的木头（亮度 214–224），原来与 woodHoney 同色时最暗的板只有 137，比周围的椅子和地板还暗。
   */
  woodTable: cel(0xf7c683, 0xdca36a, 0xc98a4e),
  woodDark: cel(0xc98a4e, 0x9c5a24, 0x7a4216),
  /** 窗边长台的背板：朝北，露出来的是 deep 带（参考图 2 在那里读到约 #b06521）。 */
  woodPanel: cel(0xd9a063, 0xbd7a3c, 0xa35e26),
  woodWhite: cel(0xf8f1e2, 0xe6dfd6, 0xd3ccc9),
  /** 窗帘和坐垫。 */
  fabricCream: cel(0xfaf0dc, 0xf4cf9c, 0xe4b47e),
  /** 白纱窗帘：背光透进来的柔光，是房间里最亮最软的东西（参考图 #fce2bd / #f3e8d9，亮度 229–233）。着色见 env/cel.ts 的 "sheer" 变体：背面来的光也算光。 */
  fabricSheer: cel(0xfaf2e0, 0xf7e2be, 0xefcb9c),
  /** 纱的褶谷：和 fabricSheer 完全一样的着色（纱变体、不投影、不描边），只是更深一档，给资产里的褶皱谷底用，让褶读得出来。 */
  fabricSheerFold: cel(0xf2d3a4, 0xe6bd88, 0xd9ab74),
  fabricSage: cel(0xc5d6a6, 0xa3bb86, 0x87a06e),
  fabricCoral: cel(0xf0a892, 0xd98c78, 0xc07664),
  /**
   * M2c：休息室和露台的布。linen = 奶油亚麻色（沙发、躺椅垫、伞面）：比 woodWhite 暖、比墙深一档、比 fabricCream 灰，
   * 所以靠着奶油色的墙（shade #f1d5ac）读得出来；seaCloth = 海青色的布（靠枕、懒人沙发、地毯、毛巾条纹、伞面）：近岸海水的浅青（FLAT.seaNear / seaGreen）往灰里收。
   * 珊瑚色的点缀用上面已有的 fabricCoral，不另加槽位。
   */
  linen: cel(0xf4e4c6, 0xe3c9a2, 0xcdae86),
  seaCloth: cel(0xa6d2d2, 0x82b4b8, 0x6898a0),
  /** 椰子树干（M2c 批次 B）：灰褐，比 woodDark 浅、偏灰。 */
  palmTrunk: cel(0xd8c0a0, 0xb49878, 0x94795c),
  /** 藤叶（窗外的藤架）：从室内看叶子永远是背光的，露出来的是 shade / deep，所以这两档也要亮——参考图里的叶子从橄榄色到半透明的黄（#92932d … #f5e98a）。绣球花的叶子也用 leaf。 */
  leafLight: cel(0xf2f0a6, 0xdfe48a, 0xc8d870),
  leaf: cel(0xdcea96, 0xc2dc78, 0xa4c860),
  leafOlive: cel(0xbfd070, 0x9cb850, 0x82a040),
  /** 藤条（细茎）：橄榄褐，比叶子暗、偏棕，叶子才从茎上读出来。 */
  vineStem: cel(0xb8a860, 0x9a8a4a, 0x7c6e3a),
  petalBlue: cel(0xc8dcf6, 0x9dbde8, 0x8fb0e0),
  petalWhite: cel(0xfaf8ec, 0xf3f0e2, 0xe6e2d0),
  /** 藤上的紫藤花串（参考图 1 窗上的淡紫色花）：冷色，给下一批的花用。 */
  petalLilac: cel(0xe6dcf8, 0xcdbff0, 0xb4a4e0),
  ceramic: cel(0xfaf6ec, 0xf2ebdc, 0xece4d3),
  terracotta: cel(0xdf9a72, 0xc47f5a, 0xa96a4a),
  brass: cel(0xf4cf6a, 0xd0a044, 0xa87a2c),
  paper: cel(0xf9f3e6, 0xebe2d0, 0xdbd0ba),
  bookBlue: cel(0xbcd4ea, 0x8aa4c2, 0x7c9abc),
  bookRose: cel(0xf4c4c0, 0xdca29e, 0xc08682),
  /**
   * 书脊的另外三种颜色（已有 bookBlue、bookRose；奶油色用 fabricCream，鼠尾草绿用 fabricSage）。
   * 书在书架里永远背光（北墙晒不到），露出来的是 shade / deep 两带，所以这两带要够亮、彼此分得开（palette.test.ts：六种书脊色的 shade 两两至少差 28 级、亮度 150–215）。
   * M2b 第 1 轮：bookBlue.shade #98b6d6 → #8aa4c2、bookTeal.shade #86b8ae → #9bb8a4（更灰；青绿偏向鼠尾草）——书架上蓝和青绿读成糖果色。
   * bookWine 的计划起点值是 #d9a09a / #bd7f7c / #a26866：shade 亮度只有 140（< 150），提亮后又和 bookRose 只差 22 级，所以提亮的同时把蓝通道压低（偏砖红）。
   */
  bookOchre: cel(0xeec98a, 0xd8ac66, 0xbe9150),
  bookTeal: cel(0xa9d3c8, 0x9bb8a4, 0x6c9c94),
  bookWine: cel(0xe4a698, 0xce8c80, 0xb2746a),
  cork: cel(0xdcb88a, 0xc4a074, 0xae8a62),
  /** 灯光参考球；参考方块的棋盘格贴图乘在它上面。 */
  refGrey: cel(0xb4b4b4, 0x8c8c8c, 0x767676),
  /** 占位物专用：不属于最终色板的淡紫色，一眼看得出是临时的。 */
  placeholder: cel(0xd9cbf0, 0xc0b0e0, 0xa898cc),
  placeholderAvatar: cel(0xbcaae6, 0xa392d4, 0x8c7cc0),
  /**
   * M3：小人的默认配色（身体网格按顶点色分区，运行时每个区域取一个槽位：src/avatar/regions.ts）。加在最后：不改变前面各槽位材质的创建先后。
   * skin = 暖的浅肤色，背光两档往桃色走（G 降得比 R 快），不往灰里收。
   * M3 批次 A：shade #f2bea0 → #f0c0a6、deep #e2a68c → #e0a792（下巴下那条背光带远看像红围脖：往肤色本身收一点——少一点红、多一点蓝，饱和度 34 % → 31 %）。
   * 能收的只有这么多：palette.test.ts 要求上衣在背光两档比皮肤亮 ≥ 24 级（皮肤不能再亮）、皮肤和腮红同一档的 R 相差 ≤ 2（R 不能再降）。
   * clothCream = 默认的奶油色上衣。没有复用 fabricCream / linen：它们的 shade（#f4cf9c / #e3c9a2）和 skin.shade 的亮度只差 12 / 5 级，
   * 袖口和手臂会糊成一片；这里背光两档更亮、更黄白，比皮肤亮 25 级（palette.test.ts 的 M3 一节）。
   * clothMist = 默认的雾蓝色长裤：从 bookBlue 往灰里收、压暗一档。鞋用现有的 woodWhite，不另加槽位。
   * hairBrown = 默认的暖棕色头发：和 woodDark 差不多深，但没那么橙（小人常站在蜂蜜色的木头前面）；背光两档不压得太暗——玩家多半从背后看它，后脑勺不能是一团黑。
   * faceInk = 眼睛和嘴的墨色（描边色 FLAT.outline 提亮到"不是死黑"的下限以上）；blush = 腮红：每一档都是同一档的 skin 往粉里偏一点。
   */
  skin: cel(0xfadec4, 0xf0c0a6, 0xe0a792),
  clothCream: cel(0xfaf3e2, 0xf3dfba, 0xe4c79c),
  clothMist: cel(0xacc2da, 0x869cba, 0x7086a6),
  hairBrown: cel(0xb87a48, 0x965c34, 0x7c4828),
  faceInk: cel(0x6c4226, 0x643c22, 0x5c361e),
  blush: cel(0xfaccba, 0xf2ac98, 0xe29684),
} as const satisfies Record<string, Cel>;
export type SlotName = keyof typeof SLOTS;
export const isSlotName = (s: string): s is SlotName => Object.prototype.hasOwnProperty.call(SLOTS, s);
/** 用木纹变体的槽位（见 env/cel.ts 的 celFor）。 */
export const WOOD_SLOTS: ReadonlySet<SlotName> = new Set(["floor", "deck", "woodHoney", "woodCounter", "woodWainscot", "woodTable", "woodDark", "woodPanel"]);

/**
 * 半透明槽位（窗帘纱）：celFor 给它们 "sheer" 着色变体。
 * 它们不投影（阴影通道渲染背面带正偏移，被背光照亮的薄布会给自己投上影）、也不进描边外壳（参考图的窗帘没有墨线）。
 */
export const SHEER_SLOTS: ReadonlySet<SlotName> = new Set(["fabricSheer", "fabricSheerFold"]);
export const NO_CAST_SLOTS: ReadonlySet<SlotName> = SHEER_SLOTS;
export const NO_OUTLINE_SLOTS: ReadonlySet<SlotName> = SHEER_SLOTS;

/** 不受光的颜色：天、海、沙、云、灯泡、描边、界面元素。天、海、云、墨线取自参考图的实测值。 */
export const FLAT = {
  skyTop: 0x6cb5fa,
  skyHorizon: 0xbcdaf6,
  cloud: 0xfaf7f2,
  /** 云内的冷白：暖白（cloud）和蓝灰（cloudShade）之间的过渡色。 */
  cloudCool: 0xdddcf0,
  /** 云内的蓝灰阴影：参考图 2 的云影实测约 #b8d7fa；第 3 轮评审后提亮到 #cfdcf2（云批次靠它：蓝灰影更浅更柔，不糊成一块）。 */
  cloudShade: 0xcfdcf2,
  /** 云身里的蓝灰色块（每朵 2–3 块，在瓣的下方和瓣与瓣之间）：参考图 2 的云里那种冷灰蓝（约 #bdd3f4；取 #bacef0，比最浅的天空色拉开一点，免得读成云上的洞），比 cloudShade 再深一档。 */
  cloudShape: 0xbacef0,
  seaFar: 0x4eb8ec,
  /** 地平线下 0–1.5° 的暗带和远海的深色条带往这个蓝混（参考图 2 地平线下那一条深蓝）。 */
  seaDeep: 0x3fa6e6,
  seaMid: 0x63cae7,
  seaNear: 0xa6d6e4,
  /** 离岸 3–15 m 的浅水往这个青绿混（参考图 2 浪头升起处的绿松石色）。 */
  seaGreen: 0x56ccc7,
  /** 每道浪峰紧靠海一侧的深色一笔（偏青绿，不是紫蓝）。 */
  seaStroke: 0x3fb4d8,
  foam: 0xf6faf8,
  foamSoft: 0xd4f2f0,
  glint: 0xfaf6e0,
  sandDry: 0xf6e2b6,
  sandWet: 0xdcbf8e,
  /** 亮着的灯泡 / 灯罩内侧：GLB 里材质名 pal.glow 的零件用它，不受光。 */
  lampGlow: 0xfae8a8,
  /** 灯罩下沿的颜色：发光的灯罩从上沿的 lampGlow 往下很轻地过渡到它（略深、略橙；水彩层，world/batch.ts 的 glowMaterial）。 */
  lampGlowLow: 0xf6d898,
  /** 台灯在台面上投下的暖光圈（contact.ts 的 lampPools）：不受光、不投影的一块圆盘。 */
  lampPool: 0xfae6b4,
  outline: 0x5c300c,
  hoverRing: 0xfafafa,
  /** 海鸥（env/gulls.ts，M2c 批次 B）：身和翼的暖白、翼尖的蓝灰（比云影 cloudShape 深，落在白云前面时靠它读出来）。不受光。 */
  gull: 0xf8f6ee,
  gullTip: 0x8c98ac,
} as const;

/**
 * 暖色半影（第 6 轮验收）：地板 / 露台板 / 台面上，阴影边缘从受光色到背光色的过渡不走两色的算术中点，而是经过一个更饱和、偏橙的暖色（参考图里光斑的边是暖橙的）。
 * 由槽位的 lit / shade 推出（槽位自己的颜色一改它就跟着走）：取两色的中点，饱和度 ×1.1、明度 ×1.035，色相向橙色（30°）靠 20 %；地板读到约 #eeb070。所有通道 ≤ 250。
 * 只有 env/cel.ts 的 planks / counter / tabletop 变体读它（着色见那里的 CEL_FSOFT）。
 */
export const PENUMBRA_SLOTS = ["floor", "deck", "woodCounter", "woodTable"] as const satisfies readonly SlotName[];
export type PenumbraSlot = (typeof PENUMBRA_SLOTS)[number];
function penumbraOf(c: Cel): number {
  const ch = (h: number, s: number) => (h >> s) & 255;
  const mid = [16, 8, 0].map((s) => (ch(c.lit, s) + ch(c.shade, s)) / 2);
  const mx = Math.max(...mid);
  const mn = Math.min(...mid);
  const [r, g, b] = mid as [number, number, number];
  let hue = mx === mn ? 0 : mx === r ? ((g - b) / (mx - mn) + 6) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  hue *= 60;
  hue += (30 - hue) * 0.2;
  const s = Math.min(1, (mx === 0 ? 0 : (mx - mn) / mx) * 1.1);
  const v = Math.min(250 / 255, (mx / 255) * 1.035);
  const f = (n: number) => {
    const k = (n + hue / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return (f(5) << 16) | (f(3) << 8) | f(1);
}
export const PENUMBRA: Readonly<Record<PenumbraSlot, number>> = {
  floor: penumbraOf(SLOTS.floor),
  deck: penumbraOf(SLOTS.deck),
  woodCounter: penumbraOf(SLOTS.woodCounter),
  woodTable: penumbraOf(SLOTS.woodCounter), // 桌面的受光色与台面相同，暖半影也用同一个值
};

/**
 * M3 批次 C：小人的换色色板（规格 5.2："颜色只能从调好的色板里选"）。每个颜色两带（受光 / 背光；小人的材质不用 deep，见 avatar/material.ts）。
 * 放在这里（颜色只在一处），src/avatar/looks.ts 按索引引用；不是 SLOTS 的一部分（不进 Blender 的 palette.json，也不建场景材质）。
 * 每组的第 0 个 = 默认外观（短棕发、奶油上衣、雾蓝长裤），和 SLOTS 里批次 A 的那几个槽位同值。
 * 取色的办法：从场景已有的布料 / 书脊色出发（seaCloth、fabricCoral、fabricSage、bookBlue、bookRose、bookOchre、petalLilac…），饱和度留在同一个量级
 * （HSV 饱和度：上衣 ≤ 0.43、裤子 ≤ 0.40、发色 ≤ 0.62——木头色系的棕本来就饱和），背光那一带比受光暗 25–45 级、色相不变。palette.test.ts 的"M3 批次 C"一节核对。
 *   hair   棕、黑（暖的深灰棕，不是死黑）、栗红、亚麻金、灰蓝、粉。
 *   skin   4 档，从浅到深，全部偏暖（R > G > B）；每档带自己的腮红（同一带的肤色往粉里偏一点：深肤色上用浅肤色的腮红会是两块白斑）。
 *   top    奶油、珊瑚、鼠尾草绿、海青、天蓝、玫瑰粉、赭黄、淡紫。
 *   bottom 雾蓝、牛仔蓝（深一档）、沙色、灰绿、可可棕、暖灰。
 */
export type Tone2 = { lit: number; shade: number };
const two = (lit: number, shade: number): Tone2 => ({ lit, shade });
export const AVATAR_PALETTE = {
  hair: [two(0xb87a48, 0x965c34), two(0x6a5650, 0x52423e), two(0xb05846, 0x8e4234), two(0xecd088, 0xd4b266), two(0xa4b8ca, 0x8498b0), two(0xecacb8, 0xd48ea0)],
  skin: [
    { ...two(0xfadec4, 0xf0c0a6), blush: two(0xfaccba, 0xf2ac98) },
    { ...two(0xf4cfaa, 0xe6b08c), blush: two(0xf4bca4, 0xe89c84) },
    { ...two(0xe0b08a, 0xcc946e), blush: two(0xe49e84, 0xd08268) },
    { ...two(0xc69270, 0xae7a5a), blush: two(0xce8470, 0xb66c58) },
  ],
  top: [two(0xfaf3e2, 0xf3dfba), two(0xf0a892, 0xd98c78), two(0xc5d6a6, 0xa3bb86), two(0xa6d2d2, 0x82b4b8), two(0xbcd4ea, 0x8aa4c2), two(0xf4c4c0, 0xdca29e), two(0xeec98a, 0xd8ac66), two(0xe6dcf8, 0xcdbff0)],
  bottom: [two(0xacc2da, 0x869cba), two(0x8ea6c6, 0x6e86a8), two(0xe8d6b2, 0xd0b88e), two(0xb6c4a4, 0x96a686), two(0xba9474, 0x9c7656), two(0xa89e98, 0x8a807c)],
  /** 鞋固定白色（= woodWhite 的两带）。 */
  shoes: two(0xf8f1e2, 0xe6dfd6),
} as const;

/**
 * M4 批次 D：分享墙的便利贴（规格 6.4）。notes 的 5 个颜色按存档里的颜色索引（0..4）取：柔和的黄、粉、薄荷、天蓝、杏色。
 * 3D 墙上的贴片（world/wallNotes.ts，不受光的平涂）和 2D 便利贴面板（ui/WallPanel.tsx）都从这里取，颜色只在一处。
 * 贴片挂在休息室东墙的软木板上，那面墙常年背光（墙的 shade 带 #f1d5ac）：颜色定在和背光的墙差不多亮，不会在墙上发光。
 * ink = 贴片上几道"字迹"横线往这个暖棕混（混 35 %，每张的线跟着纸色走）；pins = 图钉（珊瑚、海青轮流）。所有通道 ≤ 250。
 */
export const NOTE_PALETTE = {
  notes: [0xf6e29e, 0xf3c6c4, 0xc6e3c6, 0xbfd9ee, 0xf5cc9e],
  ink: 0x8a6a4e,
  pins: [0xe0806a, 0x3f918e],
} as const;
