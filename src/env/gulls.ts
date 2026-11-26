import * as THREE from "three";
import { STILL_T, type Animated } from "./clock";
import { FLAT } from "./palette";

/**
 * 海鸥（M2c 批次 B）：四只，沿海面上空的一个椭圆慢慢盘旋。全部是环境时间的纯函数（gullsAt）：截图冻结在 STILL_T 时它们的位置固定。
 *
 *   centre / a / b：椭圆的中心和半轴（m；x 向东、z 向南）。最靠岸的一点 z = centre.z − b = 30，离水线 16 m：始终在海面上空。
 *   period：绕一圈的秒数。height / heave / heavePeriod：鸟群中心的高度 = height ± heave，周期 heavePeriod 秒。
 *   span：翼展（m）。flapHz：拍翅频率；cycle 秒里有 glide 秒滑翔（翅膀定在略上扬的 glideAngle），其余时间拍动（幅度 flapAngle，弧度）。
 *   offsets：每只相对鸟群中心的固定偏移 [dx, dy, dz]（m）和相位（0…1：拍翅、滑翔、各自的小幅游移都错开）；两两相距 ≥ 2.9 m。
 *   drift：每只在自己的位置附近游移的幅度（m）。
 *   stillAngle：STILL_T 时鸟群中心在椭圆上的角度（度；0 = 最东、−90 = 最靠岸）。−77° → 约 (27, 30)，向东飞：sea 机位里在画面左上的蓝天里。
 *   stillHeave：STILL_T 时高度起伏的相位（−1 = 最低，鸟群离地平线最近，从露台看仰角最小）。
 */
export const GULLS = {
  centre: { x: 18, z: 45 },
  a: 40,
  b: 15,
  period: 90,
  height: 11,
  heave: 2.4,
  heavePeriod: 41,
  span: 1.1,
  flapHz: 3,
  cycle: 6,
  glide: 2,
  flapAngle: 0.6,
  glideAngle: 0.22,
  offsets: [
    [0, 0, 0, 0],
    [2.6, 0.5, 1.5, 0.37],
    [-2.3, -0.4, 2.9, 0.71],
    [1.1, 0.6, -3.2, 0.19],
  ],
  drift: 0.35,
  stillAngle: -77,
  stillHeave: -1,
} as const;

/** 一只海鸥：位置（m）、朝向（yaw 的前方是 (sin yaw, cos yaw)）、翅膀上扬的角度（弧度，正 = 翼尖在身体之上）。 */
export type GullPose = { x: number; y: number; z: number; yaw: number; flap: number };

const TAU = 2 * Math.PI;
const ANGLE0 = (GULLS.stillAngle * Math.PI) / 180 - (TAU * STILL_T) / GULLS.period;
const HEAVE0 = Math.asin(GULLS.stillHeave) - (TAU * STILL_T) / GULLS.heavePeriod;
const smooth = (p: number) => {
  const q = Math.min(1, Math.max(0, p));
  return q * q * (3 - 2 * q);
};
/** 滑翔与拍翅之间过渡的秒数。 */
const BLEND = 0.3;

/** t（环境时间，秒）时四只海鸥各在哪。纯函数。高度在 height ± (heave + 0.7) 之内，z ≥ 26。 */
export function gullsAt(t: number): GullPose[] {
  const th = ANGLE0 + (TAU * t) / GULLS.period;
  const cx = GULLS.centre.x + GULLS.a * Math.cos(th);
  const cz = GULLS.centre.z + GULLS.b * Math.sin(th);
  const cy = GULLS.height + GULLS.heave * Math.sin(HEAVE0 + (TAU * t) / GULLS.heavePeriod);
  // 飞行方向 = 椭圆的切向
  const yaw = Math.atan2(-GULLS.a * Math.sin(th), GULLS.b * Math.cos(th));
  return GULLS.offsets.map(([dx, dy, dz, ph]) => {
    const k = TAU * ph;
    // 每只在自己的位置附近慢慢游移（三个轴的周期互不成整数比，看不出重复）
    const x = cx + dx + GULLS.drift * Math.sin((TAU * t) / 11 + k);
    const y = cy + dy + GULLS.drift * 0.6 * Math.sin((TAU * t) / 7.3 + 2 * k);
    const z = cz + dz + GULLS.drift * Math.sin((TAU * t) / 13.7 + 3 * k);
    // 每 cycle 秒：前 glide 秒滑翔，其余拍翅（拍翅段是整数个周期：(cycle − glide) × flapHz）
    const u = (((t + ph * GULLS.cycle) % GULLS.cycle) + GULLS.cycle) % GULLS.cycle;
    const gliding = Math.min(smooth(u / BLEND), smooth((GULLS.glide - u) / BLEND));
    const beat = GULLS.flapAngle * Math.sin(TAU * GULLS.flapHz * (u - GULLS.glide));
    const flap = beat + (GULLS.glideAngle - beat) * gliding;
    return { x, y, z, yaw: yaw + 0.12 * Math.sin((TAU * t) / 17 + k), flap };
  });
}

