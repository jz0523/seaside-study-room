import { DIMS, SHORE } from "../layout";
import type { Layout, Opening, Wall } from "../layout";
import type { Pose, V3 } from "../camera/math";
import { SUN, sunDir } from "../env/sun";
import { SEA_GAP_CENTER_DEG, SEA_LEVEL, beachHeight } from "../env/shore";
import { shotPose } from "./shots";

export type RefPlacement = {
  sphere: { center: V3; radius: number };
  cube: { center: V3; size: number };
  camera: Pose;
  probes: { floorSun: V3; floorShade: V3; cubeShadow: V3; wallShade: V3; cubeDeep: V3 };
};

/**
 * 参考方块的棋盘格：每个面 REF_CHECKER_CELLS × REF_CHECKER_CELLS 格；画布上第 i 列、第 j 行（从左上角数）在 (i + j) 为偶数时是白格
 *（#ffffff：乘到 refGrey 上颜色不变，探针读到的就是调色板的值），否则是灰格。world/refscene.ts 画贴图和下面的 cubeDeep 探针共用这两个定义。
 */
export const REF_CHECKER_CELLS = 4;
export const refCheckerWhite = (i: number, j: number): boolean => (i + j) % 2 === 0;
/**
 * 方块北面（法线 −z）上的一点落在棋盘格的哪一格。xl / yl：相对面中心的偏移（m），x 向东、y 向上。
 * three.js BoxGeometry 的 −z 面：u = 0.5 − xl / size，v = 0.5 + yl / size；CanvasTexture 默认 flipY，画布第 j 行对应 v 从上往下，所以 j = floor((1 − v) × 格数)。
 */
export function refCubeNorthCell(xl: number, yl: number, size: number): { i: number; j: number } {
  return { i: Math.floor((0.5 - xl / size) * REF_CHECKER_CELLS), j: Math.floor((0.5 - yl / size) * REF_CHECKER_CELLS) };
}

const SPHERE_RADIUS = 0.25; // 中灰球半径（m）
const CUBE_SIZE = 1; // 棋盘格方块边长（m）
const CUBE_INSET = 0.3; // 方块西面到光斑西缘的距离，在方块南面所在的 z 处量（m）
const SPHERE_INSET = 0.3; // 球的东缘到光斑东缘的距离，在球北缘所在的 z 处量（m）
const PATCH_NORTH_GAP = 0.5; // 方块北面到光斑北缘（门楣线）的距离（m）；cubeShadow 取这条地面带的正中
const SPHERE_SOUTH_OF_CUBE = 0.3; // 球心比方块中心更靠南（离海更近）多少（m）
const FLOOR_SHADE_BACK = 1.0; // floorShade 在光斑北缘以北多远（m）
const FLOOR_SHADE_DX = 1.1; // floorShade 在 floorSun 以东多远（m）
const WALL_PROBE_Z_BACK = 3.5; // wallShade 在南墙中心线以北多远（m）
const WALL_PROBE_Y = 1.5; // wallShade 的高度（m）
const WALL_PROBE_SKIN = 0.005; // wallShade 离西墙内表面多远（m）
const CAM_EAST = 3.0; // 相机在球以东多远（m）
const CAM_NORTH = 3.6; // 相机在球以北多远（m）
const CAM_HEIGHT = 3.0; // 相机高度（m，低于天花板）
const TARGET_WEST = 1.5; // 视线目标在方块中心以西多远（m）
const TARGET_Y = 0.4; // 视线目标高度（m）
const DARK_PUSH = 0.35; // 暗面探针从明暗交界线向背光方向偏多少（单位法线的分量）
const DEEP_CELL = { i: 1, j: 1 }; // cubeDeep 所在的棋盘格：方块北面内圈四格里靠东、靠上的那个白格（内圈的格不挨方块的棱，棱上有描边）
/** sphereProbes 只在相机方向与太阳方向夹角为 45°–135° 时有效：|cos| 超过它就拒绝（容差 1e-9 让 45° / 135° 本身有效）。 */
const MIN_SUN_CAMERA_COS = Math.cos((45 * Math.PI) / 180) + 1e-9;

