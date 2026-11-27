/**
 * NPC 模拟器（M4 批次 C；规格 6.3）。纯逻辑：不依赖 three.js 和 DOM；时间由调用方传进来（应用层从 app/clock.ts 取），
 * 寻路是注入的函数（应用层给 nav/nav.ts 的 findPath，和玩家同一张可走网格）。
 *
 * ── 每个 NPC 的循环（阶段、转换条件、时长）──
 *   focus    坐在自己的学习座位（home）上写字，状态"专注"。时长 FOCUS_MS（20–50 分钟）。
 *            到点 → 选一个休息去处：空着的休息位（座位表 canTake：没人坐、没人保留、没人"前往中"）或茶水台（同一时刻只有一个 NPC 在那儿）。
 *            一个都没有 → 专注再延长 2–5 分钟。
 *            有 → 学习座位改成"保留"（seats.leave(home, holdMs)，holdMs = 走过去 + 休息 + 走回来 + 2 分钟，桌上自动摆占座道具），
 *                 休息位先 claim（"前往中"，别人不能选），进入 toBreak。
 *   toBreak  起身（0.6 s）→ 沿寻路的路径走过去（NPC_WALK_SPEED，比玩家慢一点）→ 入座（0.8 s；去茶水台则走到站位点为止）。
 *            到 → 休息位 seats.sit；进入 break。
 *   break    坐在休息位上（沙发 / 懒人沙发 / 吧台凳 / 躺椅的坐姿），或在茶水台前站着喝茶（drinking）。状态"休息"。时长 BREAK_MS（3–8 分钟）。
 *            到点 → 休息位释放，进入 toSeat。
 *   toSeat   起身 → 走回自己的学习座位 → 入座。到 → seats.sit(home)（座位一直是他保留着的）；进入 focus，专注计时从坐下那一刻重新开始。
 *            万一座位没了（保留被别处释放、又被人坐了）→ 走到最近的空学习座位，把那里当新的 home。
 *
 * ── 以时间戳推进 ──
 * 每个阶段有开始和结束的时间戳；update(now) 按时间顺序处理所有已经到点的转换（多个 NPC 之间也按时间先后，先到点的先选座位），
 * 位置和动作是"这一刻在这个阶段里应该在哪"的函数（走路 = 路径上 (now − 起步) × 速度 处），不按帧累计。
 * 标签页在后台很久（两次 update 之间隔了 SNAP_GAP_MS 以上）再回来时：已经过去的阶段直接按时间戳结算；落在走路途中的，
 * 直接放到目的地、进入下一个阶段（下一阶段的结束时刻仍按原计划算）——不会看到一群人从半路接着走，也不会乱跳。
 *
 * ── 加载时"进行到一半"──
 * NPC_START 是每个 NPC 一开始在哪：约 2/3 坐在学习座位上专注（已经专注了随机的一段），其余在休息位或茶水台休息（学习座位保留着）。
 * 同一个种子总是同一个开局（reset(now) 回到它：截图模式靠它让 NPC 摆在确定的位置）。
 */
import { type Layout, type Seat, type Vec2 } from "../layout";
import { type Lang } from "../i18n/strings";
import { type NpcProfile, NPC_SEED, npcFocusText, npcName } from "../game/npcs";
import { createRng } from "../game/rng";
import { type Actor, emptyActor } from "./actor";
import { type SeatTable } from "./seats";

const MIN = 60_000;
/** NPC 走路的速度（米 / 秒）：玩家是 2.2，NPC 慢一点，看起来更悠闲。 */
export const NPC_WALK_SPEED = 1.8;
/** 入座 / 起身的时长（和玩家控制器的 SIT_TIME / STAND_TIME 一样）。 */
export const NPC_SIT_MS = 800;
export const NPC_STAND_MS = 600;
export const FOCUS_MS = { min: 20 * MIN, max: 50 * MIN } as const;
export const BREAK_MS = { min: 3 * MIN, max: 8 * MIN } as const;
/** 没有空的休息去处时专注再延长多久。 */
export const RETRY_MS = { min: 2 * MIN, max: 5 * MIN } as const;
/** 学习座位的保留时长在"走过去 + 休息 + 走回来"之外再多留这么久。 */
export const HOLD_MARGIN_MS = 2 * MIN;
/** 两次 update 之间隔了这么久以上 = 标签页在后台待过：落在走路途中的 NPC 直接放到目的地。 */
export const SNAP_GAP_MS = 2000;
/** 转身速度（弧度 / 秒；和玩家一样）。 */
const TURN_RATE = 10;
/** 茶水台在座位表之外：用这个 id 记"谁在茶水台"。 */
export const TEA = "tea";

