// 场景唯一数据源。坐标：x 向东，z 向南（朝海），y 向上，单位米。
// yaw 的前方向量是 (sin yaw, cos yaw)；yaw = 0 面朝 +z（朝海）。

export type Vec2 = { x: number; z: number };
export type Rect = { x0: number; z0: number; x1: number; z1: number };
export type RoomId = "library" | "lounge" | "terrace";
export type Room = { id: RoomId; rect: Rect; ceiling: number | null };
/** from / to 是沿墙走向的绝对坐标（axis 为 "x" 时是 x 坐标，为 "z" 时是 z 坐标）。 */
export type Opening = { kind: "door" | "window"; from: number; to: number; sill: number; head: number };
/**
 * axis "x"：墙沿 x 方向延伸，位于 z = at；axis "z"：墙沿 z 方向延伸，位于 x = at。
 * 墙按中心线到中心线定义，厚度为 DIMS.wallThickness，以 at 为中心；使用方不在拐角处额外延长。
 */
export type Wall = {
  id: string;
  axis: "x" | "z";
  at: number;
  from: number;
  to: number;
  height: number;
  openings: Opening[];
  /** 饰面：plaster（灰泥，默认）或 rail（白漆木栏杆）。外壳按饰面把墙合并成不同的网格。 */
  finish?: "plaster" | "rail";
};
export type ObstacleKind = "table" | "counter" | "shelf" | "sofa" | "lounger" | "planter";
export type Obstacle = { id: string; kind: ObstacleKind; rect: Rect; height: number };
/** 座位所在的家具类型。拾取半径、要不要单独画椅子、悬停圈放哪，都按它查（见 world/fixtures.ts）。 */
export type Fixture = "chair" | "chairLow" | "armchair" | "stool" | "bean" | "sofa" | "lounger";
export type Seat = {
  id: string;
  kind: "study" | "rest";
  group: string;
  fixture: Fixture;
  pos: Vec2;
  yaw: number;
  /** 入座前站立的可行走点，也是起身后回到的点。 */
  approach: Vec2;
  seatHeight: number;
};
export type Spot = { id: "tea" | "wall"; stand: Vec2; yaw: number };
/** 摆件（灯、花瓶、书、窗帘）：y 是底面高度。asset 在布局层只是字符串（布局不依赖内容层），摆放时由 world/placements.ts 按 ASSET_SPECS 校验。 */
export type Decor = { id: string; asset: string; pos: Vec2; y: number; yaw: number };
export type Layout = {
  rooms: Room[];
  walls: Wall[];
  obstacles: Obstacle[];
  seats: Seat[];
  spots: Spot[];
  decor: Decor[];
  spawn: { pos: Vec2; yaw: number };
};

export const DIMS = {
  wallThickness: 0.2,
  playerRadius: 0.25,
  avatarHeight: 1.4,
  eyeStand: 1.25,
  /** 入座时眼睛高度 = 座面高度 + 这个值 */
  eyeSeatOffset: 0.62,
  seatHeight: 0.4,
  tableHeight: 0.66,
  /** 天花板板的厚度（m）：板从 room.ceiling 向上延伸这么多。外壳网格、shellSolidAt 和阴影包围盒共用。 */
  ceilingSlab: 0.2,
} as const;

/**
 * M3 小人底模的两个候选（blender/build_avatar.py 读它，资产门核对）：总高都是 DIMS.avatarHeight，头顶都在 (0, avatarHeight, 0)。
 * headHeight = 下巴到头顶：a 是 2.5 头身，b 是 3 头身。hairHead = 临时头发 hair_short 建模时用的头高（= a 的）：
 * 戴到别的头上时绕头顶按头高等比缩放（src/avatar/base.ts）。底模选定之后，落选的那一个从这里删掉。
 */
export const AVATAR_BASE = { a: { headHeight: 0.56 }, b: { headHeight: 0.47 }, hairHead: 0.56 } as const;

/** 室外地形（只有 z 方向的剖面）：建筑周围一圈平的沙地，往南是匀坡，坡到 floorMin 为止。 */
export const SHORE = {
  /** 平沙地的高度（略低于室内地面）。 */
  apronY: -0.03,
  /** 从这里往南开始下坡。南墙在 z = 10。 */
  apronZ: 10.6,
  /** 每米下降多少。 */
  slope: 0.045,
  /** 静水时水线所在的 z（沙与海的分界），离南墙 4 m。 */
  shorelineZ: 14,
  /** 海床最深处。 */
  floorMin: -3,
  /** 沙滩和海在 x 方向的中心（建筑 x 范围的中点）。 */
  centerX: 11.5,
} as const;

/**
 * 自习室南窗外的藤架（world/vines.ts）：木梁、向南挑出多深、叶片大小与覆盖率、垂下的藤条。
 *
 * 两条几何约束决定这些数（推导见 world/vines.test.ts 与任务报告）：
 * 1. 叶影落点：太阳高度角 32°、方位角 25°，阳光每往北 1 m 下降 K = tan32° / cos25° ≈ 0.69 m，所以高度 h、位置 z 处的东西遮住地面 z − h / 0.69 一带
 *    （即影子向北偏 1.45·h）；阳光还向西漂 0.68·h。窗洞光斑在 z 5.75–8.88（窗楣 3.0、窗台 0.7）。
 *    藤架叶层在 y ≈ 3.2–3.35、z 10.5–11.6，影落在光斑北侧三分之一（z 5.75–6.80）：所以藤架挑出 1.5 m、叶子从离墙 0.44 m 起铺。
 *    第 2 轮评审要求叶影也落在光斑南半边（z 7.3–8.9）和窗边台面（z 9.25–9.84、y 0.66）上：这要 z 10.4–11.4、y 1.4–2.0 的叶子
 *    （台面：z_叶 − 1.45·(y − 0.66) ∈ [9.25, 9.84]）。所以长藤条挂在第 3、4 根横条上（离墙 1.0 / 1.48 m），垂到 strandMinY；
 *    东侧的长藤条挂在窗洞东缘以外（叶影向西漂 0.68·y ≈ 1.2 m，台面光斑的东端要靠窗洞以东的叶子遮）。
 * 2. 看海不被挡：海面和地平线在眼高或眼高以下，所以从入座 / 站立眼点以俯仰 −20°…+4°（海、地平线、往上 4° 的天空）看出去，
 *    不许碰任何叶子、藤条和木梁。+4° 以上是天空，风格参考图正是让藤叶垂在窗顶那一带。离眼点 6 m 的长桌座位 +4° 视线在窗外 z ≈ 11 处
 *    比眼高高约 0.45 m（眼高约 1.07 m），站在出生点（离南墙 2.6 m、眼高 1.25 m）约高 0.2 m，所以窗外任何叶子的最低点 ≥ strandMinY = 1.65。
 */