const wallFaces = (wall: Wall): [number, number] => [wall.at - DIMS.wallThickness / 2, wall.at + DIMS.wallThickness / 2];

/**
 * 太阳透过南墙某个开口，在地面（y = 0）上照出的光斑，在给定 z 处的 x 区间。
 * 精确条件：阳光射线必须同时穿过墙的内外两个表面上的开口，所以两个表面各给一个限制。
 * 地面点 (x, 0, z) 的射线在墙面 zf 上的位置：x + (zf - z)·tan(az)。
 */
export function patchXAt(wall: Wall, o: Opening, z: number): { lo: number; hi: number } {
  const T = Math.tan((SUN.azimuthDeg * Math.PI) / 180);
  const faces = wallFaces(wall);
  return {
    lo: Math.max(...faces.map((f) => o.from - (f - z) * T)),
    hi: Math.min(...faces.map((f) => o.to - (f - z) * T)),
  };
}

/**
 * 光斑的 z 区间：北缘由门楣（射线在外表面处不得高过 head），南缘由窗台（射线在内表面处必须高过 sill）。
 * 射线在墙面 zf 处的高度：(zf - z)·tan(el)/cos(az)。
 */
export function patchZRange(wall: Wall, o: Opening): { lo: number; hi: number } {
  const K = Math.tan((SUN.elevationDeg * Math.PI) / 180) / Math.cos((SUN.azimuthDeg * Math.PI) / 180);
  const faces = wallFaces(wall);
  return {
    lo: Math.max(...faces.map((f) => f - o.head / K)),
    hi: Math.min(...faces.map((f) => f - o.sill / K)),
  };
}

/**
 * 灯光参考场景的摆位，全部由布局和太阳方向推出：
 * 方块在南墙第 3 扇窗光斑的西北部，球在它的东南侧（离相机更近，所以方块挡不住球）；
 * floorSun 在第 2 扇窗光斑的中心；floorShade 在光斑北边的阴影地面；
 * cubeShadow 在方块北面与光斑北缘之间那条地面带的正中，太阳射线从那里穿过方块北面的中点；wallShade 在西墙内侧；
 * cubeDeep 在方块北面一个白格的正中：这个面背着太阳（法线 −z，N·L < 0）、也背着天空和海（法线·CEL_AMBIENT < 0），
 * 所以只能是 refGrey.deep——灯光门里唯一一个只接受 deep 带的探针（球上的 sphereDark 允许 shade 或 deep）。
 * 相机在参考物的东北上方朝西南看；光斑的精确边界由 patchXAt / patchZRange 给出。
 *
 * 方块顶面北半和东面左上的斜三角是真实的窗楣阴影，不是阴影贴图的瑕疵：离地 y 处的光斑北缘
 * 比地面光斑北缘往南移 y / K（K = tan 仰角 / cos 方位角 ≈ 0.99），在 1 m 高处移了约 1.0 m（z ≈ 8.09，方块北面在 7.58）。
 * 1 m 方块无法让顶面整个受光：顶角要受光（留 0.12 m）北面须在 z ≥ 8.21，而四个落地角要受光（留 0.12 m）北面须在 z ≤ 7.87；
 * 地面光斑只有 1.91 m 深，容得下的方块边长最多约 0.83 m。保留 1 m 是为了读尺度；球（0.5 m 高）整个在阳光里。
 */
