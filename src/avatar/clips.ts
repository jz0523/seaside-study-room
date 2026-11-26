import { DIMS, LAYOUT, type Fixture, type Seat } from "../layout";

/**
 * 小人的动作片段（M3 批次 B）：名单、长度、状态 → 片段的规则、坐到各类家具上时小人摆在哪。全是纯数据和纯函数（没有 three.js），有单测。
 *
 * 片段是 blender/lib/clips.py 写的关键帧，在 avatar.glb 里（名单、长度、代表帧和那边的表一致：src/avatar/clips.test.ts 拿 GLB 和清单核对）。
 * 游戏逻辑（player/controller.ts 的 phase）是主，动画只是跟着播：播哪个片段只由"现在的状态"决定（avatarClip），不记历史、不等片段播完——
 * 所以怎么乱点都不会停在半截动作上；入座 / 起身的两个过渡片段由控制器的进度拖着走（scrub），控制器走到哪动作就到哪。
 */
export const CLIP_NAMES = ["idle", "walk", "sit", "sitIdle", "write", "stand", "drink", "recline", "reclineSofa", "reclineBean"] as const;
export type ClipName = (typeof CLIP_NAMES)[number];
export const isClipName = (s: string): s is ClipName => (CLIP_NAMES as readonly string[]).includes(s);

/**
 * 每个片段：长度（秒）、是否循环、代表帧（截图 / 帧哈希把动画冻结在这个时刻，同一机位连拍两次画面相同）。
 * recline 有三个变体：躺椅（靠背斜起 33°，上身后仰 55°）、沙发和扶手椅（后仰 26°，腿伸直搁在坐垫上）、懒人沙发（窝在里面，小腿搭在前沿上）。
 */
export const CLIPS: Record<ClipName, { duration: number; loop: boolean; still: number }> = {
  idle: { duration: 3.0, loop: true, still: 0.75 },
  walk: { duration: 0.8, loop: true, still: 0.1 },
  sit: { duration: 0.7, loop: false, still: 0.35 },
  sitIdle: { duration: 4.0, loop: true, still: 1.0 },
  write: { duration: 2.4, loop: true, still: 0.6 },
  stand: { duration: 0.6, loop: false, still: 0.3 },
  drink: { duration: 2.6, loop: false, still: 1.2 },
  recline: { duration: 5.0, loop: true, still: 1.25 },
  reclineSofa: { duration: 5.0, loop: true, still: 1.25 },
  reclineBean: { duration: 5.0, loop: true, still: 1.25 },
};

/** drink 只有上半身的轨道（脊柱、头、右臂）；其余的骨由运行时从 idle（站着喝）或 sitIdle（坐着喝）的首帧补上（avatar/assets.ts）。 */
export const DRINK_BONES = ["spine", "chest", "neck", "head", "upperArmR", "foreArmR", "handR"] as const;

/**
 * walk 片段是按这个速度设计的（米 / 秒）：支撑相里前脚掌相对身体正好以它向后走，所以播放速度 = 实际速度 / 它 时脚不滑。
 * 玩家的实际速度是 player/controller.ts 的 WALK_SPEED（2.2）：播放速度 1.375 倍，一个周期（两步）0.58 s。
 */
export const WALK_CLIP_SPEED = 1.6;
/** 片段之间交叉淡入的时间（秒）。 */
export const FADE = 0.2;
/** 坐姿片段里座面的高度（= DIMS.seatHeight）；别的座高由运行时把小人整体上下平移。 */
export const SEAT_CLIP_HEIGHT = DIMS.seatHeight;

export type SeatedClip = "write" | "sitIdle" | "recline" | "reclineSofa" | "reclineBean";
/**
 * 坐到一类家具上：播哪个片段；小人（髋）摆在座位点前面多远（米，沿座位的朝向；负 = 往后）；在"座面高度"之外再抬高多少。
 * 数是对着 furniture.glb 里各件家具的尺寸定的，再在 avatar-pose-* 机位里看过：
 *   chair / chairLow：坐在椅子的前半边（0.16）。座位点离桌沿 0.40，臂长只有 0.32：再靠后手够不到桌面；再靠前膝盖顶到桌子的牙板。
 *   stool：圆凳面半径 0.165，小腿要垂在凳面前面。
 *   armchair / sofa：坐垫深（前沿在座位点前 0.34–0.44），腿不够长垂不下去：腿伸直搁在坐垫上、向后靠（reclineSofa），后背挨着靠背 / 靠枕。
 *   bean：屁股陷在窝里（窝底 0.25 只有 10 cm 宽，坐不进去：抬高 6 cm），后背靠着后沿，小腿搭在 0.40 高的前沿上。
 *   lounger：座位点在躺椅中间偏后；髋要退到靠背的铰链前 6 cm，后背才贴着斜起 33° 的靠背。
 */
