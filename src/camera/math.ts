import { type Vec2 } from "../layout";
import { isFree, type Nav } from "../nav/nav";

export type V3 = { x: number; y: number; z: number };
export type Pose = { pos: V3; target: V3 };

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const distance = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 视线方向。yaw = 0 看向 +z；pitch 向上为正。 */
export function lookDir(yaw: number, pitch: number): V3 {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
}

export const MARCH_STEP = 0.05;
/** 相机与墙之间留的余量。 */
export const WALL_MARGIN = 0.1;
export const MIN_CAMERA_DISTANCE = 0.3;

/** 从 from 沿水平方向 dir 走多远会撞到全高墙（上限 max）。终点 max 本身也会被采样。 */
export function clearDistance(wallNav: Nav, from: Vec2, dir: Vec2, max: number): number {
  let lastClear = 0;
  for (let i = 1; ; i++) {
    const d = Math.min(i * MARCH_STEP, max);
    if (!isFree(wallNav, from.x + dir.x * d, from.z + dir.z * d)) return lastClear;
    lastClear = d;
    if (d >= max) return max;
  }
}

/**
 * 主相机的近 / 远平面（m）。远平面要罩住海和沙的最远角并留出余量：天空球的深度压在远平面上（env/outdoor.ts 的 SKY_VERT），
 * 它"只在没画过东西的地方通过"靠的是没有别的不透明物体贴着远平面（env/renderOrder.test.ts 核对）。
 */
export const CAMERA_NEAR = 0.05;
export const CAMERA_FAR = 600;

/** 相机最高只能到这个高度（层高 3.6，留出余量）。 */
export const CEILING_CLEARANCE = 3.2;

/** 第三人称：相机在 focus 的视线反方向上，遇墙前推、不穿天花板，最近 0.3 m。 */
export function thirdPersonPose(focus: V3, yaw: number, pitch: number, dist: number, wallNav: Nav): Pose & { dist: number } {
  const d = lookDir(yaw, pitch);
  const h = Math.hypot(d.x, d.z);
  let actual = dist;
  if (h > 1e-4) {
    const reach = dist * h;
    const clear = clearDistance(wallNav, { x: focus.x, z: focus.z }, { x: -d.x / h, z: -d.z / h }, reach);
    if (clear < reach) actual = Math.max(0, clear - WALL_MARGIN) / h;
  }
  if (d.y < -1e-4) actual = Math.min(actual, (CEILING_CLEARANCE - focus.y) / -d.y);
  actual = Math.max(MIN_CAMERA_DISTANCE, actual);
  return {
    pos: { x: focus.x - d.x * actual, y: focus.y - d.y * actual, z: focus.z - d.z * actual },
    target: focus,
    dist: actual,
  };
}

export function firstPersonPose(eye: V3, yaw: number, pitch: number): Pose {
  const d = lookDir(yaw, pitch);
  return { pos: eye, target: { x: eye.x + d.x, y: eye.y + d.y, z: eye.z + d.z } };
}

export const SEATED_YAW_RANGE = 1.75;
export const SEATED_PITCH_MIN = -0.9;
export const SEATED_PITCH_MAX = 0.6;

/** 入座时视线只能在座位朝向左右约 100°、上下有限的范围内。 */
export function clampSeatedLook(yaw: number, pitch: number, seatYaw: number): { yaw: number; pitch: number } {
  const off = clamp(wrapAngle(yaw - seatYaw), -SEATED_YAW_RANGE, SEATED_YAW_RANGE);
  return { yaw: seatYaw + off, pitch: clamp(pitch, SEATED_PITCH_MIN, SEATED_PITCH_MAX) };
}

