import { type Vec2 } from "../layout";
import { type Nav } from "../nav/nav";
import { MIN_CAMERA_DISTANCE, clamp, clampSeatedLook, distance, lookDir, thirdPersonPose, wrapAngle, type Pose } from "./math";

export type CamMode = "third" | "first";

const DRAG = 0.005; // 弧度 / 像素
const THIRD_PITCH: [number, number] = [-1.1, -0.05];
const FIRST_PITCH: [number, number] = [-1.2, 1.2];
/** 第三人称镜头距离的范围（米，滚轮缩放）。 */
export const THIRD_DIST: [number, number] = [1.6, 5];
export const THIRD_DEFAULT_PITCH = -0.25;
/** 第三人称默认镜头距离（米）。 */
export const THIRD_DEFAULT_DIST = 3.6;
const FIRST_DEFAULT_PITCH = -0.1;
export const SEATED_DEFAULT_PITCH = -0.12;
/** 第三 / 第一人称过渡（以及入座时视线转向）用的时间，秒。比入座动画（0.8 s）略短。 */
export const BLEND_TIME = 0.7;
const smoothstep = (t: number) => t * t * (3 - 2 * t);
const HIDE_AVATAR_WITHIN = 0.9;
const SHOW_AVATAR_BEYOND = 1.05;
/** 单帧时间步上限（秒），防止切后台回来后一步跳过头。 */
export const MAX_DT = 0.1;
/** 第三人称注视点比眼睛低多少。 */
export const FOCUS_DROP = 0.15;
/** 相机被墙推近后，退回原距离的速度（越大越快）。 */
const RELEASE_RATE = 4;

export class CameraRig {
  mode: CamMode = "third";
  dist = THIRD_DEFAULT_DIST;
  private _yaw = 0;
  private thirdYaw = 0;
  private offset0 = { yaw: 0, pitch: 0 };
  private offsetT = 1;
  private _pitch = THIRD_DEFAULT_PITCH;
  private thirdPitch = THIRD_DEFAULT_PITCH;
  private seatYaw: number | null = null;
  private blendT = 0;
  private curDist: number | null = null;
  private needSnap = true;
  private hidden = false;

  /** 同 pitch：第三人称下写入 yaw 会同步到第三人称分量。 */
  get yaw(): number {
    return this._yaw;
  }
  set yaw(v: number) {
    this._yaw = v;
    if (this.mode === "third") this.thirdYaw = v;
  }

  /** 第三人称下写入 pitch 会同步到第三人称分量；第一人称下不会，所以切换瞬间第三人称位置不跳。 */
  get pitch(): number {
    return this._pitch;
  }
  set pitch(v: number) {
    this._pitch = v;
    if (this.mode === "third") this.thirdPitch = v;
  }

  toggle(): CamMode {
    this.mode = this.mode === "third" ? "first" : "third";
    if (this.mode === "third") {
      this.yaw = this.yaw;
      this.pitch = THIRD_DEFAULT_PITCH;
    } else if (this.seatYaw !== null) {
      const c = clampSeatedLook(this.yaw, SEATED_DEFAULT_PITCH, this.seatYaw);
      this.yaw = c.yaw;
      this.pitch = c.pitch;
    } else {
      this.pitch = FIRST_DEFAULT_PITCH;
    }
    return this.mode;
  }

  /**
   * dx, dy 是指针位移（像素，右、下为正）。两种视角都是"视线跟着鼠标走"：往右拖视线往右转，往下拖视线往下看。
   * 符号：lookDir(yaw) 的水平分量是 (sin yaw, cos yaw)，three.js 相机的屏幕右方是 视线 × 上 = (-cos yaw, 0, sin yaw)
   * = lookDir(yaw - π/2)，所以"往右转"是 yaw 减小；pitch 向上为正，"往下看"是 pitch 减小。
   * 第三人称是绕着角色转（相机在视线反方向上），同样的符号也让视线往右 / 往下。
   */
  drag(dx: number, dy: number): void {
    if (this.mode === "third") {
      this.yaw -= dx * DRAG;
      this.pitch = clamp(this.pitch - dy * DRAG, ...THIRD_PITCH);
      return;
    }
    this.yaw -= dx * DRAG;
    this.pitch = clamp(this.pitch - dy * DRAG, ...FIRST_PITCH);
    if (this.seatYaw !== null) {
      const c = clampSeatedLook(this.yaw, this.pitch, this.seatYaw);
      this.yaw = c.yaw;
      this.pitch = c.pitch;
    }
  }

