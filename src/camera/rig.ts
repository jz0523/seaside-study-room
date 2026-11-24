import { type Vec2 } from "../layout";
import { type Nav } from "../nav/nav";
import { clamp, clampSeatedLook, distance, firstPersonPose, mixPose, thirdPersonPose, type Pose } from "./math";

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

export class CameraRig {
  mode: CamMode = "third";
  yaw = 0;
  pitch = THIRD_DEFAULT_PITCH;
  dist = 3.6;
  private seatYaw: number | null = null;
  private current: Pose | null = null;

  toggle(): CamMode {
    this.mode = this.mode === "third" ? "first" : "third";
    this.pitch = this.mode === "third" ? THIRD_DEFAULT_PITCH : FIRST_DEFAULT_PITCH;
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
    this.current = null;
  }

  update(dt: number, player: { pos: Vec2; eyeY: number }, wallNav: Nav): { pose: Pose; hideAvatar: boolean } {
    const eye = { x: player.pos.x, y: player.eyeY, z: player.pos.z };
    const target: Pose =
      this.mode === "first"
        ? firstPersonPose(eye, this.yaw, this.pitch)
        : thirdPersonPose({ x: eye.x, y: eye.y - 0.15, z: eye.z }, this.yaw, this.pitch, this.dist, wallNav);
    const k = this.current ? 1 - Math.exp(-dt * FOLLOW_RATE) : 1;
    this.current = mixPose(this.current ?? target, target, k);
    return { pose: this.current, hideAvatar: distance(this.current.pos, eye) < HIDE_AVATAR_WITHIN };
  }
}
