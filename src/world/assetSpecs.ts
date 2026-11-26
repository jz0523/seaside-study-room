import { BAR_DECOR_MAX, CHAIR_WINDSOR_TOP, DIMS, SHELF, TERRACE, WALL_SHELF } from "../layout";

export type AssetId =
  | "chair_spindle_low"
  | "counter_window"
  | "lamp_brass"
  | "vase_hydrangea"
  | "book_stack"
  | "curtain_l"
  | "curtain_r"
  // M2b：图书馆的家具
  | "chair_windsor"
  | "table_long"
  | "armchair_reading"
  | "side_table_round"
  // M2b：书架和书架上的东西
  | "bookshelf_bay"
  | "book_row_a"
  | "book_row_b"
  | "book_row_c"
  | "book_row_d"
  | "book_row_e"
  | "book_row_f"
  | "ladder_library"
  | "sconce_wall"
  | "picture_frame"
  | "book_open"
  | "plant_trailing"
  | "plant_monstera"
  // M2c 批次 A：休息室
  | "sofa_two"
  | "beanbag"
  | "stool_bar"
  | "bar_counter"
  | "tea_counter"
  | "tea_set"
  | "tea_cup"
  | "snack_plate"
  | "shelf_wall"
  | "coffee_table"
  | "rug_lounge"
  | "lamp_floor"
  // M2c 批次 B：露台与室外
  | "lounger_deck"
  | "table_patio"
  | "parasol"
  | "planter_hydrangea"
  | "palm_tree"
  | "sailboat"
  // M3 第一步：小人底模的两个候选和一件临时头发（不进默认场景；只在排排站和 ?avatar=a / b 的机位里）
  | "avatar_a"
  | "avatar_b"
  | "hair_short";
export type AssetSpec = {
  /** 预期外形尺寸（米，glTF 坐标：x 宽、y 高、z 深），每项允许 ±tol。null = 不检查该项。 */
  size: [number | null, number | null, number | null];
  tol: number;
  maxTriangles: number;
  /** 座面高（有座位的资产）。 */
  seatY?: number;
  /** 最高点不得超过它。 */
  maxHeight?: number;
  /**
   * 原点在哪。缺省 "floor"：占地中心的地面上（包围盒最低点 = 0，x / z 居中）。
   * "pot"：花盆（零件 <id>_pot）底面的中心——叶和藤可以伸到别处、垂到盆底以下；
   * "wall"：背板（零件 <id>_plate）中心的安装平面上（壁灯：摆放的 y 是背板中心的高度，z 是它贴的那个面）；
   * "base"：树脚（零件 <id>_base）底面的中心——椰子树的树干是斜的、树冠偏在一边，包围盒不以树脚居中（检查同 "pot"）。
   * "worn"：戴在小人头上的东西（头发）：原点 = 戴着它的小人（候选 A）的原点，也就是两脚之间的地面；它自己悬在头的高度上，
   * 不落地、也不必以原点居中（刘海甩向一侧）。资产门改查它整个在头的范围里（world/assets.test.ts）。
   */
  origin?: "floor" | "pot" | "wall" | "base" | "worn";
  /**
   * 踩在脚下的东西（地毯）：不进拾取索引（world/pick.ts）——点它等于点它下面的地板，可以走上去；也不垫接触贴片。
   */
  underfoot?: boolean;
  /**
   * 头顶的东西（阳伞的伞面、椰子树的树冠；落地的只有一根杆 / 树干）：不进拾取索引——点它等于点它后面的东西（伞下的躺椅、露台的地板）。
   * 不这样的话，从高处看露台时伞面挡在躺椅和地板前面：点伞面要么坐到伞下的躺椅上，要么什么都不发生。接触贴片照常（按着地的零件）。
   */
  overhead?: boolean;
};

/** 一排书：宽 ≤ SHELF.row.width、深 ≤ SHELF.row.depth（资产门核对）、最高的书 ≤ 0.34（层间净高 0.445）。a–d 整排，e–f 半排（另一半留给摆件）。 */
const BOOK_ROW: AssetSpec = { size: [null, null, null], tol: 0, maxTriangles: 400, maxHeight: 0.34 };