export function refPlacement(layout: Layout): RefPlacement {
  const south = layout.walls.find((w) => w.id === "lib-s")!;
  const west = layout.walls.find((w) => w.id === "lib-w")!;
  const o2 = south.openings[1]!;
  const o3 = south.openings[2]!;
  const L = sunDir();

  const zr = patchZRange(south, o3);
  const cubeZ = zr.lo + PATCH_NORTH_GAP + CUBE_SIZE / 2;
  const cubeX = patchXAt(south, o3, cubeZ + CUBE_SIZE / 2).lo + CUBE_INSET + CUBE_SIZE / 2;
  const cube = { center: { x: cubeX, y: CUBE_SIZE / 2, z: cubeZ }, size: CUBE_SIZE };

  const sphereZ = cubeZ + SPHERE_SOUTH_OF_CUBE;
  const sphereX = patchXAt(south, o3, sphereZ - SPHERE_RADIUS).hi - SPHERE_INSET - SPHERE_RADIUS;
  const sphere = { center: { x: sphereX, y: SPHERE_RADIUS, z: sphereZ }, radius: SPHERE_RADIUS };

  const zr2 = patchZRange(south, o2);
  const floorSunZ = (zr2.lo + zr2.hi) / 2;
  const p2 = patchXAt(south, o2, floorSunZ);
  const floorSunX = (p2.lo + p2.hi) / 2;

  // cubeShadow：在方块北面与光斑北缘之间那条地面带的正中；x 取使太阳射线正好穿过方块北面 x 方向中点的位置。
  const shadowZ = zr.lo + PATCH_NORTH_GAP / 2;
  const shadowX = cube.center.x - (L.x / L.z) * (cubeZ - CUBE_SIZE / 2 - shadowZ);
  // cubeDeep：北面 DEEP_CELL 那一格的正中（面内坐标：x 向东、y 向上，见 refCubeNorthCell）
  if (!refCheckerWhite(DEEP_CELL.i, DEEP_CELL.j)) throw new Error("refPlacement: DEEP_CELL must be a white checker cell");
  const deepXl = (0.5 - (DEEP_CELL.i + 0.5) / REF_CHECKER_CELLS) * CUBE_SIZE;
  const deepYl = (0.5 - (DEEP_CELL.j + 0.5) / REF_CHECKER_CELLS) * CUBE_SIZE;
  return {
    sphere,
    cube,
    camera: {
      pos: { x: sphere.center.x + CAM_EAST, y: CAM_HEIGHT, z: sphere.center.z - CAM_NORTH },
      target: { x: cube.center.x - TARGET_WEST, y: TARGET_Y, z: cube.center.z },
    },
    probes: {
      floorSun: { x: floorSunX, y: 0, z: floorSunZ },
      floorShade: { x: floorSunX + FLOOR_SHADE_DX, y: 0, z: zr.lo - FLOOR_SHADE_BACK },
      cubeShadow: { x: shadowX, y: 0, z: shadowZ },
      wallShade: { x: west.at + DIMS.wallThickness / 2 + WALL_PROBE_SKIN, y: WALL_PROBE_Y, z: south.at - WALL_PROBE_Z_BACK },
      cubeDeep: { x: cube.center.x + deepXl, y: cube.center.y + deepYl, z: cube.center.z - CUBE_SIZE / 2 },
    },
  };
}

export type SceneProbes = { ceiling: V3; midWall: V3; counterShadow: V3 };

const SCENE_PROBE_SKIN = 0.005; // 探针离表面多远（m），在表面的受光一侧
/** counterShadow 探针挡光的那件家具：窗边台面（布局里的障碍物 id；world/placements.ts 把它换成真模型 counter_window）。 */
export const SHADOW_CASTER_ID = "counter-window";
const SHADOW_FROM_SILL = 0.2; // counterShadow 在窗台影子线（光斑南缘）以北多远（m）：5 px 的取样圆盘在地板上约 ±0.145 m，南缘离那条线还有约 5 cm（墙裙压条的影子比窗台的再往北 3–5 cm）；它离台面影子线也至少要这么远，否则放不下探针
const SCENE_WALL_Y = 1.8; // 墙面探针的高度（m），在窗楣以下。占位家具里最高的是 3.5 m 的书架，但它们贴着北墙和西墙，不在这个探针前面；是否被挡由 probes.test.ts 的视线检查把关