/**
 * 开局：第 i 个 NPC 的学习座位，和它一开始在哪休息（不写 = 坐在学习座位上专注；"tea" = 茶水台；否则是休息位 id）。
 * 前 6 个（NPC_COUNT = 6）：4 个专注，长桌 B 的南北两侧（北侧中间、南侧东头）和窗边 6、8 号；2 个在休息室（沙发 A 和懒人沙发 2 号；
 * 茶水台开局空着——站在那儿的人正挡在 lounge-window 机位的镜头前），他们的学习座位（长桌 B 南侧西头、窗边 1 号）上摆着占座道具。
 * 懒人沙发选 2 号（西边那只）不选 1 号（M5 最终验收）：1 号在 seated-sofa（坐 sofaA-2）视线正前方偏右 17°，那人的后脑和气泡正好挡住门洞里的海和帆船。
 * 规则（npc.test.ts 有断言）：FIRST_PERSON_REST_SEATS 的眼点朝座位朝向看，水平 ±VIEW_CENTER_DEG 以内没有开局 NPC 的头。
 * 不占出生点正前方的窗边 3、4、5 号（玩家第一眼最想坐的地方；第三人称机位正对着它们）。
 * 长桌 A 开局没人（界面 critic 第 1 轮）：第一人称的演示座位 tblA-n-2（seated-longtable、ui-focus-hud / ui-still-there）就在长桌 A 上，
 * 原来坐在南侧东头（tblA-s-3）的人离那双眼睛 2.25 m、在视线左前方 32°，头挡住了左边约四分之一的窗景——"坐下能看到海"是卖点。
 * 规则（npc.test.ts 有断言）：从 FIRST_PERSON_SEATS 的眼点朝座位朝向看，水平 ±40°、2.5 m 以内没有开局 NPC 的头；
 * 这些座位的正对面、同一张桌子上相邻的座位开局也不坐人。
 * 后 8 个只在 NPC_COUNT 调大时用（4–14 可调）。
 */
export const NPC_START: readonly { seat: string; rest?: string }[] = [
  { seat: "tblB-s-3" },
  { seat: "tblB-n-2" },
  { seat: "win-6" },
  { seat: "win-8" },
  { seat: "tblB-s-1", rest: "sofaA-1" },
  { seat: "win-1", rest: "bean-2" },
  { seat: "read-w" },
  { seat: "tblA-n-1" },
  { seat: "win-7", rest: "sofaB-1" },
  { seat: "tblB-s-3" },
  { seat: "read-n" },
  { seat: "win-2", rest: "stool-2" },
  { seat: "tblA-n-3" },
  { seat: "tblB-n-1", rest: "lounger-2" },
];

/**
 * 第一人称截图和演示用的座位：seated-window / ui-focus-card / ui-done-ask / ui-stamp 坐 win-4（也正是出生点正前方的窗边座位），
 * seated-longtable / ui-focus-hud / ui-still-there 坐 tblA-n-2（app/shots.ts、app/uiShots.ts）。开局时它们的视线里不坐人（见 NPC_START）。
 */
export const FIRST_PERSON_SEATS = ["win-4", "tblA-n-2"] as const;

/**
 * 休息位上的第一人称截图座位：seated-sofa 坐 sofaA-2（app/shots.ts）。坐在沙发上往外看，画面正中是门洞里的海和帆船：
 * 开局时它朝向的水平 ±VIEW_CENTER_DEG 以内没有开局 NPC 的头（连头的大小一起算）。视野边上可以有人（休息室里看得到有人在休息）。
 */
export const FIRST_PERSON_REST_SEATS = ["sofaA-2"] as const;
export const VIEW_CENTER_DEG = 15;

