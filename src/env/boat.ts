import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { STILL_T, type Animated } from "./clock";
import { SLOTS, isSlotName, type SlotName } from "./palette";
import { SEA_LEVEL } from "./shore";
import { sunDir } from "./sun";

/**
 * 远处的小帆船（M2c 批次 B）：在离岸约 70 m 的一条东西向的线上慢慢来回。
 * 位置是环境时间的纯函数（boatPose）：截图把环境冻结在 STILL_T，同一个机位拍多少次船都在同一个地方。
 *
 *   z：航线所在的 z（南墙在 10，水线在 14）。
 *   x0 / x1：航线的两端；speed：巡航速度（m/s）；ramp：到端点前减速、掉头后加速各用多少秒（掉头 = 这两段加起来，船首平滑转 180°）。
 *   draft：资产原点（船底）在水面以下多深；bob / roll：上下起伏和左右摇的幅度（m / 弧度）与周期（秒）。
 *   xAtStill：STILL_T 时船在哪（向东巡航的那一程）：从 sofaA-2 看过去正好在通露台的门洞里，sea 机位里在画面中间偏西，seated-window 里在窗洞中间偏东。
 */
export const BOAT = {
  z: 85,
  x0: -10,
  x1: 60,
  speed: 0.6,
  ramp: 8,
  draft: 0.35,
  bob: 0.04,
  bobPeriod: 5,
  roll: (2 * Math.PI) / 180,
  rollPeriod: 7,
  xAtStill: 14,
} as const;

export type BoatPose = { x: number; y: number; z: number; yaw: number; roll: number };

/** ∫₀ᵖ smoothstep = p³ − p⁴ / 2（p ∈ [0, 1]）：减速段走过的距离用它算，位置和速度都连续。 */
const smoothInt = (p: number) => p * p * p - (p * p * p * p) / 2;
const smooth = (p: number) => p * p * (3 - 2 * p);

/** 减速段（速度从 speed 平滑降到 0）走的距离。 */
const RAMP_DIST = BOAT.speed * BOAT.ramp * 0.5;
/** 一程巡航（匀速）的长度和时间；一个来回的周期。 */
const CRUISE = BOAT.x1 - BOAT.x0 - 2 * RAMP_DIST;
const CRUISE_T = CRUISE / BOAT.speed;
const LEG_T = CRUISE_T + 2 * BOAT.ramp;
export const BOAT_PERIOD = 2 * LEG_T;
/** 周期的起点 = 向东巡航开始（x = x0 + RAMP_DIST）。相位取成 STILL_T 时船在 xAtStill。 */
const PHASE = (BOAT.xAtStill - (BOAT.x0 + RAMP_DIST)) / BOAT.speed - STILL_T;

/**
 * t（环境时间，秒）时船的位置和朝向。yaw 的前方是 (sin yaw, cos yaw)：向东 = π / 2，向西 = 3π / 2（= −π / 2）；掉头时经过 π（船首朝岸）或 2π（朝外海）。
 * y 是资产原点（船底中心）的世界高度。x 始终在 [x0, x1]，速度的绝对值不超过 speed。
 */
export function boatPose(t: number): BoatPose {
  const c = (((t + PHASE) % BOAT_PERIOD) + BOAT_PERIOD) % BOAT_PERIOD;
  const east = c < LEG_T;
  const u = east ? c : c - LEG_T; // 这一程里过了多久：巡航 CRUISE_T，然后减速 ramp、（掉头后）加速 ramp
  // 沿这一程前进方向量的路程 s：巡航段匀速；减速段 speed × (τ − ramp × S(τ / ramp))；加速段是下一程的开头，往回走
  let s: number;
  let turn = 0; // 掉头进行了多少（0…1）
  if (u <= CRUISE_T) s = BOAT.speed * u;
  else {
    const tau = u - CRUISE_T;
    turn = smooth(tau / (2 * BOAT.ramp));
    if (tau <= BOAT.ramp) s = CRUISE + BOAT.speed * (tau - BOAT.ramp * smoothInt(tau / BOAT.ramp));
    else {
      const back = tau - BOAT.ramp; // 已经在往回加速
      s = CRUISE + RAMP_DIST - BOAT.speed * BOAT.ramp * smoothInt(back / BOAT.ramp);
    }
  }
  const x = east ? BOAT.x0 + RAMP_DIST + s : BOAT.x1 - RAMP_DIST - s;
  const yaw = (east ? Math.PI / 2 : (3 * Math.PI) / 2) + Math.PI * turn;
  return {
    x,
    y: SEA_LEVEL - BOAT.draft + BOAT.bob * Math.sin((2 * Math.PI * t) / BOAT.bobPeriod),
    z: BOAT.z,
    yaw,
    roll: BOAT.roll * Math.sin((2 * Math.PI * t) / BOAT.rollPeriod),
  };
}