  /** delta 是滚轮像素量，正数拉远。 */
  zoom(delta: number): void {
    this.dist = clamp(this.dist * (1 + delta * 0.001), ...THIRD_DIST);
  }

  enterSeat(seatYaw: number): void {
    if (this.mode === "first") {
      // 已在第一人称：视线从原处出发，缓动到座位方向。
      this.offset0 = { yaw: wrapAngle(this.yaw - seatYaw), pitch: this.pitch - SEATED_DEFAULT_PITCH };
      this.offsetT = 0;
    }
    this.seatYaw = seatYaw;
    this.mode = "first";
    this.yaw = seatYaw;
    this.pitch = SEATED_DEFAULT_PITCH;
  }

  leaveSeat(): void {
    this.seatYaw = null;
    this.mode = "third";
    this.yaw = this.yaw;
    this.pitch = THIRD_DEFAULT_PITCH;
  }

  /** 下一次 update 直接跳到目标位姿，不做过渡。 */
  snap(): void {
    this.curDist = null;
    this.needSnap = true;
    this.offsetT = 1;
  }

  update(dt: number, player: { pos: Vec2; eyeY: number }, wallNav: Nav): { pose: Pose; hideAvatar: boolean } {
    const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
    const eye = { x: player.pos.x, y: player.eyeY, z: player.pos.z };
    const focus = { x: eye.x, y: eye.y - FOCUS_DROP, z: eye.z };

    // 第三人称：距离遇墙立刻收紧，墙让开后缓慢放回；位置随角色刚性跟随。
    const desired = thirdPersonPose(focus, this.thirdYaw, this.thirdPitch, this.dist, wallNav);
    if (this.curDist === null || desired.dist < this.curDist) this.curDist = desired.dist;
    else this.curDist += (desired.dist - this.curDist) * (1 - Math.exp(-step * RELEASE_RATE));

    // 入座时从第一人称带来的视线偏移，按同样的缓入缓出形状退到 0。
    this.offsetT = Math.min(1, this.offsetT + step / BLEND_TIME);
    const offK = 1 - smoothstep(this.offsetT);
    const offYaw = this.offset0.yaw * offK;
    const offPitch = this.offset0.pitch * offK;

    // 两个模式之间：blendT 线性走，blend 取 smoothstep（缓入缓出）。
    const goal = this.mode === "first" ? 1 : 0;
    if (this.needSnap) {
      this.blendT = goal;
      this.needSnap = false;
    } else {
      const inc = step / BLEND_TIME;
      this.blendT = goal > this.blendT ? Math.min(goal, this.blendT + inc) : Math.max(goal, this.blendT - inc);
    }
    const blend = smoothstep(this.blendT);

    // 混合的是视线角度、锚点和距离，而不是两个世界坐标点。
    const firstYaw = this.yaw + offYaw;
    const firstPitch = this.pitch + offPitch;
    const yawB = this.thirdYaw + wrapAngle(firstYaw - this.thirdYaw) * blend;
    const pitchB = this.thirdPitch + (firstPitch - this.thirdPitch) * blend;
    const anchor = {
      x: focus.x + (eye.x - focus.x) * blend,
      y: focus.y + (eye.y - focus.y) * blend,
      z: focus.z + (eye.z - focus.z) * blend,
    };
    const want = this.curDist * (1 - blend);
    // 混合后的射线与 curDist 验证过的不是同一条，要重新对墙和天花板验证。
    const d = want <= MIN_CAMERA_DISTANCE ? want : Math.min(want, thirdPersonPose(anchor, yawB, pitchB, want, wallNav).dist);
    const dir = lookDir(yawB, pitchB);
    const pos = { x: anchor.x - dir.x * d, y: anchor.y - dir.y * d, z: anchor.z - dir.z * d };
    const pose: Pose = { pos, target: { x: pos.x + dir.x, y: pos.y + dir.y, z: pos.z + dir.z } };

    const away = distance(pose.pos, eye);
    if (away < HIDE_AVATAR_WITHIN) this.hidden = true;
    else if (away > SHOW_AVATAR_BEYOND) this.hidden = false;
    return { pose, hideAvatar: this.hidden };
  }
}