/**
 * library-overview 机位的场景探针，全部由布局推出：
 *   ceiling   —— 自习室天花板底面的正中（朝下：背着太阳，也背着天空 / 海的环境方向 CEL_AMBIENT，所以是 ceiling.deep）；
 *   midWall   —— 中墙朝自习室的一面、门洞以北那段实墙的正中（朝西：太阳在东南照不到它，法线·CEL_AMBIENT < 0，所以是 wall.deep）。
 *   （场景里只有一盏太阳，没有半球光和补光：没被直射的面在 shade 和 deep 之间怎么选，见 env/cel.ts。）
 * 这两个点都不会被太阳直射，从 library-overview 机位看都在画面里、视线不被家具、建筑细部和装饰物挡住（见测试）。
 *   counterShadow —— 窗边台面在地板上的影子里的一点。只算建筑外壳时这里被太阳直射（在南墙一扇窗的光斑里），是台面这件家具把阳光挡住的：
 *                    读到 floor.shade 说明家具的影子在那张只烘一次的阴影贴图里；读到 floor.lit 说明阴影贴图是在家具（异步加载）加进场景之前烘的。
 *                    x = 离机位最近的那扇南窗的正中（它的两把椅子之间）；
 *                    z = "窗台的影子线"（这扇窗光斑的南缘，patchZRange 的 hi）以北 SHADOW_FROM_SILL = 0.2 m，在它和"台面前沿的影子线"
 *                    （台面矩形的 z0 − 台面高 / K；K = tan 仰角 / cos 方位角，阳光每往北走 1 m 下降 K 米）之间那条约 0.6 m 深的地板带里靠南的位置。
 *                    不取带的正中：藤架前沿最低的叶簇（高约 2.1–2.4 m）的影子落在带的北半（z ≲ 8.6），没有家具的影子时那里是斑驳的，读数含糊；靠南这一段是干净的。
 * 原先还有 southPier（南墙第 2、3 扇窗之间的窗间墙）：2026-11-24 起窗间墙按设计被窗帘遮住，那块墙面不再可见，
 * 而窗帘杆与天花板之间只剩 0.52 m 的墙面，放不下一个同时离装饰件 ≥ 0.25 m、离天花板 ≥ 0.3 m 的探针，所以撤掉；
 * 同一种墙面颜色（wall.deep）由 midWall 验证。
 */
export function sceneProbes(layout: Layout): SceneProbes {
  const fail = (probe: keyof SceneProbes, why: string): never => {
    throw new Error(`sceneProbes: cannot place ${probe}: ${why}`);
  };
  const half = DIMS.wallThickness / 2;
  const sorted = (w: Wall) => [...w.openings].sort((a, b) => a.from - b.from); // 不依赖布局里开口的书写顺序

  const lib = layout.rooms.find((r) => r.id === "library");
  if (!lib) fail("ceiling", 'the layout has no "library" room');
  if (lib!.ceiling === null) fail("ceiling", 'the "library" room has no ceiling');

  const mid = layout.walls.find((w) => w.id === "mid");
  if (!mid) fail("midWall", 'the layout has no wall "mid"');
  const midOpenings = sorted(mid!);
  const door = midOpenings.find((o) => o.kind === "door");
  if (!door) fail("midWall", 'wall "mid" has no door; the probe sits on the solid wall just north of it');
  // 门北侧那段实墙：从前一个开口（没有就是墙的起点）到门
  const before = midOpenings.filter((o) => o.to <= door!.from).at(-1);
  const segFrom = before ? before.to : mid!.from;
  if (door!.from - segFrom < 0.8) fail("midWall", `the solid wall north of the door on "mid" is only ${(door!.from - segFrom).toFixed(2)} m long`);

  const south = layout.walls.find((w) => w.id === "lib-s");
  if (!south) fail("counterShadow", 'the layout has no wall "lib-s"');
  const caster = layout.obstacles.find((o) => o.id === SHADOW_CASTER_ID);
  if (!caster) fail("counterShadow", `the layout has no obstacle "${SHADOW_CASTER_ID}"`);
  const windows = sorted(south!).filter((o) => o.kind === "window");
  if (!windows.length) fail("counterShadow", 'wall "lib-s" has no window');
  const camX = shotPose("library-overview", layout, null as never).pos.x; // 这个机位不用导航网格
  const centre = (o: Opening) => (o.from + o.to) / 2;
  const nearest = windows.reduce((a, b) => (Math.abs(centre(b) - camX) < Math.abs(centre(a) - camX) ? b : a));
  const K = Math.tan((SUN.elevationDeg * Math.PI) / 180) / Math.cos((SUN.azimuthDeg * Math.PI) / 180);
  const zCounter = caster!.rect.z0 - caster!.height / K;
  const zSill = patchZRange(south!, nearest).hi;
  if (zSill - zCounter < 2 * SHADOW_FROM_SILL)
    fail("counterShadow", `the floor band shaded by the counter but not by the building is only ${(zSill - zCounter).toFixed(2)} m deep`);

  return {
    ceiling: { x: (lib!.rect.x0 + lib!.rect.x1) / 2, y: lib!.ceiling! - SCENE_PROBE_SKIN, z: (lib!.rect.z0 + lib!.rect.z1) / 2 },
    midWall: { x: mid!.at - half - SCENE_PROBE_SKIN, y: SCENE_WALL_Y, z: (segFrom + door!.from) / 2 },
    counterShadow: { x: centre(nearest), y: 0, z: zSill - SHADOW_FROM_SILL },
  };
}