export const VINES = {
  /** 藤架顶面（横条上沿）的高度；窗楣在 3.0，托臂底（y − 0.10）高于窗楣。 */
  y: 3.16,
  /** 从南墙外皮向南挑出多少（m）。 */
  depth: 1.5,
  /** 每平方米藤架上的叶片数（只算铺在藤架上的，不含垂下的藤条）。其中 trellisClump 成的叶子聚成团，其余均匀撒开。 */
  density: 68,
  /** 叶片的长、宽、厚（m，全长，缩放 1 时）。厚度 ≥ 2 cm：阴影规则要求投影体是有厚度的封闭体。叶片是三裂的常春藤形（尖头朝 +x）。 */
  leaf: [0.16, 0.13, 0.026],
  /**
   * 阴影通道里每片叶子绕自己的中心缩到这个比例（可见的叶子仍是全尺寸）：第 3 轮评审——近处成团的叶子的影子会糊成 0.5–1 m 的大斑，
   * 参考图 1 的地板是许多 5–15 cm 的叶形小光斑。缩小后叶子之间漏光。见 world/vines.ts 的 leafShadowMaterial。
   */
  shadowScale: 0.75,
  /** 铺在藤架上的叶片相对 leaf 的缩放范围（长宽一起缩，厚度不变）。 */
  trellisScale: [0.85, 1.5],
  /** 铺叶子的团：每平方米 trellisClumps 个团心，trellisClump 的叶子按 ±trellisSpread（m）的分布聚在团心附近，其余均匀。 */
  trellisClumps: 2.5,
  trellisClump: 0.7,
  trellisSpread: 0.18,
  /** 三种叶色的概率（leafLight / leaf / leafOlive），按序累加。 */
  leafMix: [0.3, 0.4, 0.3],
  /**
   * 每扇窗垂下的藤条：fringeStrands 条短流苏（成簇，最低点 ≥ fringeMinY）、sideStrands 条长藤（挂在窗洞两侧、垂到 strandMinY）、
   * diagStrands 条斜藤（沿窗楣 / 窗框角斜着走 diagLen（m）而不是垂直）。合计 strands 条。
   */
  fringeStrands: 5,
  sideStrands: 2,
  diagStrands: 2,
  strands: 9,
  clumpSpread: 0.22,
  fringeMinY: 2.1,
  /** 短流苏下端攒的一簇叶子数（离茎 ±0.14 m）。 */
  tuft: 8,
  /** 长藤下端的一小簇叶子数；簇内叶子的缩放范围、横向散开的半宽（m）。 */
  tuftSide: 3,
  tuftScale: [0.75, 1.3],
  tuftSpread: 0.24,
  tuftRise: 0.12,
  /** 短流苏的路径长度（m，从横条下沿起算）；叶子一碰到 strandMinY 就停，所以这个数只是上限。 */
  fringeLen: [0.95, 1.2],
  /** 藤条上的叶子：相对 leaf 的缩放范围、叶间距（沿藤条的弧长，m）、绕藤条方向的随机旋转（±度）。 */
  strandScale: [0.6, 1.5],
  strandStep: [0.08, 0.22],
  strandRoll: 60,
  /** 藤条的横向摆动幅度（m，±）。 */
  sway: [0.1, 0.25],
  /** 斜藤的长度（m）和与水平的夹角（度）。 */
  diagLen: [0.6, 1.0],
  diagAngle: [15, 55],
  /** 任何叶子的最低点都不低于它（长藤条的下限）。 */
  strandMinY: 2.05,
  /** 长藤条：离窗洞边 sideInset[0]…sideInset[1] m（西侧向洞内；东侧向洞外，叶影向西漂，台面光斑的东端要靠窗洞以东的叶子遮），长度 sideLen（m，从横条下沿起算，受 strandMinY 限制）。 */
  sideInset: [0.3, 0.55],
  sideEastOut: [0.15, 0.5],
  sideLen: [0.95, 1.05],
  /** 长藤条挂在离墙多远的横条下（m）：第 3、4 根横条。短流苏挂在第 2 根（0.52）。 */
  sideZ: [1.0, 1.48],
  strandZ: 0.52,
  /** 藤条（细茎）的截面边长（m）：只有 0.8 cm，不投影；折线的段长（m）。 */
  stem: 0.008,
  stemStep: 0.07,
  /** 铺叶子的区域从离墙多远开始（m）：叶影落在窗楣阴影以北的部分白占三角面。 */
  leafFrom: 0.44,
  /** 叶层相对藤架顶面抬高多少（m）：叶子飘在木梁之上，不与受光的梁面重合。 */
  leafLift: [0.07, 0.19],
  /** 藤架在窗洞两侧各多铺多少（m）：[西, 东]。阳光向东偏，叶影对应的藤架区域比窗洞偏东。 */
  pad: [0, 0.2],
  /** 托臂截面 [宽, 高]、托臂数（每扇窗）、横条截面（方）、横条数、梁插进墙里多深。 */
  arm: [0.06, 0.08],
  arms: 2,
  bar: 0.04,
  bars: 4,
  embed: 0.03,
  seed: 11,
} as const;

export const forward = (yaw: number): Vec2 => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

const SEA = 0; // 面朝 +z
const LAND = Math.PI; // 面朝 -z
const EAST = Math.PI / 2; // 面朝 +x
const WEST = -Math.PI / 2; // 面朝 -x

const r2 = (v: number) => Math.round(v * 100) / 100;
const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });
const win = (from: number, to: number, sill = 0.9): Opening => ({ kind: "window", from, to, sill, head: 3.0 });
/** 自习室南墙的窗台：比窗边台面（DIMS.tableHeight）高 4 cm，低于入座眼高，坐下就能看到海。 */
const LIB_SILL = 0.7;

