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
export const FIRST_DEFAULT_PITCH = -0.1;
export const SEATED_DEFAULT_PITCH = -0.12;
/** 第三 / 第一人称过渡（以及入座、起身、切视角时视线转向）用的时间，秒。比入座动画（0.8 s）略短。 */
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

/** 视线的一段"从旧方向缓动到新方向"：旧方向与新方向之差，按 smoothstep 在 BLEND_TIME 内退到 0。 */
type Ease = { yaw: number; pitch: number; t: number };
const easeDone = (): Ease => ({ yaw: 0, pitch: 0, t: 1 });
const easeK = (e: Ease) => 1 - smoothstep(e.t);

/**
 * 镜头。第三人称和第一人称各有自己的一对视线角度（thirdYaw / thirdPitch、firstYaw / firstPitch）；`yaw` / `pitch` 读写的是当前模式那一对。
 * 两种模式之间的过渡混合的是两对角度（加上各自正在缓动的偏移），所以切换、入座、起身时画面都不跳。
 *
 * 入座（2026-11-28 起）：保持当前视角。第一人称入座视线缓动到座位方向、套用座位视线限制；第三人称入座镜头缓动到坐着的人身后
 * （`view`，默认就是座位朝向、第三人称默认俯仰；身后贴墙或隔着邻座时用 math.ts 的 `seatView` 挑一个偏到一侧 / 抬高的方向），距离不变（玩家的缩放）。
 * 坐着时随时可以切换：切到第一人称套用座位视线限制，切回第三人称回到身后。起身也保持视角。
 */
export class CameraRig {
  mode: CamMode = "third";
  dist = THIRD_DEFAULT_DIST;
  private thirdYaw = 0;
  private thirdPitch = THIRD_DEFAULT_PITCH;
  private firstYaw = 0;
  private firstPitch = FIRST_DEFAULT_PITCH;
  private thirdEase: Ease = easeDone();
  private firstEase: Ease = easeDone();
  private seatYaw: number | null = null;
  private seatViewAt: { yaw: number; pitch: number } | null = null;
  private blendT = 0;
  private curDist: number | null = null;
  private needSnap = true;
  private hidden = false;

  /** 当前模式的视线 yaw（键盘走路的方向也按它算）。写入只改当前模式那一份。 */
  get yaw(): number {
    return this.mode === "third" ? this.thirdYaw : this.firstYaw;
  }
  set yaw(v: number) {
    if (this.mode === "third") this.thirdYaw = v;
    else this.firstYaw = v;
  }

  /** 当前模式的俯仰；写入只改当前模式那一份，所以切换瞬间另一种模式的位置不跳。 */
  get pitch(): number {
    return this.mode === "third" ? this.thirdPitch : this.firstPitch;
  }
  set pitch(v: number) {
    if (this.mode === "third") this.thirdPitch = v;
    else this.firstPitch = v;
  }

  /** 坐着时第三人称镜头所在的"身后"方向（视线 yaw）；没坐着是 null。 */
  get seatViewYaw(): number | null {
    return this.seatViewAt?.yaw ?? null;
  }
  /** 坐着时第三人称镜头的俯仰；没坐着是 null。 */
  get seatViewPitch(): number | null {
    return this.seatViewAt?.pitch ?? null;
  }

  toggle(): CamMode {
    if (this.mode === "first") {
      // 回到第三人称：坐着 = 回到身后；站着 = 第一人称看向哪里，镜头就在那个方向的身后
      this.mode = "third";
      this.thirdYaw = this.seatViewAt?.yaw ?? this.firstYaw + this.firstEase.yaw * easeK(this.firstEase);
      this.thirdPitch = this.seatViewAt?.pitch ?? THIRD_DEFAULT_PITCH;
      this.thirdEase = easeDone();
    } else {
      this.mode = "first";
      const fromYaw = this.thirdYaw + this.thirdEase.yaw * easeK(this.thirdEase);
      if (this.seatYaw !== null) {
        const c = clampSeatedLook(fromYaw, SEATED_DEFAULT_PITCH, this.seatYaw);
        this.firstYaw = c.yaw;
        this.firstPitch = c.pitch;
      } else {
        this.firstYaw = fromYaw;
        this.firstPitch = FIRST_DEFAULT_PITCH;
      }
      this.firstEase = easeDone();
    }
    return this.mode;
  }

  /**
   * dx, dy 是指针位移（像素，右、下为正）。两种视角都是"视线跟着鼠标走"：往右拖视线往右转，往下拖视线往下看。
   * 符号：lookDir(yaw) 的水平分量是 (sin yaw, cos yaw)，three.js 相机的屏幕右方是 视线 × 上 = (-cos yaw, 0, sin yaw)
   * = lookDir(yaw - π/2)，所以"往右转"是 yaw 减小；pitch 向上为正，"往下看"是 pitch 减小。
   * 第三人称是绕着角色转（相机在视线反方向上），同样的符号也让视线往右 / 往下。坐着的第三人称不受座位视线限制。
   */
  drag(dx: number, dy: number): void {
    if (this.mode === "third") {
      this.thirdYaw -= dx * DRAG;
      this.thirdPitch = clamp(this.thirdPitch - dy * DRAG, ...THIRD_PITCH);
      return;
    }
    this.firstYaw -= dx * DRAG;
    this.firstPitch = clamp(this.firstPitch - dy * DRAG, ...FIRST_PITCH);
    if (this.seatYaw !== null) {
      const c = clampSeatedLook(this.firstYaw, this.firstPitch, this.seatYaw);
      this.firstYaw = c.yaw;
      this.firstPitch = c.pitch;
    }
  }