export type SeaProbes = { sandDry: V3; seaFar: V3 };

const SAND_DRY_PAST_APRON = 0.9; // sandDry 在平沙地南缘以南多远（m）；湿沙带最靠岸也在 apronZ + 1.2 以南（shore.test.ts），留 0.3 m 余量
const SEA_FAR_WEST = 16; // seaFar 在露台中线以西多远（m）：避开阳光反光和反光场；16 m 处海面的笔触明暗（FLAT.seaFar 上约 ±8 级）恰好最小，读数离色板最近（原 25 m 处的笔触偏暗，最大通道差 14.5 > 14）

/**
 * sea 机位（站在露台中间朝正南）的两个探针，由 SHORE 和 beachHeight 推出：
 *   sandDry —— 干沙带里（平沙地南缘以南 0.9 m），湿沙永远到不了这里；
 *   seaFar  —— 远海里一段"平水"：地平线暗带（俯角 0–1.4°）和第一条深色条带（2.0° 起）之间、俯角 SEA_GAP_CENTER_DEG 处（SEA_FAR.gap，shore.ts），
 *              露台中线以西 16 m（避开阳光反光的扇形和反光场）；离岸约 40 m，白浪线已经消失，读到的是色板里的远海色，没有条带和涟漪。
 *              （远海有了暗带、色调带、涟漪和反光之后，原来 z = 150 的位置正好落在暗带里。）
 */
function seaFarProbe(layout: Layout, px: number): V3 {
  const cam = shotPose("sea", layout, null as never).pos;
  const height = cam.y - SEA_LEVEL;
  const hd = height / Math.tan((SEA_GAP_CENTER_DEG * Math.PI) / 180); // 相机到探针的水平距离
  return { x: px, y: SEA_LEVEL, z: cam.z + Math.sqrt(hd * hd - (px - cam.x) ** 2) };
}

