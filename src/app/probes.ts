import { DIMS } from "../layout";
import type { Layout, Opening, Wall } from "../layout";
import type { Pose, V3 } from "../camera/math";
import { SUN, sunDir } from "../env/sun";

export type RefPlacement = {
  sphere: { center: V3; radius: number };
  cube: { center: V3; size: number };
  camera: Pose;
  probes: { floorSun: V3; floorShade: V3; cubeShadow: V3; wallShade: V3 };
};

const SPHERE_RADIUS = 0.25; // 中灰球半径（m）
const CUBE_SIZE = 1; // 棋盘格方块边长（m）
const CUBE_INSET = 0.35; // 方块西面到光斑西缘的距离，在方块南面所在的 z 处量（m）
const SPHERE_INSET = 0.3; // 球的东缘到光斑东缘的距离，在球北缘所在的 z 处量（m）
const PATCH_NORTH_GAP = 0.4; // 方块北面到光斑北缘（门楣线）的距离（m）
const SPHERE_SOUTH_OF_CUBE = 0.4; // 球心比方块中心更靠南（离海更近）多少（m）
const CUBE_SHADOW_H = 0.5; // cubeShadow 的射线穿过方块时的高度，占方块边长的比例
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
/** sphereProbes 的相机与太阳方向夹角下限：|cos| 超过它就拒绝（25°）。 */
const MIN_SUN_CAMERA_COS = Math.cos((25 * Math.PI) / 180);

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
 * cubeShadow 在方块投到光斑北边的影子上（取射线穿过方块中心高度处的那个点）；wallShade 在西墙内侧。
 * 相机在参考物的东北上方朝西南看；光斑的精确边界由 patchXAt / patchZRange 给出。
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

  // 沿太阳方向，每升高 1 m，水平位移 (L.x / L.y, L.z / L.y)。
  const shadowH = CUBE_SHADOW_H * CUBE_SIZE;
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
      cubeShadow: { x: cube.center.x - (L.x / L.y) * shadowH, y: 0, z: cube.center.z - (L.z / L.y) * shadowH },
      wallShade: { x: west.at + DIMS.wallThickness / 2 + WALL_PROBE_SKIN, y: WALL_PROBE_Y, z: south.at - WALL_PROBE_Z_BACK },
    },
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
 * 相机方向与太阳方向夹角在 25°–155° 之间有定义；夹角更小或更大时抛错（交界线朝相机的方向退化）。
 * 实际能保证"两点朝向相机 N·C > 0.3、亮面 N·L > 0.2、暗面 N·L < -0.2"的范围是 45°–140°（测试覆盖）。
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