/**
 * 建筑细部（world/architecture.ts）的全部尺寸，单位米。
 * 阴影规则（env/lights.ts）：贴墙 / 贴天花板的盒子要么插进宿主 ≥ embed，要么离宿主 ≥ embed；投影体最薄处 ≥ 2 cm。
 * 盒子之间要么恰好相接（背靠背），要么互相插入 ≥ embed，不留 < 2 cm 的缝，也不做 < 2 cm 的浅插。
 * 约定：n 是垂直墙面方向，"露出"= 超出墙面多少；"埋入"= 插进墙里多少。
 */
export const TRIM = {
  /** 插进宿主的深度，也是"离宿主至少多远"的间隙。 */
  embed: 0.02,
  /** 木墙裙（自习室四面墙的室内侧）：压条顶 = 南窗窗台板顶（窗台 + 窗台板抬高的 0.02），板条每 0.6 m 一根（露出 0.035，与压条、窗台板齐平）。 */
  wainscot: {
    top: LIB_SILL + 0.02,
    plateProud: 0.025,
    battenProud: 0.035,
    battenWidth: 0.05,
    battenPitch: 0.6,
    capHeight: 0.04,
    capProud: 0.035,
    /** 台面两端之外这么远（m）以内不放板条：台面把板条的中段挡住，只剩顶上 2 cm 露在台面上方，读成一个深色小方块（第 6 轮验收）。 */
    counterEndClear: 0.5,
    /**
     * 贴着窗边台面背缘的板条，顶比台面顶低这么多（m）：板条顶若高过台面，会从台面与窗台板之间露出一个深色方块。
     * 0.05 → 顶在 0.61，比长台背板的顶（0.62，blender/build_furniture.py 的 apron）低 1 cm：板条整根埋在背板里，顶面同高就和背板的顶面共面。
     */
    behindCounterDrop: 0.05,
  },
  /** 踢脚线（没有墙裙的休息室）。 */
  baseboard: { height: 0.12, proud: 0.02, minRun: 0.1 },
  /** 窗框：截面深度（沿墙厚，居中）与伸进洞口的宽度。窗台板：厚、向室内挑出、离外墙面的退让。 */
  frame: { depth: 0.07, reveal: 0.05 },
  sillBoard: { thick: 0.04, proud: 0.035, setback: 0.05 },
  /** 竖梃（宽 = 深）；落地玻璃的竖梃间距约 spacing；自习室南窗的横档（中心高度、截面）。 */
  mullion: { width: 0.05, spacing: 1.03 },
  transom: { y: 2.45, section: 0.05 },
  /** 窗帘杆：高度、直径、离墙面（中心）、托座间距与截面（托座宽）。 */
  rod: { y: 3.08, diameter: 0.024, standoff: 0.08, bracketStep: 1.5, bracket: 0.03 },
  /** 门套：宽、露出（埋入同 embed）。 */
  casing: { width: 0.1, proud: 0.02 },
  /**
   * 天花梁：截面宽、高（含埋进天花板的 embed）、各房间的 x 坐标。
   * 自习室的梁比计划的 2, 4, … 12 整体西移 0.6 m：天花板探针（房间正中 x = 7）从 library-overview 机位看，视线以约 10° 仰角擦过正前方的梁（x = 6，底面 3.44），
   * 探针的 5 像素圆盘会被梁挡住；梁落在 5.4 / 7.4，视线在 5.4 处比梁底低 0.12 m，7.4 离探针 0.33 m（≥ 0.25），在探针之后。
   */
  beam: { width: 0.14, height: 0.18, xs: { library: [1.4, 3.4, 5.4, 7.4, 9.4, 11.4], lounge: [16, 18, 20, 22] } as Record<string, number[]> },
  /** 露台栏杆（finish "rail" 的墙）：扶手顶面两条长边的倒角宽（45°）；每根立柱（含两端实心段）上的小帽：高、半进深（沿墙厚，居中）、沿墙向两侧各比立柱宽出多少。 */
  railTop: { chamfer: 0.015, capHeight: 0.035, capHalfDepth: 0.075, capMargin: 0.04 },
  /** 软木板：宽、高、底边离地、露出；外框宽与露出。 */
  cork: { width: 2.4, height: 1.2, y0: 0.9, proud: 0.03, frameWidth: 0.05, frameProud: 0.04 },
} as const;
const glass = (from: number, to: number): Opening => ({ kind: "window", from, to, sill: 0.05, head: 3.2 });
/**
 * 通透栏杆：矮墙（0.6 m）里开一排 window 洞，剩下 5 cm 地脚 + 0.52–0.60 m 扶手 + 立柱。
 * posts 为立柱中心坐标（数组），或立柱个数（等分）；两端各留 endPost 的实心段。
 * window 洞不可通行，相机格网又忽略 2 m 以下的墙，所以导航与相机行为不变。
 */
function railBays(from: number, to: number, posts: number | number[], { post = 0.06, endPost = 0.13 } = {}): Opening[] {
  const a = from + endPost;
  const b = to - endPost;
  const centers = Array.isArray(posts)
    ? posts
    : Array.from({ length: posts }, (_, i) => a + ((i + 1) * (b - a)) / (posts + 1));
  const edges = [a, ...centers.flatMap((c) => [c - post / 2, c + post / 2]), b];
  const out: Opening[] = [];
  for (let i = 0; i < edges.length; i += 2) out.push({ kind: "window", from: r2(edges[i]), to: r2(edges[i + 1]), sill: 0.05, head: 0.52 });
  return out;
}
const door = (from: number, to: number, head: number): Opening => ({ kind: "door", from, to, sill: 0, head });

/** approach 为数字时：站在座位"身后"这么远（负数表示站在身前，用于靠墙的沙发）。 */
function seat(
  id: string,
  kind: Seat["kind"],
  group: string,
  fixture: Fixture,
  x: number,
  z: number,
  yaw: number,
  approach: number | Vec2,
  seatHeight: number = DIMS.seatHeight,
): Seat {
  const f = forward(yaw);
  const a = typeof approach === "number" ? { x: r2(x - f.x * approach), z: r2(z - f.z * approach) } : approach;
  return { id, kind, group, fixture, pos: { x: r2(x), z: r2(z) }, yaw, approach: a, seatHeight };
}