export type NpcPhase = "focus" | "toBreak" | "break" | "toSeat";
type Stop = { id: string; seat: Seat | null; at: Vec2; yaw: number };
type Route = { points: readonly Vec2[]; cum: readonly number[]; length: number };
type Leg = { from: Stop; to: Stop; route: Route; startMs: number; standEnd: number; walkEnd: number; endMs: number };

type Npc = {
  profile: NpcProfile;
  actor: Actor;
  rng: () => number;
  phase: NpcPhase;
  endMs: number;
  home: Seat;
  stop: Stop | null;
  leg: Leg | null;
  breakMs: number;
};

export type NpcInfo = { id: string; phase: NpcPhase; home: string; stop: string | null; endMs: number; pose: Actor["pose"]; seatId: string | null; status: Actor["status"]; x: number; z: number };

export type NpcSim = {
  /** 每个 NPC 一个 Actor（同一批对象，update 就地改）。 */
  readonly actors: readonly Actor[];
  /** 推进到 now（dt：这一帧的秒数，只用来平滑转身）。有 NPC 换了阶段时返回 true（调用方据此刷新气泡文字）。 */
  update(now: number, dt: number): boolean;
  /** 回到开局（同一个种子 → 同一个开局），以 now 为"现在"。先释放这些 NPC 在座位表里的全部记录。 */
  reset(now: number): void;
  /** 名字和专注内容按语言显示。 */
  setLang(lang: Lang): void;
  info(): NpcInfo[];
};

