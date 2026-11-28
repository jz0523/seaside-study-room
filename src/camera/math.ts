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