/**
 * 坐着的第三人称镜头避让什么（buildNav 的选项）：全高的墙、门洞也算墙（镜头不穿过门洞跑到别的房间、隔着门框看人），
 * 以及 1.2 m 以上的家具：书架、梯子（长桌北侧座位的身后 3.5 m 就是书架的立面）、落地灯（1.6 m）、两盆龟背竹（1.3 m）。
 * 细高的灯和植物也算：镜头连线穿过它们时，画面正中就竖着一根灯杆或一丛叶子（2026-11-28 第二轮：沙发 A 2 号原来隔着落地灯看人）。
 * 走路时的镜头照旧只避墙（wallNav）。
 */
export const SEAT_CAMERA_NAV = { radius: 0.2, wallsOnly: true, solidDoors: true, tallObstacles: 1.2 } as const;

/** 坐着的第三人称镜头：身后贴墙时依次试的偏转角（弧度，左右各试一次），最大约 80°。 */
export const SEAT_VIEW_OFFSETS = [0, 0.35, 0.7, 1.05, 1.4] as const;
/** 身后、侧后方都放不下镜头时（背靠墙的沙发、扶手椅）再试的侧前方偏角：最大约 137°，从前侧方看四分之三侧脸。 */
export const SEAT_VIEW_FRONT_OFFSETS = [1.75, 2.1, 2.4] as const;
/** 坐着的第三人称镜头依次试的俯仰：先是第三人称默认，都不行再抬高镜头往下看（越过邻座的头）。 */
export const SEAT_VIEW_PITCHES = [-0.25, -0.5] as const;
/** 坐着的第三人称镜头：这么远（米，玩家的缩放更近时按缩放）就算"身后有地方"，不再往一侧偏。 */
export const SEAT_VIEW_CLEAR = 1.8;
/** 别的座位上（可能坐着人）的头按这么大的球算（米）：镜头和注视点之间的连线不穿过它。 */
export const SEAT_VIEW_HEAD_R = 0.4;
/** 细杆（阳伞的杆这种不在布局障碍物里的）外面再留这么多（米）：镜头连线的水平投影离杆至少 r + 这么多。 */
export const SEAT_VIEW_COLUMN_MARGIN = 0.2;

/** 竖直的细杆：水平位置和半径（米），从地面一直到镜头以上。 */
export type Column = { x: number; z: number; r: number };

/**
 * 从 focus 沿视线反方向（镜头那一侧）最多 dist 米，连线在哪里碰到某个头（球心 heads、半径 SEAT_VIEW_HEAD_R）
 * 或某根细杆（columns，按水平距离算）之前停下。
 */
function clearOfHeads(focus: V3, yaw: number, pitch: number, dist: number, heads: readonly V3[], columns: readonly Column[]): number {
  const d = lookDir(yaw, pitch);
  let out = dist;
  for (const h of heads) {
    const t = clamp(-(h.x - focus.x) * d.x - (h.y - focus.y) * d.y - (h.z - focus.z) * d.z, 0, dist);
    const px = focus.x - d.x * t - h.x;
    const py = focus.y - d.y * t - h.y;
    const pz = focus.z - d.z * t - h.z;
    if (px * px + py * py + pz * pz < SEAT_VIEW_HEAD_R * SEAT_VIEW_HEAD_R) out = Math.min(out, Math.max(0, t - SEAT_VIEW_HEAD_R));
  }
  const hl = Math.hypot(d.x, d.z);
  if (hl > 1e-6)
    for (const c of columns) {
      const ux = -d.x / hl;
      const uz = -d.z / hl; // 水平方向上从注视点指向镜头
      const reach = dist * hl;
      const s = clamp((c.x - focus.x) * ux + (c.z - focus.z) * uz, 0, reach);
      const r = c.r + SEAT_VIEW_COLUMN_MARGIN;
      if (Math.hypot(focus.x + ux * s - c.x, focus.z + uz * s - c.z) < r) out = Math.min(out, Math.max(0, s - r) / hl);
    }
  return out;
}

