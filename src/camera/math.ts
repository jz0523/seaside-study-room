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

const mix3 = (a: V3, b: V3, k: number): V3 => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k });

export function mixPose(a: Pose, b: Pose, k: number): Pose {
  return { pos: mix3(a.pos, b.pos, k), target: mix3(a.target, b.target, k) };
}