export type NpcSimOptions = {
  profiles: readonly NpcProfile[];
  layout: Pick<Layout, "seats" | "spots">;
  seats: SeatTable;
  /** 寻路（和玩家同一张网格）：from → to 的折线（不含起点）；走不到 = null。 */
  path(from: Vec2, to: Vec2): Vec2[] | null;
  now: number;
  lang: Lang;
  seed?: number;
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const between = (rng: () => number, r: { min: number; max: number }) => r.min + (r.max - r.min) * rng();

export function createNpcSim(opts: NpcSimOptions): NpcSim {
  const { layout, seats } = opts;
  const seed = opts.seed ?? NPC_SEED;
  let lang = opts.lang;
  const seatOf = new Map(layout.seats.map((s) => [s.id, s]));
  const studySeats = layout.seats.filter((s) => s.kind === "study");
  const restSeats = layout.seats.filter((s) => s.kind === "rest");
  const teaSpot = layout.spots.find((s) => s.id === "tea") ?? null;
  const seatStop = (seat: Seat): Stop => ({ id: seat.id, seat, at: seat.approach, yaw: seat.yaw });
  const teaStop: Stop | null = teaSpot ? { id: TEA, seat: null, at: teaSpot.stand, yaw: teaSpot.yaw } : null;
  const stopById = (id: string): Stop | null => (id === TEA ? teaStop : seatOf.has(id) ? seatStop(seatOf.get(id)!) : null);

  // 路线缓存：同一对起止点只寻路一次（寻路只在阶段转换时发生，从不每帧发）
  const routes = new Map<string, Route>();
  const routeOf = (a: Stop, b: Stop): Route => {
    const key = `${a.id}>${b.id}`;
    let r = routes.get(key);
    if (!r) {
      const pts = [a.at, ...(opts.path(a.at, b.at) ?? [b.at])];
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
      r = { points: pts, cum, length: cum[cum.length - 1]! };
      routes.set(key, r);
    }
    return r;
  };
  const legOf = (from: Stop, to: Stop, startMs: number, stand = from.seat !== null): Leg => {
    const route = routeOf(from, to);
    const standEnd = startMs + (stand ? NPC_STAND_MS : 0);
    const walkEnd = standEnd + (route.length / NPC_WALK_SPEED) * 1000;
    return { from, to, route, startMs, standEnd, walkEnd, endMs: walkEnd + (to.seat ? NPC_SIT_MS : 0) };
  };
  /** 一段路从起步到坐下要多久（不实际出发；保留时长用）。 */
  const legMs = (from: Stop, to: Stop) => {
    const l = legOf(from, to, 0);
    return l.endMs - l.startMs;
  };

  let npcs: Npc[] = [];
  let lastNow = opts.now;
  const teaTaken = (except: Npc) => npcs.some((n) => n !== except && n.stop?.id === TEA && (n.phase === "toBreak" || n.phase === "break"));

  const writeText = (n: Npc) => {
    n.actor.name = npcName(n.profile, lang);
    n.actor.focusText = n.phase === "focus" ? npcFocusText(n.profile, lang) : null;
  };

  /** 静止阶段的样子（focus / break）。 */
  const writeStill = (n: Npc, dt: number) => {
    const a = n.actor;
    a.speed = 0;
    if (n.phase === "focus") {
      const s = n.home;
      a.pos.x = s.pos.x;
      a.pos.z = s.pos.z;
      a.yaw = s.yaw;
      a.pose = "seated";
      a.seatId = s.id;
      a.sit = 1;
      a.status = "focus";
      return;
    }
    const stop = n.stop!;
    a.status = "rest";
    if (stop.seat) {
      a.pos.x = stop.seat.pos.x;
      a.pos.z = stop.seat.pos.z;
      a.yaw = stop.seat.yaw;
      a.pose = "seated";
      a.seatId = stop.seat.id;
      a.sit = 1;
    } else {
      a.pos.x = stop.at.x;
      a.pos.z = stop.at.z;
      // 走到茶水台前时朝着走来的方向：连续播放时慢慢转向台面，追赶 / 刚开局时直接朝着台面
      a.yaw = dt > 0 && dt < 0.25 ? turnToward(a.yaw, stop.yaw, TURN_RATE * dt) : stop.yaw;
      a.pose = "drinking";
      a.seatId = null;
      a.sit = 0;
    }
  };

  /** 走路阶段（toBreak / toSeat）在 now 这一刻的样子。 */
  const writeLeg = (n: Npc, now: number, dt: number) => {
    const a = n.actor;
    const l = n.leg!;
    a.status = "rest";
    if (now < l.standEnd && l.from.seat) {
      const s = l.from.seat;
      const e = smooth(clamp01((now - l.startMs) / NPC_STAND_MS));
      a.pos.x = s.pos.x + (s.approach.x - s.pos.x) * e;
      a.pos.z = s.pos.z + (s.approach.z - s.pos.z) * e;
      a.yaw = s.yaw;
      a.pose = "standing";
      a.seatId = s.id;
      a.sit = 1 - e;
      a.speed = 0;
      return;
    }
    const pts = l.route.points;
    if (now < l.walkEnd) {
      const d = ((now - l.standEnd) / 1000) * NPC_WALK_SPEED;
      const cum = l.route.cum;
      let i = 1;
      while (i < pts.length - 1 && cum[i]! < d) i++;
      const p0 = pts[i - 1]!;
      const p1 = pts[i]!;
      const seg = cum[i]! - cum[i - 1]!;
      const u = seg > 1e-9 ? clamp01((d - cum[i - 1]!) / seg) : 1;
      a.pos.x = p0.x + (p1.x - p0.x) * u;
      a.pos.z = p0.z + (p1.z - p0.z) * u;
      const heading = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      a.yaw = a.pose === "walk" && dt > 0 && dt < 0.25 ? turnToward(a.yaw, heading, TURN_RATE * dt) : heading;
      a.pose = "walk";
      a.seatId = null;
      a.sit = 0;
      a.speed = NPC_WALK_SPEED;
      return;
    }
    const s = l.to.seat;
    const last = pts[pts.length - 1]!;
    if (!s) {
      a.pos.x = last.x;
      a.pos.z = last.z;
      a.pose = "idle";
      a.seatId = null;
      a.sit = 0;
      a.speed = 0;
      return;
    }
    const e = smooth(clamp01((now - l.walkEnd) / NPC_SIT_MS));
    const prev = pts.length > 1 ? pts[pts.length - 2]! : s.pos;
    const arriveYaw = Math.atan2(last.x - prev.x, last.z - prev.z);
    a.pos.x = last.x + (s.pos.x - last.x) * e;
    a.pos.z = last.z + (s.pos.z - last.z) * e;
    a.yaw = arriveYaw + wrap(s.yaw - arriveYaw) * e;
    a.pose = "sitting";
    a.seatId = s.id;
    a.sit = e;
    a.speed = 0;
  };

  const write = (n: Npc, now: number, dt: number) => (n.phase === "toBreak" || n.phase === "toSeat" ? writeLeg(n, now, dt) : writeStill(n, dt));

  /** 选休息去处：空着的休息位（座位表说能坐）和空着的茶水台，随机一个。 */
  const chooseStop = (n: Npc, t: number): Stop | null => {
    const options: Stop[] = [];
    for (const s of restSeats) if (seats.canTake(s.id, n.profile.id, t)) options.push(seatStop(s));
    // 茶水台算两份：站着喝茶的人多一点，休息室里看得到
    if (teaStop && !teaTaken(n)) options.push(teaStop, teaStop);
    if (!options.length) return null;
    return options[Math.min(options.length - 1, Math.floor(n.rng() * options.length))]!;
  };

  /** 学习座位没了时换一个：离原来的座位最近的空学习座位。 */
  const nearestFreeStudy = (n: Npc, t: number): Seat | null => {
    let best: Seat | null = null;
    let bestD = Infinity;
    for (const s of studySeats) {
      if (!seats.canTake(s.id, n.profile.id, t)) continue;
      const d = Math.hypot(s.pos.x - n.home.pos.x, s.pos.z - n.home.pos.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  };

  const startFocus = (n: Npc, t: number, base: number) => {
    n.phase = "focus";
    n.stop = null;
    n.leg = null;
    n.actor.focusStartMs = t;
    n.endMs = base + between(n.rng, FOCUS_MS);
    writeText(n);
  };

  /**
   * 当前阶段在 t 结束（t = 计划的结束时刻；追赶时把走路提前结束则 t = 现在、base = 计划的结束时刻）。
   * 下一阶段的时长从 base 算起：提前到达不改变之后的安排。
   */
  const finish = (n: Npc, t: number, base: number = n.endMs) => {
    const id = n.profile.id;
    switch (n.phase) {
      case "focus": {
        const stop = chooseStop(n, t);
        if (!stop) {
          n.endMs = base + between(n.rng, RETRY_MS);
          return;
        }
        const home = seatStop(n.home);
        n.breakMs = between(n.rng, BREAK_MS);
        n.leg = legOf(home, stop, t);
        n.stop = stop;
        const out = n.leg.endMs - t;
        seats.leave(n.home.id, id, t, out + n.breakMs + legMs(stop, home) + HOLD_MARGIN_MS);
        if (stop.seat) seats.claim(stop.id, id, t, out + 5000);
        n.phase = "toBreak";
        n.actor.focusStartMs = null;
        n.endMs = n.leg.endMs;
        writeText(n);
        return;
      }
      case "toBreak": {
        const stop = n.stop!;
        if (stop.seat && !seats.sit(stop.id, id, t)) {
          // 不该发生（路上一直 claim 着）：那就站在入座点上歇着，不占别人的座位
          n.stop = { id: `${stop.id}:stand`, seat: null, at: stop.at, yaw: stop.yaw };
        }
        n.phase = "break";
        n.leg = null;
        n.endMs = base + n.breakMs;
        return;
      }
      case "break": {
        const stop = n.stop!;
        if (stop.seat) seats.leave(stop.id, id, t, 0);
        n.leg = legOf(stop, seatStop(n.home), t);
        seats.claim(n.home.id, id, t, n.leg.endMs - t + 5000); // 自己保留着的座位：记录仍是 reserved（不降级），保留过期了也接得住
        n.phase = "toSeat";
        n.endMs = n.leg.endMs;
        return;
      }
      case "toSeat": {
        if (seats.sit(n.home.id, id, t)) {
          startFocus(n, t, base);
          return;
        }
        // 座位没了：去最近的空学习座位；一个都没有就在原地等一会儿再看
        const from: Stop = { ...n.leg!.to, seat: null };
        const other = nearestFreeStudy(n, t);
        if (other) {
          seats.claim(other.id, id, t, legMs(from, seatStop(other)) + 5000);
          n.home = other;
          n.leg = legOf(from, seatStop(other), t, false);
          n.endMs = n.leg.endMs;
        } else {
          n.leg = legOf(from, from, t, false);
          n.endMs = t + RETRY_MS.min;
          n.leg.endMs = n.endMs;
        }
        return;
      }
    }
  };

  const build = (now: number) => {
    // 先清掉上一局这些 NPC 在座位表里的记录
    for (const p of opts.profiles) {
      for (const h of seats.all(now)) if (h.occupantId === p.id) seats.release(h.seatId, p.id);
    }
    npcs = [];
    const taken = new Set<string>();
    opts.profiles.forEach((profile, i) => {
      const rng = createRng((seed + 7919 * (i + 1)) >>> 0);
      const plan = NPC_START[i % NPC_START.length]!;
      const free = (id: string) => !taken.has(id) && seats.canTake(id, profile.id, now);
      let home = seatOf.get(plan.seat);
      if (!home || home.kind !== "study" || !free(home.id)) home = studySeats.find((s) => free(s.id));
      if (!home) return; // 学习座位全满了（只可能在调试时）：这个 NPC 不上场
      taken.add(home.id);
      const actor = emptyActor(profile.id, profile.look);
      const n: Npc = { profile, actor, rng, phase: "focus", endMs: now, home, stop: null, leg: null, breakMs: 0 };
      npcs.push(n);
      seats.sit(home.id, profile.id, now);
      let stop: Stop | null = null;
      if (plan.rest !== undefined) {
        const want = stopById(plan.rest);
        if (want && (want.seat ? free(want.id) : !teaTaken(n))) stop = want;
        else stop = restSeats.filter((s) => free(s.id)).map(seatStop)[0] ?? null;
      }
      if (!stop) {
        // 专注了随机的一段：总长 20–50 分钟，已经过去 2 分钟到"总长 − 3 分钟"之间
        const total = between(rng, FOCUS_MS);
        const elapsed = 2 * MIN + (total - 5 * MIN) * rng();
        n.phase = "focus";
        actor.focusStartMs = now - elapsed;
        n.endMs = now - elapsed + total;
      } else {
        // 休息了随机的一段：总长 3–8 分钟，已经过去 30 秒到"总长 − 1 分钟"之间
        if (stop.seat) taken.add(stop.id);
        n.breakMs = between(rng, BREAK_MS);
        const elapsed = 0.5 * MIN + (n.breakMs - 1.5 * MIN) * rng();
        n.phase = "break";
        n.stop = stop;
        n.endMs = now - elapsed + n.breakMs;
        actor.focusStartMs = null;
        seats.leave(home.id, profile.id, now, n.endMs - now + legMs(stop, seatStop(home)) + HOLD_MARGIN_MS);
        if (stop.seat) seats.sit(stop.id, profile.id, now);
      }
      writeText(n);
      write(n, now, 0);
    });
    lastNow = now;
    actors.length = 0;
    for (const n of npcs) actors.push(n.actor);
  };

  const actors: Actor[] = [];
  build(opts.now);

  return {
    actors,
    update(now, dt) {
      const gap = now - lastNow;
      lastNow = now;
      let changed = false;
      // 按时间顺序处理已经到点的转换（先到点的先选座位）；每个 NPC 每个阶段至少几分钟，这个上限只防死循环
      for (let guard = 0; guard < 10_000; guard++) {
        let next: Npc | null = null;
        for (const n of npcs) if (n.endMs <= now && (!next || n.endMs < next.endMs)) next = n;
        if (!next) break;
        finish(next, next.endMs);
        changed = true;
      }
      if (gap > SNAP_GAP_MS) {
        // 在后台待过：落在走路途中的直接到目的地（之后的安排不变）
        for (const n of npcs) {
          if (n.phase === "toBreak" || n.phase === "toSeat") {
            finish(n, now, n.endMs);
            changed = true;
          }
        }
      }
      for (const n of npcs) write(n, now, gap > SNAP_GAP_MS ? 0 : dt);
      return changed;
    },
    reset(now) {
      build(now);
    },
    setLang(l) {
      lang = l;
      for (const n of npcs) writeText(n);
    },
    info: () =>
      npcs.map((n) => ({
        id: n.profile.id,
        phase: n.phase,
        home: n.home.id,
        stop: n.stop?.id ?? null,
        endMs: n.endMs,
        pose: n.actor.pose,
        seatId: n.actor.seatId,
        status: n.actor.status,
        x: n.actor.pos.x,
        z: n.actor.pos.z,
      })),
  };
}

function turnToward(current: number, target: number, maxStep: number): number {
  const d = wrap(target - current);
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}