/**
 * 坐着的第三人称镜头在哪个方向（视线 yaw）、什么俯仰：默认就在身后（seatYaw）、第三人称默认俯仰。身后的墙（沙发、扶手椅靠着墙，
 * 躺椅背后是玻璃立面）、高家具、细杆（columns）或者邻座的头（heads：别的座位上坐着的人的头的位置）让镜头离注视点不到 SEAT_VIEW_CLEAR 时，
 * 按 SEAT_VIEW_OFFSETS 由小到大往一侧偏，取第一个够远的；同一偏角两侧都够远时取更远的那侧，一样远取负的那侧（镜头在坐着的人右后方）。
 * 默认俯仰下哪个方向都不够远时，抬高镜头（SEAT_VIEW_PITCHES 的下一个）再找一遍；还不行再按同样的顺序试侧前方（SEAT_VIEW_FRONT_OFFSETS）；
 * 都不够远就取最远的那个。nav 用 SEAT_CAMERA_NAV 建的那张，和坐着时镜头的推近一致。
 */
export function seatView(focus: V3, seatYaw: number, dist: number, nav: Nav, heads: readonly V3[] = [], columns: readonly Column[] = []): { yaw: number; pitch: number } {
  const want = Math.min(dist, SEAT_VIEW_CLEAR);
  let best = { yaw: seatYaw, pitch: SEAT_VIEW_PITCHES[0] as number };
  let bestDist = -1;
  for (const offsets of [SEAT_VIEW_OFFSETS, SEAT_VIEW_FRONT_OFFSETS] as const) {
    for (const pitch of SEAT_VIEW_PITCHES) {
      for (const off of offsets) {
        let here = seatYaw;
        let hereDist = -1;
        for (const s of off === 0 ? [0] : [-1, 1]) {
          const yaw = seatYaw + off * s;
          const d = clearOfHeads(focus, yaw, pitch, thirdPersonPose(focus, yaw, pitch, dist, nav).dist, heads, columns);
          if (d > hereDist + 1e-6) {
            here = yaw;
            hereDist = d;
          }
        }
        if (hereDist >= want - 1e-6) return { yaw: wrapAngle(here), pitch };
        if (hereDist > bestDist + 1e-6) {
          best = { yaw: here, pitch };
          bestDist = hereDist;
        }
      }
    }
  }
  return { yaw: wrapAngle(best.yaw), pitch: best.pitch };
}

/**
 * 主相机的垂直视野（2026-11-28 手机与平板适配）：平时 60°；画面窄到水平视野不到 MIN_HFOV_DEG 时（竖屏），垂直视野放大到水平视野正好是下限，
 * 最多 MAX_VFOV_DEG（再大边上拉伸得厉害）。桌面和横屏（宽高比 ≥ 约 1.11）都还是 60°，桌面的截图和帧哈希不变。
 * 竖屏手机 390 × 844（宽高比 0.462）：垂直 60° 时水平只有 29.9°，坐在窗边只看得到窗框；按这里算是垂直 MAX_VFOV_DEG、水平约 58°。
 * 平板竖屏 768 × 1024（0.75）：垂直约 80°、水平 64°。
 */
export const BASE_VFOV_DEG = 60;
export const MIN_HFOV_DEG = 64;
export const MAX_VFOV_DEG = 100;
const DEG = Math.PI / 180;

/** 给定垂直视野和宽高比的水平视野（度）。 */
export const horizontalFov = (vfovDeg: number, aspect: number): number => (2 * Math.atan(Math.tan((vfovDeg * DEG) / 2) * aspect)) / DEG;

/** 这个宽高比下主相机用的垂直视野（度）。 */
export function verticalFovFor(aspect: number): number {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return BASE_VFOV_DEG;
  if (horizontalFov(BASE_VFOV_DEG, aspect) >= MIN_HFOV_DEG) return BASE_VFOV_DEG;
  const v = (2 * Math.atan(Math.tan((MIN_HFOV_DEG * DEG) / 2) / aspect)) / DEG;
  return Math.min(MAX_VFOV_DEG, v);
}