  /** delta 是滚轮像素量，正数拉远。 */
  zoom(delta: number): void {
    this.dist = clamp(this.dist * (1 + delta * 0.001), ...THIRD_DIST);
  }

  /**
   * 入座：保持当前视角。seatYaw = 座位朝向（第一人称的视线限制以它为中心）；view = 第三人称时镜头所在的"身后"方向和俯仰
   * （默认 = 座位朝向、第三人称默认俯仰；身后贴墙时见 math.ts 的 seatView）。
   */
  enterSeat(seatYaw: number, view: { yaw: number; pitch: number } = { yaw: seatYaw, pitch: THIRD_DEFAULT_PITCH }): void {
    this.seatYaw = seatYaw;
    this.seatViewAt = { ...view };
    if (this.mode === "first") {
      // 视线从原处出发，缓动到座位方向
      const k = easeK(this.firstEase);
      this.firstEase = { yaw: wrapAngle(this.firstYaw + this.firstEase.yaw * k - seatYaw), pitch: this.firstPitch + this.firstEase.pitch * k - SEATED_DEFAULT_PITCH, t: 0 };
      this.firstYaw = seatYaw;
      this.firstPitch = SEATED_DEFAULT_PITCH;
    } else {
      // 镜头绕着角色转到身后（走短的那一边），俯仰回到第三人称默认
      const k = easeK(this.thirdEase);
      this.thirdEase = { yaw: wrapAngle(this.thirdYaw + this.thirdEase.yaw * k - view.yaw), pitch: this.thirdPitch + this.thirdEase.pitch * k - view.pitch, t: 0 };
      this.thirdYaw = view.yaw;
      this.thirdPitch = view.pitch;
    }
  }

  /** 起身：保持当前视角，去掉座位视线限制。第一人称俯仰缓动回第一人称默认；第三人称镜头留在原处。 */
  leaveSeat(): void {
    this.seatYaw = null;
    this.seatViewAt = null;
    if (this.mode === "first") {
      this.firstEase = { yaw: this.firstEase.yaw * easeK(this.firstEase), pitch: this.firstPitch + this.firstEase.pitch * easeK(this.firstEase) - FIRST_DEFAULT_PITCH, t: 0 };
      this.firstPitch = FIRST_DEFAULT_PITCH;
    }
  }

  /** 下一次 update 直接跳到目标位姿，不做过渡。 */
  snap(): void {
    this.curDist = null;
    this.needSnap = true;
    this.thirdEase = easeDone();
    this.firstEase = easeDone();
  }

  /**
   * seatNav：坐着时第三人称镜头避让的那张图（math.ts 的 SEAT_CAMERA_NAV：墙、门洞、高家具）；不给就和走路时一样只避墙。
   * 起身后换回 wallNav：那张图更宽松，镜头按 RELEASE_RATE 慢慢退回原距离，不跳。
   */
  update(dt: number, player: { pos: Vec2; eyeY: number }, wallNav: Nav, seatNav: Nav = wallNav): { pose: Pose; hideAvatar: boolean } {
    const nav = this.seatYaw !== null ? seatNav : wallNav;
    const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
    const eye = { x: player.pos.x, y: player.eyeY, z: player.pos.z };
    const focus = { x: eye.x, y: eye.y - FOCUS_DROP, z: eye.z };

    // 入座 / 起身 / 切换带来的视线偏移，按同样的缓入缓出形状退到 0。
    this.thirdEase.t = Math.min(1, this.thirdEase.t + step / BLEND_TIME);
    this.firstEase.t = Math.min(1, this.firstEase.t + step / BLEND_TIME);
    const k3 = easeK(this.thirdEase);
    const k1 = easeK(this.firstEase);
    const thirdYaw = this.thirdYaw + this.thirdEase.yaw * k3;
    const thirdPitch = this.thirdPitch + this.thirdEase.pitch * k3;
    const firstYaw = this.firstYaw + this.firstEase.yaw * k1;
    const firstPitch = this.firstPitch + this.firstEase.pitch * k1;

    // 第三人称：距离遇墙立刻收紧，墙让开后缓慢放回；位置随角色刚性跟随。
    const desired = thirdPersonPose(focus, thirdYaw, thirdPitch, this.dist, nav);
    if (this.curDist === null || desired.dist < this.curDist) this.curDist = desired.dist;
    else this.curDist += (desired.dist - this.curDist) * (1 - Math.exp(-step * RELEASE_RATE));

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
    const yawB = thirdYaw + wrapAngle(firstYaw - thirdYaw) * blend;
    const pitchB = thirdPitch + (firstPitch - thirdPitch) * blend;
    const anchor = {
      x: focus.x + (eye.x - focus.x) * blend,
      y: focus.y + (eye.y - focus.y) * blend,
      z: focus.z + (eye.z - focus.z) * blend,
    };
    const want = this.curDist * (1 - blend);
    // 混合后的射线与 curDist 验证过的不是同一条，要重新对墙和天花板验证。
    const d = want <= MIN_CAMERA_DISTANCE ? want : Math.min(want, thirdPersonPose(anchor, yawB, pitchB, want, nav).dist);
    const dir = lookDir(yawB, pitchB);
    const pos = { x: anchor.x - dir.x * d, y: anchor.y - dir.y * d, z: anchor.z - dir.z * d };
    const pose: Pose = { pos, target: { x: pos.x + dir.x, y: pos.y + dir.y, z: pos.z + dir.z } };

    const away = distance(pose.pos, eye);
    if (away < HIDE_AVATAR_WITHIN) this.hidden = true;
    else if (away > SHOW_AVATAR_BEYOND) this.hidden = false;
    return { pose, hideAvatar: this.hidden };
  }
}
