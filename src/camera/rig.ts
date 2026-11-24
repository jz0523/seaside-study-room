import { type Vec2 } from "../layout";
import { type Nav } from "../nav/nav";
import { clamp, clampSeatedLook, distance, firstPersonPose, lookDir, mixPose, thirdPersonPose, type Pose } from "./math";

export type CamMode = "third" | "first";

const DRAG = 0.005; // 弧度 / 像素
const THIRD_PITCH: [number, number] = [-1.1, -0.05];
const FIRST_PITCH: [number, number] = [-1.2, 1.2];
const DIST: [number, number] = [1.6, 5];
const THIRD_DEFAULT_PITCH = -0.35;
const FIRST_DEFAULT_PITCH = -0.1;
const SEATED_DEFAULT_PITCH = -0.12;
const FOLLOW_RATE = 9; // 越大过渡越快；9 约等于 0.5 秒到位
const HIDE_AVATAR_WITHIN = 0.9;
const SHOW_AVATAR_BEYOND = 1.05;
/** 单帧时间步上限（秒），防止切后台回来后一步跳过头。 */
export const MAX_DT = 0.1;
/** 第三人称注视点比眼睛低多少。 */
const FOCUS_DROP = 0.15;
/** 相机被墙推近后，退回原距离的速度（越大越快）。 */
const RELEASE_RATE = 4;

export class CameraRig {
  mode: CamMode = "third";
  yaw = 0;
  dist = 3.6;
  private _pitch = THIRD_DEFAULT_PITCH;
  private thirdPitch = THIRD_DEFAULT_PITCH;
  private seatYaw: number | null = null;
  private blend = 0;
  private curDist: number | null = null;
  private needSnap = true;
  private hidden = false;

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

  /** dx, dy 是指针位移（像素）。第三人称是"绕着角色转"，第一人称是"抓着画面拖"。 */
  drag(dx: number, dy: number): void {
    if (this.mode === "third") {
      this.yaw -= dx * DRAG;
      this.pitch = clamp(this.pitch - dy * DRAG, ...THIRD_PITCH);
      return;
    }
    this.yaw += dx * DRAG;
    this.pitch = clamp(this.pitch + dy * DRAG, ...FIRST_PITCH);
    if (this.seatYaw !== null) {
      const c = clampSeatedLook(this.yaw, this.pitch, this.seatYaw);
      this.yaw = c.yaw;
      this.pitch = c.pitch;
    }
  }

  /** delta 是滚轮像素量，正数拉远。 */
  zoom(delta: number): void {
    this.dist = clamp(this.dist * (1 + delta * 0.001), ...DIST);
  }

  enterSeat(seatYaw: number): void {
    this.seatYaw = seatYaw;
    this.mode = "first";
    this.yaw = seatYaw;
    this.pitch = SEATED_DEFAULT_PITCH;
  }

  leaveSeat(): void {
    this.seatYaw = null;
    this.mode = "third";
    this.pitch = THIRD_DEFAULT_PITCH;
  }

  /** 下一次 update 直接跳到目标位姿，不做过渡。 */
  snap(): void {
    this.curDist = null;
    this.needSnap = true;
  }

  update(dt: number, player: { pos: Vec2; eyeY: number }, wallNav: Nav): { pose: Pose; hideAvatar: boolean } {
    const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
    const eye = { x: player.pos.x, y: player.eyeY, z: player.pos.z };
    const focus = { x: eye.x, y: eye.y - FOCUS_DROP, z: eye.z };

    // 第三人称：距离遇墙立刻收紧，墙让开后缓慢放回；位置随角色刚性跟随。
    const desired = thirdPersonPose(focus, this.yaw, this.thirdPitch, this.dist, wallNav);
    if (this.curDist === null || desired.dist < this.curDist) this.curDist = desired.dist;
    else this.curDist += (desired.dist - this.curDist) * (1 - Math.exp(-step * RELEASE_RATE));
    const d = lookDir(this.yaw, this.thirdPitch);
    const third: Pose = {
      pos: { x: focus.x - d.x * this.curDist, y: focus.y - d.y * this.curDist, z: focus.z - d.z * this.curDist },
      target: focus,
    };

    // 第一人称：视线直接跟手，不做过渡。
    const first = firstPersonPose(eye, this.yaw, this.pitch);

    // 两个模式之间只对混合系数做缓动。
    const goal = this.mode === "first" ? 1 : 0;
    if (this.needSnap) {
      this.blend = goal;
      this.needSnap = false;
    } else {
      this.blend += (goal - this.blend) * (1 - Math.exp(-step * FOLLOW_RATE));
      if (Math.abs(goal - this.blend) < 1e-3) this.blend = goal;
    }
    const pose = mixPose(third, first, this.blend);

    const away = distance(pose.pos, eye);
    if (away < HIDE_AVATAR_WITHIN) this.hidden = true;
    else if (away > SHOW_AVATAR_BEYOND) this.hidden = false;
    return { pose, hideAvatar: this.hidden };
  }
}
