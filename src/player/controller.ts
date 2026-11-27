import { type Layout, type Seat, type Vec2 } from "../layout";
import { findPath, moveWithSlide, type Nav } from "../nav/nav";

export type Phase = "free" | "path" | "sitting" | "seated" | "standing";
export type PlayerEvent = { type: "arrived" } | { type: "sat"; seatId: string } | { type: "stood"; seatId: string };
export type PlayerState = {
  pos: Vec2;
  yaw: number;
  /** 0 = 站立，1 = 完全坐下；坐下 / 起身过程中在两者之间。 */
  sit: number;
  phase: Phase;
  seatId: string | null;
  moving: boolean;
};

export const WALK_SPEED = 2.2;
export const TURN_RATE = 10;
/** 单次 update 的时间步上限（秒）。 */
export const MAX_DT = 0.1;
const SIT_TIME = 0.8;
const STAND_TIME = 0.6;

const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function turnToward(current: number, target: number, maxStep: number): number {
  const d = wrap(target - current);
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}

export class PlayerController {
  /**
   * 原地更新；每次移动都会换一个新的 `state.pos` 对象。
   * 每帧重新读取 `state`，不要缓存 `pos`。
   */
  readonly state: PlayerState;
  private path: Vec2[] = [];
  private seat: Seat | null = null;
  private input: Vec2 = { x: 0, z: 0 };
  private t = 0;
  private from: { pos: Vec2; yaw: number };
  private faceTarget: number | null = null;

  constructor(
    private readonly nav: Nav,
    private readonly layout: Layout,
  ) {
    const { pos, yaw } = layout.spawn;
    this.state = { pos: { ...pos }, yaw, sit: 0, phase: "free", seatId: null, moving: false };
    this.from = { pos: { ...pos }, yaw };
  }

  /** 世界坐标系下的期望移动方向，模长 ≤ 1。 */
  setMoveInput(x: number, z: number): void {
    this.input = { x, z };
  }

  private get canStartWalk(): boolean {
    return this.state.phase === "free" || this.state.phase === "path";
  }

  /**
   * 寻路走到地面上的一点。目标不可达，或玩家正在坐下 / 坐着 / 起身时返回 false。
   * 走路途中再次调用会替换当前目标；之后任何一次带键盘输入的 update 会悄悄取消路径（取消不发事件）。
   */
  walkTo(target: Vec2): boolean {
    if (!this.canStartWalk) return false;
    const path = findPath(this.nav, this.state.pos, target);
    if (!path) return false;
    this.path = path;
    this.seat = null;
    this.state.phase = "path";
    return true;
  }

  /**
   * 走到座位的 approach 点再坐下。座位不存在、不可达，或玩家正在坐下 / 坐着 / 起身时返回 false。
   * 走路途中再次调用会替换当前目标；键盘输入取消路径的规则同 walkTo（取消不发事件）。
   */
  sitAt(seatId: string): boolean {
    if (!this.canStartWalk) return false;
    const seat = this.layout.seats.find((s) => s.id === seatId);
    if (!seat) return false;
    const path = findPath(this.nav, this.state.pos, seat.approach);
    if (!path) return false;
    this.path = path;
    this.seat = seat;
    this.state.phase = "path";
    return true;
  }

  /**
   * 站着不动时慢慢转向 yaw（M4 批次 D：走到茶水台 / 分享墙之后面朝它）。只在 `free` 阶段生效；之后一有键盘输入或开始走路就作废。
   */
  face(yaw: number): boolean {
    if (this.state.phase !== "free") return false;
    this.faceTarget = yaw;
    return true;
  }

  /** 取消正在走的路（`path` → `free`，不发事件）。M4 批次 D：打开主页时停下来。其他阶段返回 false。 */
  stop(): boolean {
    if (this.state.phase !== "path") return false;
    this.state.phase = "free";
    this.state.moving = false;
    this.path = [];
    this.seat = null;
    return true;
  }