/** 每扇南窗两个座位：窗中心 ± 0.55 m，由开口推出。 */
const LIB_SOUTH_OPENINGS = [win(0.72, 3.32), win(4.04, 6.64), win(7.36, 9.96), win(10.68, 13.28)];
const windowSeats = LIB_SOUTH_OPENINGS.flatMap((o, i) => {
  const c = (o.from + o.to) / 2;
  return [-0.55, 0.55].map((dx, k) => seat(`win-${i * 2 + k + 1}`, "study", "win", "chairLow", c + dx, 8.85, SEA, 0.65));
});

const tableSeats = (id: string, cx: number): Seat[] =>
  [-1.2, 0, 1.2].flatMap((dx, i) => [
    seat(`${id}-n-${i + 1}`, "study", id, "chair", cx + dx, 4.05, SEA, 0.6),
    seat(`${id}-s-${i + 1}`, "study", id, "chair", cx + dx, 5.95, LAND, 0.6),
  ]);

const readingSeats = [
  seat("read-w", "study", "read", "armchair", 1.2, 2.55, EAST, 0.6),
  seat("read-e", "study", "read", "armchair", 3.2, 2.55, WEST, 0.6),
  seat("read-n", "study", "read", "armchair", 2.2, 1.55, SEA, 0.6),
  seat("read-s", "study", "read", "armchair", 2.2, 3.55, LAND, 0.6),
];

const restSeats = [
  seat("sofaA-1", "rest", "sofaA", "sofa", 18.6, 0.75, SEA, -0.8, 0.38),
  seat("sofaA-2", "rest", "sofaA", "sofa", 19.6, 0.75, SEA, -0.8, 0.38),
  seat("sofaB-1", "rest", "sofaB", "sofa", 14.65, 1.7, EAST, -0.9, 0.38),
  seat("sofaB-2", "rest", "sofaB", "sofa", 14.65, 2.7, EAST, -0.9, 0.38),
  seat("bean-1", "rest", "bean", "bean", 18.5, 4.4, SEA, 0.6, 0.25),
  seat("bean-2", "rest", "bean", "bean", 16.6, 4.9, SEA, 0.6, 0.25),
  seat("stool-1", "rest", "stool", "stool", 20.4, 5.55, SEA, 0.6, 0.62),
  seat("stool-2", "rest", "stool", "stool", 21.25, 5.55, SEA, 0.6, 0.62),
  seat("stool-3", "rest", "stool", "stool", 22.1, 5.55, SEA, 0.6, 0.62),
  // lounger-1 的入座点在它西侧（躺椅西沿 14.85 与墙面 14.1 之间）：东侧的过道被露台小桌 patio-table 占了（M2c 批次 B）
  seat("lounger-1", "rest", "lounger", "lounger", 15.2, 8.3, SEA, { x: 14.48, z: 8.3 }, 0.3),
  seat("lounger-2", "rest", "lounger", "lounger", 16.9, 8.3, SEA, { x: 17.65, z: 8.3 }, 0.3),
  seat("lounger-3", "rest", "lounger", "lounger", 21.4, 8.3, SEA, { x: 20.65, z: 8.3 }, 0.3),
];

/** 窗边台面（obstacle counter-window 的矩形）：装饰物的位置都由它和 lib-s 的开口推出。 */
const LIB_COUNTER = rect(0.8, 9.25, 13.2, 9.9);
/** 两张长桌和阅读角边桌的矩形（obstacles table-a / table-b / side-table）：桌面板和桌上摆件的位置由它们推出。 */
const LIB_TABLE_A = rect(2.8, 4.45, 6.4, 5.55);
const LIB_TABLE_B = rect(7.6, 4.45, 11.2, 5.55);
const LIB_SIDE_TABLE = rect(1.9, 2.25, 2.5, 2.85);
const SIDE_TABLE_HEIGHT = 0.5;
/** 北墙书架 / 西墙书架的矩形（obstacles bookshelf / bookshelf-west）：宽 = 10 × SHELF.bay、长 = SHELF.bay、进深 = SHELF.depth（layout.test.ts 核对）。 */
const LIB_SHELF_N = rect(0.1, 0.1, 13.6, 0.55);
const LIB_SHELF_W = rect(0.1, 0.55, 0.55, 1.9);

/**
 * 窗边台面和柜台背板上"板"的世界坐标原点（env/cel.ts 的 counter / vboards 变体读它；板缝和资产里的几何对齐）：
 *   台面：板行从台面矩形的后沿 z0 起量，行宽 = 进深 / 3（3 块长板）；
 *   背板：板缝（Blender 里的 0.30 m 竖条）在 x = counterPanel.x0 + pitch × k；背板两端各比台面短 inset = 0.06（build_furniture.py 里 pw = w − 0.12）。
 */
export const BOARDS = {
  counterTop: { z0: LIB_COUNTER.z0, depth: LIB_COUNTER.z1 - LIB_COUNTER.z0 },
  counterPanel: { x0: LIB_COUNTER.x0 + 0.06, pitch: 0.3, inset: 0.06 },
  /** 两张长桌的桌面：rows 条通长的板（沿 x，没有端缝），板行从桌子矩形的北沿 z0 起量，行宽 = depth / rows。两张桌子的 z 范围相同，所以一个 z0 够用（env/cel.ts 的 tabletop 变体读它）。 */
  tableTop: { z0: LIB_TABLE_A.z0, depth: r2(LIB_TABLE_A.z1 - LIB_TABLE_A.z0), rows: 5 },
};

/**
 * 书架（图书馆北墙整面 + 西墙一跨）：一跨一件资产（bookshelf_bay），跨宽 = 模数。
 * 北墙障碍物 bookshelf 宽 13.5 m = 10 跨；西墙 bookshelf-west 长 1.35 m = 1 跨（转 90°）。
 * 高度 3.40：天花梁底面在 3.44（TRIM.beam），书架顶不碰梁。
 * levels = 每层层板的顶面高度（书和摆件的 y）；最下面是带门的矮柜（0 – cabinetTop），台口顶面 = levels[0]。
 */
export const SHELF = {
  bay: 1.35,
  depth: 0.45,
  height: 3.4,
  side: 0.04, // 每跨两侧立板的厚度
  back: 0.025, // 背板厚
  board: 0.035, // 层板厚
  cabinetTop: 0.86,
  levels: [0.9, 1.38, 1.86, 2.34, 2.82],
  cornice: 0.12, // 顶上的檐口高
  /** 书排：最宽、最深、书的前口离层板前沿多远。 */
  row: { width: 1.24, depth: 0.2, setback: 0.04 },
} as const;