export type SeatFit = { clip: SeatedClip; forward: number; lift: number };
export const SEAT_FIT: Record<Fixture, SeatFit> = {
  chair: { clip: "write", forward: 0.16, lift: 0 },
  chairLow: { clip: "write", forward: 0.16, lift: 0 },
  armchair: { clip: "reclineSofa", forward: 0.08, lift: 0 },
  stool: { clip: "sitIdle", forward: 0.06, lift: 0 },
  sofa: { clip: "reclineSofa", forward: 0.08, lift: 0 },
  bean: { clip: "reclineBean", forward: 0.02, lift: 0.06 },
  lounger: { clip: "recline", forward: -0.09, lift: 0 },
};
/** 个别座位组的 forward 再加多少：沙发 B 的座位点在沙发的中线上，沙发 A 的偏前 0.1（布局如此，不改布局）——补上这 0.1，两张沙发上后背离靠枕一样远。 */
export const SEAT_GROUP_FORWARD: Readonly<Record<string, number>> = { sofaB: 0.1 };

/** 一个座位上小人怎么摆：片段、沿座位朝向往前多远、整体抬高多少（座高 − 片段里的座高 + lift）。 */
export type SeatPlacement = { clip: SeatedClip; forward: number; y: number };
export function seatPlacement(seat: Pick<Seat, "fixture" | "group" | "seatHeight">): SeatPlacement {
  const fit = SEAT_FIT[seat.fixture];
  return { clip: fit.clip, forward: fit.forward + (SEAT_GROUP_FORWARD[seat.group] ?? 0), y: seat.seatHeight - SEAT_CLIP_HEIGHT + fit.lift };
}
const PLACEMENTS = new Map(LAYOUT.seats.map((s) => [s.id, seatPlacement(s)]));
/** 布局里某个座位的摆法（预先算好的同一个对象：每帧查，不分配）。 */
export function seatPlacementById(seatId: string): SeatPlacement {
  const p = PLACEMENTS.get(seatId);
  if (!p) throw new Error(`avatar: unknown seat ${seatId}`);
  return p;
}

/** smoothstep 的反函数：e = 3t² − 2t³ → t（0–1）。控制器的 sit 是平滑过的进度，这里还原成匀速的进度去拖动作。 */
export function unsmooth(e: number): number {
  const c = Math.min(1, Math.max(0, e));
  return Math.min(1, Math.max(0, 0.5 - Math.sin(Math.asin(1 - 2 * c) / 3)));
}
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type AvatarPhase = "free" | "path" | "sitting" | "seated" | "standing";
/** 决定动作的全部输入：控制器的阶段、坐的是哪个座位（没有 = null）、这一帧是否在移动和实际速度（米 / 秒）、sit（0 站 – 1 坐）。 */
export type AvatarDrive = { phase: AvatarPhase; seatId: string | null; moving: boolean; speed: number; sit: number };
/** 播哪个片段：rate = 播放速度；at ≠ null = 不自己走时间，定在片段的这个时刻（秒）。 */
export type ClipChoice = { clip: ClipName; rate: number; at: number | null };

/** 低于这个速度（米 / 秒）算站着：贴着墙蹭的时候不原地踏步。 */
export const WALK_MIN_SPEED = 0.15;

/**
 * 状态 → 动作。纯函数，只看当前状态（结果写进 out 并返回它：每帧调用，不分配）：
 *   free / path：在移动 → walk（播放速度 = 实际速度 / WALK_CLIP_SPEED，夹在 0.5–2 倍）；否则 idle
 *   sitting：sit，时刻 = 控制器的入座进度 × 片段长
 *   seated：这个座位的片段（学习位的椅子 write；吧台凳 sitIdle；沙发 / 扶手椅 reclineSofa；懒人沙发 reclineBean；躺椅 recline）
 *   standing：stand，时刻 = 起身进度 × 片段长
 */
export function avatarClip(d: AvatarDrive, out: ClipChoice = { clip: "idle", rate: 1, at: null }): ClipChoice {
  out.rate = 1;
  out.at = null;
  if (d.phase === "sitting") {
    out.clip = "sit";
    out.at = unsmooth(d.sit) * CLIPS.sit.duration;
  } else if (d.phase === "standing") {
    out.clip = "stand";
    out.at = unsmooth(1 - d.sit) * CLIPS.stand.duration;
  } else if (d.phase === "seated") {
    out.clip = d.seatId ? seatPlacementById(d.seatId).clip : "sitIdle";
  } else if (d.moving && d.speed > WALK_MIN_SPEED) {
    out.clip = "walk";
    out.rate = Math.min(2, Math.max(0.5, d.speed / WALK_CLIP_SPEED));
  } else {
    out.clip = "idle";
  }
  return out;
}

/**
 * 座位的偏移（往前 forward、上下 y）现在生效多少（0 = 站在地上，1 = 坐定）：入座时跟着 sit 片段里那一小跳升上去（进度 0.18–0.6），
 * 起身时跟着 stand 片段落回来（进度 0.1–0.6）。
 */
export function seatWeight(phase: AvatarPhase, sit: number): number {
  if (phase === "seated") return 1;
  if (phase === "sitting") return smoothstep(0.18, 0.6, unsmooth(sit));
  if (phase === "standing") return 1 - smoothstep(0.1, 0.6, unsmooth(1 - sit));
  return 0;
}

/**
 * drink 片段里右手举起了多少（0 = 垂着，1 = 在嘴边）：和 blender/lib/clips.py 的 c_drink 里的 up 是同一条曲线。茶杯朝脸斜多少跟着它走。
 */
export function drinkLift(time: number): number {
  const u = time / CLIPS.drink.duration;
  return smoothstep(0.05, 0.3, u) * (1 - smoothstep(0.68, 0.92, u));
}