  /** 只有在 `seated` 阶段才生效，其他阶段返回 false 且不改变状态。 */
  stand(): boolean {
    if (this.state.phase !== "seated") return false;
    this.state.phase = "standing";
    this.t = 0;
    return true;
  }

  /**
   * dt 单位为秒。非正数或 NaN 的步长被忽略（返回 []）；步长会被限制到 MAX_DT，
   * 需要模拟更长时间的调用方应多次调用 update。
   */
  update(dt: number): PlayerEvent[] {
    if (!(dt > 0)) return [];
    dt = Math.min(dt, MAX_DT);
    const events: PlayerEvent[] = [];
    const s = this.state;
    const mag = Math.hypot(this.input.x, this.input.z);

    if (s.phase === "path" && mag > 0.01) {
      s.phase = "free";
      this.path = [];
      this.seat = null;
    }

    if (s.phase !== "free") this.faceTarget = null;
    if (s.phase === "free") {
      s.moving = false;
      if (mag > 0.01) {
        this.faceTarget = null;
        const k = (WALK_SPEED * dt) / Math.max(1, mag);
        const next = moveWithSlide(this.nav, s.pos, this.input.x * k, this.input.z * k);
        s.moving = next !== s.pos;
        s.pos = next;
        s.yaw = turnToward(s.yaw, Math.atan2(this.input.x, this.input.z), TURN_RATE * dt);
      } else if (this.faceTarget !== null) {
        s.yaw = turnToward(s.yaw, this.faceTarget, TURN_RATE * dt);
        if (Math.abs(wrap(this.faceTarget - s.yaw)) < 1e-6) this.faceTarget = null;
      }
    } else if (s.phase === "path") {
      s.moving = true;
      let remaining = WALK_SPEED * dt;
      let heading: number | null = null; // 本帧最后实际走过的那一段的朝向
      while (remaining > 0 && this.path.length) {
        const target = this.path[0]!;
        const dx = target.x - s.pos.x;
        const dz = target.z - s.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-6) heading = Math.atan2(dx, dz);
        if (d <= remaining) {
          s.pos = { ...target };
          remaining -= d;
          this.path.shift();
        } else {
          s.pos = { x: s.pos.x + (dx / d) * remaining, z: s.pos.z + (dz / d) * remaining };
          remaining = 0;
        }
      }
      if (heading !== null) s.yaw = turnToward(s.yaw, heading, TURN_RATE * dt);
      if (!this.path.length) {
        s.moving = false;
        if (this.seat) {
          s.phase = "sitting";
          s.seatId = this.seat.id;
          this.t = 0;
          this.from = { pos: { ...s.pos }, yaw: s.yaw };
        } else {
          s.phase = "free";
          events.push({ type: "arrived" });
        }
      }
    } else if (s.phase === "sitting") {
      const seat = this.seat!;
      this.t += dt / SIT_TIME;
      if (this.t >= 1) {
        s.pos = { ...seat.pos };
        s.yaw = seat.yaw;
        s.sit = 1;
        s.phase = "seated";
        events.push({ type: "sat", seatId: seat.id });
      } else {
        const e = smooth(this.t);
        s.pos = { x: mix(this.from.pos.x, seat.pos.x, e), z: mix(this.from.pos.z, seat.pos.z, e) };
        s.yaw = this.from.yaw + wrap(seat.yaw - this.from.yaw) * e;
        s.sit = e;
      }
    } else if (s.phase === "standing") {
      const seat = this.seat!;
      this.t += dt / STAND_TIME;
      if (this.t >= 1) {
        s.pos = { ...seat.approach };
        s.sit = 0;
        s.phase = "free";
        s.seatId = null;
        this.seat = null;
        events.push({ type: "stood", seatId: seat.id });
      } else {
        const e = smooth(this.t);
        s.pos = { x: mix(seat.pos.x, seat.approach.x, e), z: mix(seat.pos.z, seat.approach.z, e) };
        s.sit = 1 - e;
      }
    }
    return events;
  }
}