/**
 * 长桌椅（chair_windsor）椅背顶的高度上限（m）：长桌北侧座位朝海看时，对面那把椅子的椅背不许够到"窗台板顶面"那条视线
 * （world/decor.test.ts 的看海规则）；资产门核对资产确实不高于它。
 */
export const CHAIR_WINDSOR_TOP = 0.86;

/**
 * 窗边墙的摆件（台灯、花瓶、书、窗帘）：x 全部由 lib-s 的窗洞推出，不写死。
 * 窗帘：下边缘 y = 0.76（墙裙压条 0.72 之上），挂在窗帘杆（TRIM.rod.y = 3.08）下；
 *   z = 墙内皮 − 0.10：厚 0.143 的窗帘背面离墙 ≥ 2.8 cm（阴影规则：不贴着墙又不插进墙），杆（z 中心 − 0.08）穿过布的上沿；
 *   外缘压在窗间墙上，内缘伸进窗洞 curtainReach = 0.30 m（窗帘包围盒总宽 0.665：多出的宽度全部落在窗间墙一侧）；
 *   三道窗间墙和两端边距都是 0.72 m（窗 0.72–3.32 / 4.04–6.64 / 7.36–9.96 / 10.68–13.28）：相邻两幅窗帘在墙的中线重叠约 1 cm（原先留 0.8 cm 墙缝时，两幅的边缘在 1 像素宽的缝里露出一道虚线），右幅再向室内挪 5 mm，重叠的两张布面不共面。
 * 台面上的东西 y = DIMS.tableHeight；z = 台面中线偏后（9.55）：站在窗帘正前方（窗帘前表面 9.73），与窗帘错开 ≥ 2 cm，
 *   台灯顶（0.66 + 0.49 = 1.15）高于窗帘下沿（0.76），所以必须在 z 上错开：灯的黄铜圈半径 0.172 → 后沿 9.722，窗帘前表面 ≥ 9.74。
 * 高的东西（台灯 0.49、花瓶 0.49）放在窗间墙正前方（灯）和台面两端（瓶），离每个座位 ≥ 0.45 m，不挡坐着看海的视线；
 * 书（0.12）放在每扇窗两个座位之间，偏向交替的一侧（窗中心 ± 0.12），yaw 由索引决定。
 */
const CURTAIN = { y: 0.76, standoff: 0.1, reach: 0.3, innerHalf: 0.333 /* 窗帘包围盒内缘到本地原点的距离，略大于包围盒总宽 0.665 的一半（manifest） */, stagger: 0.005 /* 右幅比左幅向室内多挪的深度（m）：中线处两幅重叠约 1 cm，重叠的两张布面不共面 */ };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const COUNTER_DECOR_Z = 9.55;
const VASE_BESIDE_LAMP = 0.45; // 花瓶中心离同一道窗间墙上那盏灯的距离（第 5 轮：0.36 → 0.45，花头和灯罩的轮廓分开）
const VASE_FROM_PIER_MID = 0.36; // 花瓶离窗间墙中线的距离 = 窗间墙半宽 0.36（再远就站到窗洞前；0.36 → 0.45 靠把灯往另一侧挪 0.09 m 得到，瓶的位置不动）
/** 高于 0.25 m 的摆件离每个座位的最小水平距离（m）：第 4 轮评审——坐着时视野里不该有离脸一米以内的花瓶。 */
export const VASE_SEAT_MIN = 1.0;
const BOOK_YAWS = [0.18, -0.25, 0.1, -0.15];
const libDecor = (): Decor[] => {
  const wins = LIB_SOUTH_OPENINGS;
  const out: Decor[] = [];
  const face = 10 - DIMS.wallThickness / 2; // lib-s 的室内面
  const cz = r2(face - CURTAIN.standoff);
  wins.forEach((o, i) => {
    const c = (o.from + o.to) / 2;
    // 从室内朝海看：左边的窗帘在窗洞 +x 一侧（外缘在本地 +X，朝窗间墙），右边的在 −x 一侧
    out.push({ id: `curtain-l-${i + 1}`, asset: "curtain_l", pos: { x: r3(o.to - CURTAIN.reach + CURTAIN.innerHalf), z: cz }, y: CURTAIN.y, yaw: 0 });
    out.push({ id: `curtain-r-${i + 1}`, asset: "curtain_r", pos: { x: r3(o.from + CURTAIN.reach - CURTAIN.innerHalf), z: r3(cz - CURTAIN.stagger) }, y: CURTAIN.y, yaw: 0 });
    out.push({ id: `books-${i + 1}`, asset: "book_stack", pos: { x: r2(c + (i % 2 === 0 ? 0.12 : -0.12)), z: COUNTER_DECOR_Z }, y: DIMS.tableHeight, yaw: BOOK_YAWS[i % BOOK_YAWS.length]! });
  });
  // 瓶在窗间墙中线的西 / 东侧 0.36 m（墙边），灯在瓶的另一侧 VASE_BESIDE_LAMP 处（偏离中线 0.09 m）
  const vaseSide = (i: number) => (i % 2 === 0 ? -1 : 1);
  for (let i = 0; i + 1 < wins.length; i++) {
    const mid = (wins[i]!.to + wins[i + 1]!.from) / 2;
    out.push({ id: `lamp-${i + 1}`, asset: "lamp_brass", pos: { x: r2(mid + vaseSide(i) * (VASE_FROM_PIER_MID - VASE_BESIDE_LAMP)), z: COUNTER_DECOR_Z }, y: DIMS.tableHeight, yaw: 0 });
  }
  // 花瓶：每道窗间墙的灯旁各一瓶（共三瓶），西 / 东两侧交替（第 4 轮评审：台面两端离最近的座位只有 0.85 m，西端那瓶几乎贴着镜头，所以台面两端不再摆花瓶）。
  // 瓶站在窗间墙边（中线 ∓ 0.36 m），灯在瓶的另一侧 0.45 m 处（灯半宽 0.172 + 瓶半宽约 0.18：包围盒之间留约 9 cm）。
  // 高的东西离每个座位的水平距离 >= VASE_SEAT_MIN（decor.test.ts 逐条核对）：窗间墙中线离相邻座位 1.11 m，瓶离中线 0.36 m → x 方向 0.75 m，
  // 台面中线偏后 0.70 m（座位 z 8.85、台面 z 9.55）→ 水平距离 1.026 m；灯偏离中线 0.09 m（朝远离瓶的一侧）→ 离那一侧座位 x 方向 1.02 m、水平距离 1.24 m。
  for (let i = 0; i + 1 < wins.length; i++) {
    const mid = (wins[i]!.to + wins[i + 1]!.from) / 2;
    out.push({ id: `vase-${i + 1}`, asset: "vase_hydrangea", pos: { x: r2(mid + vaseSide(i) * VASE_FROM_PIER_MID), z: COUNTER_DECOR_Z }, y: DIMS.tableHeight, yaw: 0 });
  }
  return out;
};