/** 资产库里的一个零件（world/assets.ts 的 AssetPart 的子集：环境层不依赖内容层的类型）。 */
export type BoatPart = { slot: string; geometry: THREE.BufferGeometry };

/** 朝阳的面用槽位的 lit，其余用 shade（80 m 外不需要三带着色）。帆（linen）是薄布，背光的一面被透过来的光照亮：两面都算朝阳。 */
const LIT_MIN = 0.15;
const SAIL_SLOTS: ReadonlySet<string> = new Set<SlotName>(["linen"]);

export type Boat = Animated & { mesh: THREE.Mesh };

/**
 * 把 sailboat 资产的零件并成一个网格：一个不受光的顶点色材质、一次绘制调用；不投影、不受影、不描边、不参与拾取（调用方不把它交给拾取器）。
 * 颜色按调色板槽位和法线朝向烤进顶点色；船掉头时朝向变了，颜色跟着重烤（每转过 0.02 弧度一次，几百个顶点）。
 */
export function createBoat(parts: readonly BoatPart[]): Boat {
  const geos: THREE.BufferGeometry[] = [];
  const slots: SlotName[] = [];
  for (const p of parts) {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    const slot: SlotName = isSlotName(p.slot) ? p.slot : "placeholder";
    for (let i = 0; i < g.getAttribute("position").count; i++) slots.push(slot);
    geos.push(g);
  }
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("boat: mergeGeometries failed");
  const n = merged.getAttribute("position").count;
  const colors = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  merged.setAttribute("color", colors);
  const normal = merged.getAttribute("normal");
  // 每个槽位的两种颜色（线性空间：顶点色按工作色彩空间解释，输出时再转回 sRGB，屏幕上就是调色板的值）
  const cache = new Map<SlotName, { lit: THREE.Color; shade: THREE.Color }>();
  const pair = (slot: SlotName) => {
    let c = cache.get(slot);
    if (!c) cache.set(slot, (c = { lit: new THREE.Color(SLOTS[slot].lit), shade: new THREE.Color(SLOTS[slot].shade) }));
    return c;
  };
  const sun = sunDir();
  let baked = NaN;
  const bake = (yaw: number) => {
    // 太阳方向转到船的局部坐标（只管 yaw；±2° 的横摇不值得重烤）
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const lx = sun.x * cs - sun.z * sn;
    const lz = sun.x * sn + sun.z * cs;
    for (let i = 0; i < n; i++) {
      const slot = slots[i]!;
      let d = normal.getX(i) * lx + normal.getY(i) * sun.y + normal.getZ(i) * lz;
      if (SAIL_SLOTS.has(slot)) d = Math.abs(d);
      const c = d > LIT_MIN ? pair(slot).lit : pair(slot).shade;
      colors.setXYZ(i, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
    baked = yaw;
  };
  const mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ name: "boat", vertexColors: true, fog: false }));
  mesh.name = "boat";
  mesh.rotation.order = "YXZ"; // 先绕船的纵轴（局部 z）横摇，再绕竖轴转向
  mesh.raycast = () => {}; // 永不被拾取
  const update = (t: number) => {
    const p = boatPose(t);
    mesh.position.set(p.x, p.y, p.z);
    mesh.rotation.set(0, p.yaw, p.roll);
    if (!(Math.abs(p.yaw - baked) < 0.02)) bake(p.yaw);
  };
  update(0);
  return { mesh, update };
}