/** 每只 4 个三角面（每边翅膀两段：内段从身体到"肘"，外段从肘到翼尖，外段比内段垂一些，侧面看是一个扁的 M）。 */
export const GULL_TRIANGLES = 4;
const INNER = 0.27;
const OUTER = GULLS.span / 2 - INNER;

/**
 * 把一只海鸥的 12 个顶点写进 out（从 offset 起，每个顶点 3 个数，世界坐标）。
 * 局部坐标：+z 是前方，+x 是右翼，+y 向上；内段上扬 flap，外段相对水平是 0.35 × flap − 0.2（拍到上面时翼尖仍然略垂）。
 */
export function writeGull(out: Float32Array, offset: number, g: GullPose): void {
  const cs = Math.cos(g.yaw);
  const sn = Math.sin(g.yaw);
  let o = offset;
  const put = (lx: number, ly: number, lz: number) => {
    out[o++] = g.x + lx * cs + lz * sn;
    out[o++] = g.y + ly;
    out[o++] = g.z - lx * sn + lz * cs;
  };
  const a2 = 0.35 * g.flap - 0.2;
  for (const side of [1, -1]) {
    const ex = side * INNER * Math.cos(g.flap);
    const ey = INNER * Math.sin(g.flap);
    const tx = ex + side * OUTER * Math.cos(a2);
    const ty = ey + OUTER * Math.sin(a2);
    // 内段：身体前端、身体后端、肘
    put(0, 0, 0.17);
    put(0, 0, -0.15);
    put(ex, ey, 0.06);
    // 外段：肘、内段后缘的中点、翼尖（略向后掠）
    put(ex, ey, 0.06);
    put(ex / 2, ey / 2, -0.045);
    put(tx, ty, -0.1);
  }
}

export type Gulls = Animated & { mesh: THREE.Mesh };

/**
 * 四只海鸥一个网格、一次绘制调用：不受光的顶点色材质（身和翼 FLAT.gull，翼尖 FLAT.gullTip），双面，不投影、不受影、不参与拾取。
 * 每帧在 CPU 上把 48 个顶点改到位（世界坐标，网格本身不动）；包围球是固定的（盖住整个椭圆和高度范围），视锥剔除照常生效。
 */
export function createGulls(): Gulls {
  const count = GULLS.offsets.length;
  const verts = count * GULL_TRIANGLES * 3;
  const pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  const col = new Float32Array(verts * 3);
  const white = new THREE.Color(FLAT.gull);
  const tip = new THREE.Color(FLAT.gullTip);
  for (let v = 0; v < verts; v++) {
    const c = v % 6 === 5 ? tip : white; // 每边翅膀 6 个顶点，最后一个是翼尖
    col.set([c.r, c.g, c.b], v * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", pos);
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const reach = Math.max(GULLS.a, GULLS.b) + 6;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(GULLS.centre.x, GULLS.height, GULLS.centre.z), reach);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ name: "gulls", vertexColors: true, side: THREE.DoubleSide, fog: false }));
  mesh.name = "gulls";
  mesh.raycast = () => {}; // 永不被拾取
  const update = (t: number) => {
    const arr = pos.array as Float32Array;
    gullsAt(t).forEach((g, i) => writeGull(arr, i * GULL_TRIANGLES * 9, g));
    pos.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}