/**
 * M2b 的图书馆摆件（长桌上、边桌上、书架立板上的壁灯）：并在 LAYOUT.decor 里窗边摆件的后面；world/decor.test.ts 另外单独测这个列表。
 *   桌上（y = 桌面高度），都在桌子中线上：高的东西（灯、花瓶）放在桌子两端（中心 x ∓ 1.55）——放在中段时，朝海坐的人
 *     正前方 32° 处就是一盏灯，挡掉约五分之一宽的海平线；放在两端，中间四个座位的画面里就没有它了。离最近的座位 hypot(0.35, 0.95) = 1.01 m ≥ VASE_SEAT_MIN。
 *     矮的东西放中段：table-a 在 + 0.6 放一摞书；每张桌子在 − 0.3、偏北（z 4.75）放一本摊开的书。
 *   边桌上：一摞书，在边桌中心。
 *   壁灯：北墙书架第 2 / 4 / 6 / 8 条跨缝的立板正面（x = 书架 x0 + SHELF.bay × k，z = 书架正面），y = 2.0，朝南（yaw 0）。
 * 梯子不是摆件：它取代障碍物 ladder（摆在矩形中心、yaw 0）。书架层板上的东西（书排、画框、垂叶绿植）不在布局里，由运行时从 SHELF 和书架矩形生成。
 */
const TABLE_END_DX = 1.55;
const TABLE_LOW_DX = 0.6;
const TABLE_OPEN_BOOK = { dx: -0.3, z: 4.75, yaws: [0.2, -0.15] };
const SCONCE = { y: 2.0, seams: [2, 4, 6, 8] };
const libDecorM2b = (): Decor[] => {
  const out: Decor[] = [];
  const y = DIMS.tableHeight;
  ([["table-a", LIB_TABLE_A, "book_stack", "books"], ["table-b", LIB_TABLE_B, "vase_hydrangea", "vase"]] as const).forEach(([id, t, asset, tag], i) => {
    const cx = (t.x0 + t.x1) / 2;
    const cz = r2((t.z0 + t.z1) / 2);
    out.push({ id: `${id}-lamp`, asset: "lamp_brass", pos: { x: r2(cx - TABLE_END_DX), z: cz }, y, yaw: 0 });
    out.push({ id: `${id}-${tag}`, asset, pos: { x: r2(cx + (asset === "vase_hydrangea" ? TABLE_END_DX : TABLE_LOW_DX)), z: cz }, y, yaw: 0 });
    out.push({ id: `${id}-open`, asset: "book_open", pos: { x: r2(cx + TABLE_OPEN_BOOK.dx), z: TABLE_OPEN_BOOK.z }, y, yaw: TABLE_OPEN_BOOK.yaws[i]! });
  });
  const st = LIB_SIDE_TABLE;
  out.push({ id: "side-table-books", asset: "book_stack", pos: { x: r2((st.x0 + st.x1) / 2), z: r2((st.z0 + st.z1) / 2) }, y: SIDE_TABLE_HEIGHT, yaw: 0 });
  SCONCE.seams.forEach((k, i) => {
    out.push({ id: `sconce-${i + 1}`, asset: "sconce_wall", pos: { x: r2(LIB_SHELF_N.x0 + SHELF.bay * k), z: LIB_SHELF_N.z1 }, y: SCONCE.y, yaw: 0 });
  });
  return out;
};
export const LIB_DECOR_M2B: Decor[] = libDecorM2b();

/**
 * 休息室（M2c）的台面、桌面和搁板。
 *   茶水台 tea-counter 靠北墙（矩形的北沿 = 墙的室内面），吧台 bar-counter 面海、离落地玻璃 10 cm，茶几 coffee-table 在沙发 A 前面
 *   （沙发 A 的入座点 z = 1.55，离茶几北沿 0.45 m）。
 *   搁板 shelf_wall 挂在茶水台上方的北墙上：摆放的 y = 背板中心的高度（资产的原点在安装平面上，见 world/assetSpecs.ts 的 origin "wall"），
 *   板的顶面比它高 rise、从墙面挑出 depth（blender/build_furniture.py 读这三个数；资产门核对）。底面 1.45，在茶水台上最高的摆件（花瓶顶 1.40）之上。
 */
const LOUNGE_TEA = rect(15, 0.1, 18, 0.7);
const TEA_HEIGHT = 0.9;
const LOUNGE_BAR = rect(19.9, 5.95, 22.6, 6.3);
const BAR_HEIGHT = 0.95;
const LOUNGE_COFFEE = rect(18.6, 2.0, 19.6, 2.55);
const COFFEE_HEIGHT = 0.4;
export const WALL_SHELF = { y: 1.55, rise: 0.1, depth: 0.2 } as const;
/** 吧台上的东西不许高过它（m）：吧台凳的入座眼高 1.24，吧台 0.95；再高就切进凳子看海的视线（world/decor.test.ts 的看海规则）。 */
export const BAR_DECOR_MAX = 0.12;

/**
 * 休息室的摆件（并在 LAYOUT.decor 的最后；world/decor.test.ts 单独测这个列表）。
 *   地毯：懒人沙发底下，y = 0（厚 2 cm：顶面比地板高 2 cm）。它是摆件不是障碍物：可以走上去，也不进拾取索引（world/assetSpecs.ts 的 underfoot）。
 *   茶水台上（y = 台面高）：茶具、点心盘、一瓶绣球——都在搁板底面（1.45）以下；绣球在搁板东端之外。离沙发 A 最近的座位 1.01 m ≥ VASE_SEAT_MIN。
 *   搁板上（y = 搁板顶面）：垂叶绿植（盆心离板的前沿 10 cm：藤从板外垂下去，最长的一条垂到 1.02，茶具在它东边 5 cm 之外）、
 *     靠墙的小画框（背面离墙 1 cm）、一摞书（进深 0.20 = 板的进深，yaw 必须是 0）。
 *   茶几上：一本摊开的书（读的人坐在北边的沙发上，所以转 180°）和一只茶杯。吧台上：一只茶杯（≤ BAR_DECOR_MAX）。
 */