export function seaProbes(layout: Layout): SeaProbes {
  const terrace = layout.rooms.find((r) => r.id === "terrace");
  if (!terrace) throw new Error('seaProbes: the layout has no "terrace" room');
  const x = (terrace.rect.x0 + terrace.rect.x1) / 2;
  const z = SHORE.apronZ + SAND_DRY_PAST_APRON;
  return {
    sandDry: { x, y: beachHeight(z), z },
    seaFar: seaFarProbe(layout, x - SEA_FAR_WEST),
  };
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/**
 * 球面上的亮面与暗面探针。两个点都必须"在表面上"且"朝着相机"：
 * 亮面取光方向与相机方向的角平分线；暗面取明暗交界线上朝相机的那一点，再往背光方向偏 DARK_PUSH。
 * （不能用 球心 - 光方向：那个点在球的背面，投影到屏幕上落在被照亮的正面。）
 * 相机方向与太阳方向夹角在 45°–135° 之间有效；夹角更小或更大时抛错（明暗交界线朝相机的方向退化，保证不再成立）。
 * 在这个范围内保证：两点都在球面上，N·C > 0.3（朝向相机），亮面 N·L > 0.2，暗面 N·L < -0.2（测试覆盖 45°–135°）。
 */
export function sphereProbes(center: V3, radius: number, cameraPos: V3, toSun: V3): { sphereLit: V3; sphereDark: V3 } {
  const C = norm({ x: cameraPos.x - center.x, y: cameraPos.y - center.y, z: cameraPos.z - center.z });
  const L = norm(toSun);
  const cd = C.x * L.x + C.y * L.y + C.z * L.z;
  if (Math.abs(cd) > MIN_SUN_CAMERA_COS) throw new Error("camera is too close to the sun axis for sphere probes");
  const lit = norm({ x: L.x + C.x, y: L.y + C.y, z: L.z + C.z });
  const perp = norm({ x: C.x - L.x * cd, y: C.y - L.y * cd, z: C.z - L.z * cd });
  const dark = norm({ x: perp.x - L.x * DARK_PUSH, y: perp.y - L.y * DARK_PUSH, z: perp.z - L.z * DARK_PUSH });
  const at = (n: V3): V3 => ({ x: center.x + n.x * radius, y: center.y + n.y * radius, z: center.z + n.z * radius });
  return { sphereLit: at(lit), sphereDark: at(dark) };
}

/**
 * 针孔投影，与 three.js 的 PerspectiveCamera + lookAt(世界上方向 (0,1,0)) 一致：
 * 返回 NDC 的 x / y（范围 [-1, 1]，y 向上）和沿视线方向的距离 depth（depth ≤ 0 时 x / y 无意义）。
 */
export function projectToFrame(camera: Pose, p: V3, fovYDeg = 60, aspect = 16 / 9): { x: number; y: number; depth: number } {
  const f = norm({ x: camera.target.x - camera.pos.x, y: camera.target.y - camera.pos.y, z: camera.target.z - camera.pos.z });
  const r = norm({ x: -f.z, y: 0, z: f.x }); // 右方向 = f × (0,1,0)
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x }; // 上方向 = r × f
  const v = { x: p.x - camera.pos.x, y: p.y - camera.pos.y, z: p.z - camera.pos.z };
  const depth = v.x * f.x + v.y * f.y + v.z * f.z;
  const t = Math.tan((fovYDeg * Math.PI) / 360);
  return {
    x: (v.x * r.x + v.y * r.y + v.z * r.z) / (depth * t * aspect),
    y: (v.x * u.x + v.y * u.y + v.z * u.z) / (depth * t),
    depth,
  };
}

/** projectToFrame 的逆：穿过 NDC 点 (ndcX, ndcY) 的相机射线（dir 为单位向量）。 */
export function rayThroughFrame(
  camera: Pose,
  ndcX: number,
  ndcY: number,
  fovYDeg = 60,
  aspect = 16 / 9,
): { origin: V3; dir: V3 } {
  const f = norm({ x: camera.target.x - camera.pos.x, y: camera.target.y - camera.pos.y, z: camera.target.z - camera.pos.z });
  const r = norm({ x: -f.z, y: 0, z: f.x });
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const t = Math.tan((fovYDeg * Math.PI) / 360);
  const a = ndcX * t * aspect;
  const b = ndcY * t;
  const dir = norm({ x: f.x + r.x * a + u.x * b, y: f.y + r.y * a + u.y * b, z: f.z + r.z * a + u.z * b });
  return { origin: { ...camera.pos }, dir };
}