export const ASSET_SPECS: Record<AssetId, AssetSpec> = {
  // 三角面预算 1400 → 1800：每条腿一个车削珠节（4 × ~110）、椅背顶梁两端的圆耳（2 × 320）
  chair_spindle_low: { size: [0.42, null, 0.42], tol: 0.04, maxTriangles: 1800, seatY: DIMS.seatHeight, maxHeight: DIMS.tableHeight },
  // 宽和深在资产门里用布局的 counter-window 障碍物矩形核对；这里只管高度
  // 三角面预算 2600 → 3000：深色压条 + 40 条板缝压条（每条 12 面）
  counter_window: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 3000 },
  // 发光灯罩半径 0.16 + 黄铜圈 0.172；总高 0.48（含顶上的小帽）
  // 三角面预算 1100 → 1300：灯罩 20 → 32 段（8 条浅棱）
  lamp_brass: { size: [0.34, 0.48, 0.34], tol: 0.04, maxTriangles: 1300 },
  // 三个花头（核心球 + 轮廓球 + 26 朵 16 面的四瓣小花）+ 六片大叶：三角面预算 3000（实测 2864：第 4 轮瓶身 28 段 × 9 环的平滑旋转体）；花头散开 0.36 宽、0.23 深，总高 0.50
  vase_hydrangea: { size: [0.35, 0.49, 0.22], tol: 0.04, maxTriangles: 3000 },
  book_stack: { size: [0.24, null, 0.18], tol: 0.03, maxTriangles: 300, maxHeight: 0.16 },
  // 窗帘从窗帘杆（3.08）垂到墙裙压条上方（0.76）；x 方向最多伸进窗洞 0.30
  // 宽 0.665、高 2.32（下摆落在 y = 0，杆在 2.32）、深 0.113（褶 + 系带）（含圆角；窗洞里最多 0.30，其余在窗间墙一侧）；褶 + 系带 + 挂钩：三角面预算 1800 → 5500 → 2510（第 3 轮第 2 版：24 列 × 20 行的光滑网格，实测 2280，预算 = 实测 + 10 %）
  curtain_l: { size: [0.665, 2.32, 0.115], tol: 0.02, maxTriangles: 2510 },
  curtain_r: { size: [0.665, 2.32, 0.115], tol: 0.02, maxTriangles: 2510 },
  // ── M2b：三角面上限 = 计划 0.5 节的表（预算，不是"实测 + 10 %"）──
  // 长桌椅：坐垫顶 = DIMS.seatHeight；椅背顶 ≤ CHAIR_WINDSOR_TOP（0.86）——对面座位看海的视线从它上面过（layout 的看海规则）
  chair_windsor: { size: [0.46, null, 0.46], tol: 0.04, maxTriangles: 1600, seatY: DIMS.seatHeight, maxHeight: CHAIR_WINDSOR_TOP },
  // 宽和深在资产门里用布局的 table-a 矩形核对（table-b 同尺寸）
  table_long: { size: [null, DIMS.tableHeight, null], tol: 0.005, maxTriangles: 1800 },
  armchair_reading: { size: [0.72, null, 0.74], tol: 0.05, maxTriangles: 1500, seatY: DIMS.seatHeight, maxHeight: 0.86 },
  // 布局里 side-table 是 0.6 × 0.6、高 0.5
  side_table_round: { size: [0.6, 0.5, 0.6], tol: 0.01, maxTriangles: 700 },
  // 一跨书架：宽 = SHELF.bay，深 = SHELF.depth，高 = SHELF.height；层板顶面高度 = SHELF.levels（资产门逐层核对）
  bookshelf_bay: { size: [SHELF.bay, SHELF.height, SHELF.depth], tol: 0.005, maxTriangles: 900 },
  book_row_a: BOOK_ROW,
  book_row_b: BOOK_ROW,
  book_row_c: BOOK_ROW,
  book_row_d: BOOK_ROW,
  book_row_e: BOOK_ROW,
  book_row_f: BOOK_ROW,
  // 占地 = 布局的 ladder 矩形（0.5 × 0.6，资产门核对），高 2.6；梯顶靠向 −Z（北墙）
  ladder_library: { size: [0.5, 2.6, 0.6], tol: 0.05, maxTriangles: 700 },
  // 高 > 0.25：world/decor.test.ts 的看海规则把它算作"高的摆件"。深 0.235 里有 4 cm 在安装平面后面（立板正面比书架的正面平面退进 2 cm，再埋进立板 2 cm）
  sconce_wall: { size: [0.16, 0.3, 0.2], tol: 0.04, maxTriangles: 400, origin: "wall" },
  picture_frame: { size: [0.3, 0.26, 0.06], tol: 0.03, maxTriangles: 120 },
  book_open: { size: [0.34, null, 0.24], tol: 0.03, maxTriangles: 200, maxHeight: 0.06 },
  // 垂下来的藤在 +Z 一侧（朝房间），伸到盆底以下 0.3–0.6 m
  plant_trailing: { size: [0.4, null, 0.3], tol: 0.08, maxTriangles: 900, origin: "pot" },
  // 龟背竹（Blender 脚本做的；计划 0.5 节的表里写的是 Tripo / 6000 面）：总高 1.25；占地 ≤ 0.9 × 0.9、叶子伸出布局矩形不超过 0.25 m（资产门核对）
  plant_monstera: { size: [null, 1.25, null], tol: 0.05, maxTriangles: 3000, origin: "pot" },
  // ── M2c 批次 A：休息室。三角面上限 = 计划的表；台面类的宽 / 深 / 高另在资产门里用布局的障碍物矩形核对 ──
  // 占地 = 布局的 sofa-a（sofa-b 是同一件转 90°）；两块坐垫的顶面 = 沙发座位的座高 0.38（cushion / cushionR）；靠背顶 ≤ 0.75（布局里障碍物的高度）
  sofa_two: { size: [2.0, 0.75, 0.9], tol: 0.03, maxTriangles: 2000, seatY: 0.38, maxHeight: 0.75 },
  // 坐出来的窝在原点正上方、高 0.25（资产门核对）；一个零件，没有 cushion，所以不写 seatY
  beanbag: { size: [0.9, 0.6, 0.9], tol: 0.02, maxTriangles: 700 },
  // 坐垫顶 = 0.62 也是整件的最高点（没有靠背，所以不写 seatY：通用检查要求最高的零件在 −Z）
  stool_bar: { size: [0.38, 0.62, 0.38], tol: 0.02, maxTriangles: 800 },
  bar_counter: { size: [2.7, 0.95, 0.35], tol: 0.005, maxTriangles: 700 },
  tea_counter: { size: [3.0, 0.9, 0.6], tol: 0.005, maxTriangles: 1400 },
  tea_set: { size: [0.42, 0.2, 0.3], tol: 0.02, maxTriangles: 900 },
  // 吧台上也摆一只：不许高过 BAR_DECOR_MAX（看海规则）
  tea_cup: { size: [0.12, null, 0.12], tol: 0.01, maxTriangles: 160, maxHeight: BAR_DECOR_MAX },
  snack_plate: { size: [0.26, 0.12, 0.26], tol: 0.015, maxTriangles: 400 },
  // 原点在墙面上、背板（埋在墙里的挂板）中心；板顶比原点高 WALL_SHELF.rise，从墙面挑出 WALL_SHELF.depth（深 0.227 里有 2.7 cm 在墙里）
  shelf_wall: { size: [1.6, 2 * WALL_SHELF.rise, WALL_SHELF.depth + 0.02], tol: 0.02, maxTriangles: 200, origin: "wall" },
  coffee_table: { size: [1.0, 0.4, 0.55], tol: 0.005, maxTriangles: 500 },
  rug_lounge: { size: [3.4, 0.02, 2.0], tol: 0.002, maxTriangles: 300, underfoot: true },
  lamp_floor: { size: [0.4, 1.6, 0.4], tol: 0.02, maxTriangles: 600 },
  // ── M2c 批次 B：露台与室外。三角面上限 = 计划的表 ──
  // 占地 = 布局的 lounger-1（0.7 × 1.9，三张同尺寸）以内；坐段垫子（cushion）的顶面 = 躺椅座位的座高 0.30；靠背在 −Z（头朝北、脚朝海）；
  // 最高点 ≤ TERRACE.loungerTop：休息室的 bean-2 正前方就是 2 号躺椅（看海规则）
  lounger_deck: { size: [0.7, null, 1.9], tol: 0.03, maxTriangles: 1300, seatY: 0.3, maxHeight: TERRACE.loungerTop },
  // 直径和高在资产门里用布局的 patio-table 核对；没有中柱（阳伞的杆从桌心穿过）
  table_patio: { size: [0.5, 0.45, 0.5], tol: 0.005, maxTriangles: 400 },
  // 伞面直径 = 2 × TERRACE.parasol.radius；杆的直径和伞面下沿在资产门里核对（看海规则的"细杆 / 头顶的东西"例外靠它们）
  parasol: { size: [2 * TERRACE.parasol.radius, 2.45, 2 * TERRACE.parasol.radius], tol: 0.02, maxTriangles: 900, overhead: true },
  // 占地 = 布局的 planter 矩形（0.5 × 0.5）；最高点 ≤ TERRACE.planterTop（3 号吧台凳的正前方）
  planter_hydrangea: { size: [0.5, null, 0.5], tol: 0.01, maxTriangles: 1600, maxHeight: TERRACE.planterTop },
  // 原点在树脚（base）底面的中心；树干顶向 +X 偏约 0.8 m，树冠的包围盒不以原点居中（宽和深不查，资产门另查树干和叶子各在哪）
  palm_tree: { size: [null, 5.1, null], tol: 0.2, maxTriangles: 2600, origin: "base", overhead: true },
  // 小帆船：不摆进静态批次（src/env/boat.ts 单独成一个网格）；船头朝 +Z，原点在船底中心
  sailboat: { size: [1.6, 6.5, 5.0], tol: 0.05, maxTriangles: 500 },
  // ── M3 第一步：小人底模对比（规格第 5.1 节）。总高 = DIMS.avatarHeight，原点在两脚之间的地面上，面朝 +Z，A-pose；≤ 5 000 三角面（脸上的小片算在内）──
  // 头高（a 0.56、b 0.47：layout.ts 的 AVATAR_BASE）在资产门里用清单的 head 核对
  avatar_a: { size: [null, DIMS.avatarHeight, null], tol: 0.02, maxTriangles: 5000 },
  avatar_b: { size: [null, DIMS.avatarHeight, null], tol: 0.02, maxTriangles: 5000 },
  // 临时的默认短发：按候选 A 的头建模，戴到 B 上时绕头顶等比缩小（src/avatar/base.ts）
  hair_short: { size: [null, null, null], tol: 0, maxTriangles: 800, origin: "worn" },
};