const loungeDecor = (): Decor[] => {
  const north = DIMS.wallThickness / 2; // lounge-n（z = 0）的室内面
  const top = r2(WALL_SHELF.y + WALL_SHELF.rise);
  const mid = r2(north + WALL_SHELF.depth / 2);
  return [
    { id: "rug-lounge", asset: "rug_lounge", pos: { x: 17.4, z: 4.6 }, y: 0, yaw: 0 },
    { id: "tea-set", asset: "tea_set", pos: { x: 16.4, z: 0.42 }, y: TEA_HEIGHT, yaw: 0 },
    { id: "tea-snacks", asset: "snack_plate", pos: { x: 17.0, z: 0.42 }, y: TEA_HEIGHT, yaw: 0 },
    { id: "tea-vase", asset: "vase_hydrangea", pos: { x: 17.65, z: 0.4 }, y: TEA_HEIGHT, yaw: 0 },
    { id: "lounge-shelf", asset: "shelf_wall", pos: { x: 16.5, z: north }, y: WALL_SHELF.y, yaw: 0 },
    { id: "lounge-shelf-plant", asset: "plant_trailing", pos: { x: 15.95, z: mid }, y: top, yaw: 0 },
    { id: "lounge-shelf-frame", asset: "picture_frame", pos: { x: 16.6, z: r2(north + 0.04) }, y: top, yaw: 0 },
    { id: "lounge-shelf-books", asset: "book_stack", pos: { x: 17.05, z: r3(mid + 0.012) }, y: top, yaw: 0 },
    { id: "coffee-book", asset: "book_open", pos: { x: 18.9, z: 2.27 }, y: COFFEE_HEIGHT, yaw: Math.PI + 0.2 },
    { id: "coffee-cup", asset: "tea_cup", pos: { x: 19.35, z: 2.2 }, y: COFFEE_HEIGHT, yaw: 0.6 },
    { id: "bar-cup", asset: "tea_cup", pos: { x: 21.7, z: 6.12 }, y: BAR_HEIGHT, yaw: -0.5 },
  ];
};
export const LOUNGE_DECOR: Decor[] = loungeDecor();

const lounger = (id: string, x: number): Obstacle => ({ id, kind: "lounger", rect: rect(x - 0.35, 7.5, x + 0.35, 9.4), height: 0.35 });

/**
 * 露台（M2c 批次 B）。三张躺椅 lounger_deck（脚朝海）、1 / 2 号之间的小圆桌 patio-table 和穿过桌心的阳伞、东北角的绣球花箱 planter。
 *   loungerTop：躺椅整件的最高点上限。休息室里 bean-2（入座眼高 0.87）正前方就是 2 号躺椅，看海规则要它 ≤ 0.87 − 0.15（world/decor.test.ts）；
 *     障碍物 lounger-* 的 height（0.35）是降级成灰盒时那只盒子的高度，不是模型的高度。
 *   planterTop：花箱连花的最高点上限（它在 3 号吧台凳的正前方，眼高 1.24）。
 *   parasol：伞面半径 radius（北沿 = 8.0 − 1.3 = 6.7，不碰落地玻璃的墙面 6.6）、伞面下沿不低于 clear（走在下面不碰头，也在所有入座眼高 + 1.0 之上）、杆的直径 pole（≤ 6 cm：看海规则里的"细杆"）。
 * blender/build_furniture.py 读这些数；资产门（world/assets.test.ts）核对。
 */
export const TERRACE = { loungerTop: 0.7, planterTop: 0.9, parasol: { radius: 1.3, clear: 2.05, pole: 0.05 } } as const;
const PATIO_TABLE = rect(15.8, 7.75, 16.3, 8.25);
const PATIO_HEIGHT = 0.45;
const PATIO_CENTRE = { x: r2((PATIO_TABLE.x0 + PATIO_TABLE.x1) / 2), z: r2((PATIO_TABLE.z0 + PATIO_TABLE.z1) / 2) };
/** 露台的摆件：阳伞（杆穿过小桌的桌心，立在露台板上：y = 0；它不是障碍物——桌子已经是了）和桌上的一只茶杯（偏离桌心 0.14 m，不碰杆）。 */
export const TERRACE_DECOR: Decor[] = [
  { id: "parasol", asset: "parasol", pos: PATIO_CENTRE, y: 0, yaw: 0 },
  { id: "patio-cup", asset: "tea_cup", pos: { x: r2(PATIO_CENTRE.x + 0.1), z: r2(PATIO_CENTRE.z + 0.1) }, y: PATIO_HEIGHT, yaw: -Math.PI / 2 }, // 转整 90°：包围盒不变大，离杆的间隙按包围盒算也够（world/decor.test.ts 的规则 4）
];

/** 室外沙地在 z 处的高度（与 env/shore.ts 的 beachHeight 在海床最深处以上逐字相同；布局不依赖环境层，所以在这里自己算）。 */
const sandY = (z: number) => SHORE.apronY - Math.max(0, z - SHORE.apronZ) * SHORE.slope;
/**
 * 椰子树（M2c 批次 B）：一件资产摆两棵，都在露台东栏杆（x = 23）以东的沙地上，树脚埋进沙里 PALM_SINK（5 cm）。
 * 树干的 x ≥ 24：朝海的休息位最东是 3 号吧台凳（x 22.1），它正前方 ± 1.2 m 的走廊到 23.3 为止，树干不进任何一条走廊（world/decor.test.ts）。
 */
const PALM_SINK = 0.05;
/**
 * 椰子树的形（blender/build_furniture.py 读它并自查；资产门核对；看海规则用它判断树干在不在座位正前方的走廊里）：
 *   树干连树脚整个落在"原点周围 trunkRadius、沿本地 +X 最多到 lean + trunkRadius"的范围里（lean = 树干顶相对树脚向 +X 偏多少）；
 *   叶子（连椰子）的最低点不低于 frondMin（资产坐标；摆放时树脚还要埋进沙里 5 cm 左右）——高过所有入座眼高 + 1.0，是头顶的东西。
 */
