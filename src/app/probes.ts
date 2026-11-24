import { DIMS, type Layout } from "../layout";
import { type Pose, type V3 } from "../camera/math";
import { SUN } from "../env/sun";

export type RefPlacement = {
  sphere: { center: V3; radius: number };
  cube: { center: V3; size: number };
  camera: Pose;
  probes: { floorSun: V3; floorShade: V3; cubeShadow: V3; wallShade: V3 };
};

/**
 * 灯光参考场景的摆位，全部由布局和太阳方向推出：
 * 球和方块站在南墙第 3 扇窗的光斑里；floorSun 在第 2 扇窗的光斑里（离两件参考物远，不会被挡）；
 * floorShade 在光斑北边的阴影地面；cubeShadow 在方块投到光斑里的影子上；wallShade 在西墙内侧。
 * 相机在参考物的东北上方朝西南看，这样方块不会挡住它自己的影子。
 */
export function refPlacement(layout: Layout): RefPlacement {
  const south = layout.walls.find((w) => w.id === "lib-s")!;
  const west = layout.walls.find((w) => w.id === "lib-w")!;
  const o2 = south.openings[1]!;
  const o3 = south.openings[2]!;
  const tanAz = Math.tan((SUN.azimuthDeg * Math.PI) / 180);
  const z = south.at - 1.7;
  const shift = (south.at - z) * tanAz; // 光斑相对窗洞向西的偏移
  const lo = o3.from - shift;
  const hi = o3.to - shift;

  const sphere = { center: { x: lo + 0.55, y: 0.25, z }, radius: 0.25 };
  const cube = { center: { x: hi - 0.85, y: 0.5, z }, size: 1 };
  return {
    sphere,
    cube,
    camera: {
      pos: { x: cube.center.x + 2.2, y: 2.6, z: z - 2.6 },
      target: { x: lo + 0.6, y: 0.3, z: z - 0.7 },
    },
    probes: {
      floorSun: { x: (o2.from + o2.to) / 2 - shift, y: 0, z },
      floorShade: { x: (o2.from + o2.to) / 2 + 0.2, y: 0, z: south.at - 3.7 },
      cubeShadow: { x: cube.center.x - 1.1 * tanAz, y: 0, z: z - 1.1 },
      wallShade: { x: west.at + DIMS.wallThickness / 2 + 0.005, y: 1.5, z: south.at - 2.0 },
    },
  };
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/**
 * 球面上的亮面与暗面探针。两个点都必须"在表面上"且"朝着相机"：
 * 亮面取光方向与相机方向的角平分线；暗面取明暗交界线上朝相机的那一点，再往背光方向偏一点。
 * （不能用 球心 - 光方向：那个点在球的背面，投影到屏幕上落在被照亮的正面。）
 */
export function sphereProbes(center: V3, radius: number, cameraPos: V3, toSun: V3): { sphereLit: V3; sphereDark: V3 } {
  const C = norm({ x: cameraPos.x - center.x, y: cameraPos.y - center.y, z: cameraPos.z - center.z });
  const L = norm(toSun);
  const cd = C.x * L.x + C.y * L.y + C.z * L.z;
  const lit = norm({ x: L.x + C.x, y: L.y + C.y, z: L.z + C.z });
  const perp = norm({ x: C.x - L.x * cd, y: C.y - L.y * cd, z: C.z - L.z * cd });
  const dark = norm({ x: perp.x - L.x * 0.35, y: perp.y - L.y * 0.35, z: perp.z - L.z * 0.35 });
  const at = (n: V3): V3 => ({ x: center.x + n.x * radius, y: center.y + n.y * radius, z: center.z + n.z * radius });
  return { sphereLit: at(lit), sphereDark: at(dark) };
}