export const PALM = { lean: 0.8, trunkRadius: 0.3, frondMin: 2.6 } as const;
const palm = (id: string, x: number, z: number, yaw: number): Decor => ({ id, asset: "palm_tree", pos: { x, z }, y: r3(sandY(z) - PALM_SINK), yaw });
export const OUTDOOR_DECOR: Decor[] = [palm("palm-a", 24.9, 11.6, 0.4), palm("palm-b", 26.4, 9.3, 2.3)];

export const LAYOUT: Layout = {
  rooms: [
    { id: "library", rect: rect(0, 0, 14, 10), ceiling: 3.6 },
    { id: "lounge", rect: rect(14, 0, 23, 6.5), ceiling: 3.6 },
    { id: "terrace", rect: rect(14, 6.5, 23, 10), ceiling: null },
  ],
  walls: [
    { id: "lib-n", axis: "x", at: 0, from: 0, to: 14, height: 3.6, openings: [] },
    { id: "lib-w", axis: "z", at: 0, from: 0, to: 10, height: 3.6, openings: [] },
    { id: "lib-s", axis: "x", at: 10, from: 0, to: 14, height: 3.6, openings: LIB_SOUTH_OPENINGS.map((o) => win(o.from, o.to, LIB_SILL)) },
    { id: "mid", axis: "z", at: 14, from: 0, to: 10, height: 3.6, openings: [door(3.5, 5.9, 2.4), win(7.2, 9.4)] },
    { id: "lounge-n", axis: "x", at: 0, from: 14, to: 23, height: 3.6, openings: [] },
    { id: "lounge-e", axis: "z", at: 23, from: 0, to: 6.5, height: 3.6, openings: [] },
    { id: "lounge-s", axis: "x", at: 6.5, from: 14, to: 23, height: 3.6, openings: [glass(14.3, 17.4), door(17.5, 19.5, 2.6), glass(19.6, 22.7)] },
    { id: "rail-s", axis: "x", at: 10, from: 14, to: 23, height: 0.6, openings: railBays(14, 23, [15.9, 17.7, 19.5, 20.7]), finish: "rail" }, // 立柱避开躺椅 x = 15.2 / 16.9 / 21.4 至少 0.6 m
    { id: "rail-e", axis: "z", at: 23, from: 6.5, to: 10, height: 0.6, openings: railBays(6.5, 10, 1), finish: "rail" },
  ],
  // 椅子、凳子、豆袋故意不算障碍物：玩家走到 seat.approach，可以穿过空椅子。
  obstacles: [
    { id: "counter-window", kind: "counter", rect: LIB_COUNTER, height: DIMS.tableHeight },
    { id: "table-a", kind: "table", rect: LIB_TABLE_A, height: DIMS.tableHeight },
    { id: "table-b", kind: "table", rect: LIB_TABLE_B, height: DIMS.tableHeight },
    { id: "side-table", kind: "table", rect: LIB_SIDE_TABLE, height: SIDE_TABLE_HEIGHT },
    { id: "bookshelf", kind: "shelf", rect: LIB_SHELF_N, height: SHELF.height },
    { id: "bookshelf-west", kind: "shelf", rect: LIB_SHELF_W, height: SHELF.height },
    // 龟背竹：西墙边、地板光斑北缘（z = 5.75）以北——叶子薄、不投影，所以不放在阳光里。梯子：靠在两张长桌之间过道尽头的书架上。
    { id: "plant-monstera", kind: "planter", rect: rect(0.25, 4.65, 0.75, 5.15), height: 1.3 },
    { id: "ladder", kind: "shelf", rect: rect(6.65, 0.55, 7.15, 1.15), height: 2.6 },
    { id: "tea-counter", kind: "counter", rect: LOUNGE_TEA, height: TEA_HEIGHT },
    { id: "sofa-a", kind: "sofa", rect: rect(18.1, 0.2, 20.1, 1.1), height: 0.75 },
    { id: "sofa-b", kind: "sofa", rect: rect(14.2, 1.2, 15.1, 3.2), height: 0.75 },
    { id: "bar-counter", kind: "counter", rect: LOUNGE_BAR, height: BAR_HEIGHT },
    // M2c：茶几（沙发 A 前）、落地灯（沙发 A 东端）、休息室东北角的龟背竹（复用图书馆那一件，转 180°：收着的一侧朝东墙）
    { id: "coffee-table", kind: "table", rect: LOUNGE_COFFEE, height: COFFEE_HEIGHT },
    { id: "floor-lamp", kind: "shelf", rect: rect(20.3, 0.25, 20.7, 0.65), height: 1.6 },
    { id: "plant-lounge", kind: "planter", rect: rect(22.3, 0.45, 22.8, 0.95), height: 1.3 },
    lounger("lounger-1", 15.2),
    lounger("lounger-2", 16.9),
    lounger("lounger-3", 21.4),
    { id: "planter", kind: "planter", rect: rect(22.2, 6.8, 22.7, 7.3), height: TERRACE.planterTop },
    // M2c 批次 B：1、2 号躺椅之间的小圆桌（阳伞的杆穿过桌心）
    { id: "patio-table", kind: "table", rect: PATIO_TABLE, height: PATIO_HEIGHT },
  ],
  seats: [...windowSeats, ...tableSeats("tblA", 4.6), ...tableSeats("tblB", 9.4), ...readingSeats, ...restSeats],
  spots: [
    { id: "tea", stand: { x: 16.5, z: 1.25 }, yaw: LAND },
    { id: "wall", stand: { x: 22.3, z: 3.25 }, yaw: EAST },
  ],
  decor: [...libDecor(), ...LIB_DECOR_M2B, ...LOUNGE_DECOR, ...TERRACE_DECOR, ...OUTDOOR_DECOR],
  spawn: { pos: { x: 4.0, z: 7.4 }, yaw: 0.95 },
};

const SEAT_INDEX = new Map(LAYOUT.seats.map((s) => [s.id, s]));

export function seatById(id: string): Seat {
  const s = SEAT_INDEX.get(id);
  if (!s) throw new Error(`unknown seat: ${id}`);
  return s;
}
