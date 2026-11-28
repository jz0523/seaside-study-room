import { DIMS, TERRACE, seatById, type Layout, type RoomId } from "../layout";
import { SEAT_CAMERA_NAV, firstPersonPose, seatView, thirdPersonPose, type Pose } from "../camera/math";
import { FOCUS_DROP, SEATED_DEFAULT_PITCH, THIRD_DEFAULT_DIST, THIRD_DEFAULT_PITCH } from "../camera/rig";
import { buildNav, type Nav } from "../nav/nav";
import { type StageFigure } from "../avatar/player";
import { LINEUP_LOOKS } from "../avatar/looks";

/** 固定复审机位。全部由布局推出：布局改了，机位跟着走。（参考场景的机位在 probes.ts 里。） */
export const SHOT_NAMES = [
  "library-overview",
  "seated-window",
  "seated-longtable",
  "seated-sofa",
  "seated-lounger",
  "seated-third-window",
  "seated-third-longtable",
  "seated-third-sofa",
  "seated-third-lounger",
  "reading-corner",
  "bookshelf",
  "lounge-window",
  "lounge-tea",
  "terrace",
  "terrace-wide",
  "sea",
  "wall",
  "third-person",
  "npc-library",
  "npc-lounge",
  "avatar-pose-write",
  "avatar-pose-window",
  "avatar-pose-armchair",
  "avatar-pose-stool",
  "avatar-pose-sofa",
  "avatar-pose-sofa-b",
  "avatar-pose-bean",
  "avatar-pose-lounger",
  "avatar-pose-drink",
  "avatar-pose-walk",
] as const;
export type ShotName = (typeof SHOT_NAMES)[number];

/**
 * M3 批次 B：avatar-pose-* 机位。每个机位摆一两个不走玩家逻辑的小人（avatar/player.ts 的 createPoseStage），各定在一个片段的代表帧，
 * 坐着的那些和玩家用同一张表摆（avatar/clips.ts 的 SEAT_FIT）——每类座位一个机位：看的是"玩家坐上去是什么样"（穿不穿模、悬不悬空、手在哪）。
 * 这些机位里玩家自己的小人隐藏。pos / target 是相机；figures 是场上的小人。
 * M3 批次 C：每个小人可以带一身打扮（spec；不写 = 默认外观）。长发、马尾、双马尾、帽子、耳机特意放在低头写字和靠着躺的机位里：看的是它们穿不穿进肩膀、后背和靠背。
 */
const [, BOB, TWIN, PONY, CURLY, LONG, BEANIE, LONG_BEANIE] = LINEUP_LOOKS as [never, ...Array<(typeof LINEUP_LOOKS)[number]>];
export type PoseShotName = Extract<ShotName, `avatar-pose-${string}`>;
type V3 = { x: number; y: number; z: number };
export const POSE_SHOTS: Record<PoseShotName, { pos: V3; target: V3; figures: StageFigure[] }> = {
  // 长桌：北侧中间的座位（正面四分之三，看手和桌面）和南侧西头的座位（背面，看后背和椅背）
  "avatar-pose-write": { pos: { x: 5.9, y: 1.25, z: 6.7 }, target: { x: 4.5, y: 0.72, z: 4.6 }, figures: [{ clip: "write", seatId: "tblA-n-2" }, { clip: "write", seatId: "tblA-s-1", time: 1.5, spec: LONG }] },
  // 窗边矮椅：从侧后方看（手在窗台面上、后背和矮椅背）
  "avatar-pose-window": { pos: { x: 4.4, y: 1.15, z: 7.75 }, target: { x: 5.89, y: 0.68, z: 9.05 }, figures: [{ clip: "write", seatId: "win-4", spec: PONY }] },
  // 阅读角的扶手椅（朝西的那把）
  "avatar-pose-armchair": { pos: { x: 1.75, y: 1.1, z: 3.75 }, target: { x: 3.15, y: 0.6, z: 2.55 }, figures: [{ clip: "reclineSofa", seatId: "read-e", spec: BOB }] },
  // 吧台凳：从吧台西端外面看
  "avatar-pose-stool": { pos: { x: 19.2, y: 1.25, z: 5.98 }, target: { x: 20.45, y: 0.9, z: 5.6 }, figures: [{ clip: "sitIdle", seatId: "stool-1", spec: BEANIE }] },
  "avatar-pose-sofa": { pos: { x: 18.2, y: 1.15, z: 2.9 }, target: { x: 19.6, y: 0.6, z: 0.85 }, figures: [{ clip: "reclineSofa", seatId: "sofaA-2", spec: TWIN }] },
  "avatar-pose-sofa-b": { pos: { x: 16.7, y: 1.15, z: 3.35 }, target: { x: 14.75, y: 0.6, z: 1.8 }, figures: [{ clip: "reclineSofa", seatId: "sofaB-1", spec: LONG_BEANIE }] },
  "avatar-pose-bean": { pos: { x: 17.2, y: 1.05, z: 6.0 }, target: { x: 18.5, y: 0.4, z: 4.5 }, figures: [{ clip: "reclineBean", seatId: "bean-1", spec: CURLY }] },
  "avatar-pose-lounger": { pos: { x: 18.8, y: 1.15, z: 9.5 }, target: { x: 16.9, y: 0.45, z: 8.35 }, figures: [{ clip: "recline", seatId: "lounger-2", spec: LONG }, { clip: "recline", seatId: "lounger-1", time: 3.0, spec: PONY }] },
  // 茶水台前：站着喝（转过来四分之三朝房间）
  "avatar-pose-drink": { pos: { x: 17.7, y: 1.2, z: 3.3 }, target: { x: 16.5, y: 0.85, z: 1.3 }, figures: [{ clip: "drink", pos: { x: 16.5, z: 1.3 }, yaw: 0.55 }] },
  // 过道里：walk 的跨步帧（朝东走，从南边看它的右侧）和半个周期后的另一帧
  "avatar-pose-walk": { pos: { x: 7.4, y: 0.95, z: 9.0 }, target: { x: 7.0, y: 0.62, z: 6.9 }, figures: [{ clip: "walk", pos: { x: 6.3, z: 6.9 }, yaw: Math.PI / 2 }, { clip: "walk", time: 0.3, pos: { x: 7.7, z: 6.9 }, yaw: Math.PI / 2, spec: CURLY }] },
};
export const isPoseShot = (name: string): name is PoseShotName => name in POSE_SHOTS;

export const isShotName = (name: string): name is ShotName => (SHOT_NAMES as readonly string[]).includes(name);

function seated(seatId: string): Pose {
  const s = seatById(seatId);
  return firstPersonPose({ x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset, z: s.pos.z }, s.yaw, SEATED_DEFAULT_PITCH);
}

/**
 * 坐着的第三人称机位（2026-11-28：坐下保持当前视角）：玩家的小人坐在这个座位上（冻结在座位片段的代表帧），镜头在身后，
 * 和游戏里第三人称坐下后停稳的镜头完全一样（seatedThirdView 挑方向和俯仰、默认距离、遇墙推近）。座位和第一人称的四个 seated-* 机位相同。
 */
export const SEATED_THIRD_SHOTS = {
  "seated-third-window": "win-4",
  "seated-third-longtable": "tblA-n-2",
  "seated-third-sofa": "sofaA-2",
  "seated-third-lounger": "lounger-2",
} as const satisfies Partial<Record<ShotName, string>>;
export type SeatedThirdShotName = keyof typeof SEATED_THIRD_SHOTS;
export const isSeatedThirdShot = (name: string): name is SeatedThirdShotName => name in SEATED_THIRD_SHOTS;

/** 坐在 seatId 上时第三人称镜头的注视点（坐着的眼睛往下 FOCUS_DROP）。 */
export function seatedFocus(seatId: string): { x: number; y: number; z: number } {
  const s = seatById(seatId);
  return { x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset - FOCUS_DROP, z: s.pos.z };
}

let seatNavOf: { layout: Layout; nav: Nav } | null = null;
/** 坐着的第三人称镜头避让的那张图（SEAT_CAMERA_NAV：墙、门洞、高家具），每个布局建一次。 */
export function seatCameraNav(layout: Layout): Nav {
  if (seatNavOf?.layout !== layout) seatNavOf = { layout, nav: buildNav(layout, SEAT_CAMERA_NAV) };
  return seatNavOf.nav;
}

/**
 * 坐在 seatId 上、镜头距离 dist 时第三人称镜头的方向和俯仰（math.ts 的 seatView）：避开墙、门洞、1.2 m 以上的家具（书架、梯子、落地灯、龟背竹）、
 * 阳伞的杆和别的座位上（可能坐着人）的头。
 * main.ts 入座时和 seated-third-* 机位都用它，所以截图里的机位就是游戏里第三人称坐下后停稳的镜头。
 */
export function seatedThirdView(seatId: string, dist: number, layout: Layout): { yaw: number; pitch: number } {
  const s = seatById(seatId);
  const heads = layout.seats.filter((o) => o.id !== seatId).map((o) => ({ x: o.pos.x, y: o.seatHeight + DIMS.eyeSeatOffset, z: o.pos.z }));
  // 阳伞的杆：穿过露台小圆桌的桌心、高过镜头，但不是布局里的障碍物（小圆桌本身只有 0.45 m）
  const columns = layout.obstacles
    .filter((o) => o.id === "patio-table")
    .map((o) => ({ x: (o.rect.x0 + o.rect.x1) / 2, z: (o.rect.z0 + o.rect.z1) / 2, r: TERRACE.parasol.pole }));
  return seatView(seatedFocus(seatId), s.yaw, dist, seatCameraNav(layout), heads, columns);
}

function seatedThird(seatId: string, layout: Layout): Pose {
  const v = seatedThirdView(seatId, THIRD_DEFAULT_DIST, layout);
  return thirdPersonPose(seatedFocus(seatId), v.yaw, v.pitch, THIRD_DEFAULT_DIST, seatCameraNav(layout));
}

export function shotPose(name: ShotName, layout: Layout, wallNav: Nav): Pose {
  const room = (id: RoomId) => layout.rooms.find((r) => r.id === id)!.rect;
  if (isPoseShot(name)) return { pos: POSE_SHOTS[name].pos, target: POSE_SHOTS[name].target };
  switch (name) {
    case "library-overview": {
      const r = room("library");
      return {
        pos: { x: r.x0 + 0.7, y: 2.5, z: r.z0 + 1.2 },
        target: { x: r.x0 + (r.x1 - r.x0) * 0.68, y: 0.6, z: r.z0 + (r.z1 - r.z0) * 0.8 },
      };
    }
    case "seated-window":
      return seated("win-4");
    case "seated-longtable":
      return seated("tblA-n-2");
    case "seated-sofa":
      return seated("sofaA-2");
    case "seated-lounger":
      return seated("lounger-2");
    case "seated-third-window":
    case "seated-third-longtable":
    case "seated-third-sofa":
    case "seated-third-lounger":
      return seatedThird(SEATED_THIRD_SHOTS[name], layout);
    case "reading-corner": {
      const seats = layout.seats.filter((s) => s.group === "read");
      const cx = seats.reduce((a, s) => a + s.pos.x, 0) / seats.length;
      const cz = seats.reduce((a, s) => a + s.pos.z, 0) / seats.length;
      return { pos: { x: cx - 1.0, y: 1.8, z: cz + 1.9 }, target: { x: cx + 0.3, y: 0.6, z: cz - 0.3 } };
    }
    case "bookshelf": {
      // 站在两张长桌之间的过道南端，朝北偏西看书架：几跨书架从矮柜到檐口、靠着的梯子、壁灯、一张长桌的一端
      const a = layout.obstacles.find((o) => o.id === "table-a")!.rect;
      const b = layout.obstacles.find((o) => o.id === "table-b")!.rect;
      const shelf = layout.obstacles.find((o) => o.id === "bookshelf")!.rect;
      const aisle = (a.x1 + b.x0) / 2;
      return { pos: { x: aisle, y: DIMS.eyeStand, z: a.z1 + 1.05 }, target: { x: aisle - 2.0, y: 1.6, z: shelf.z1 - 0.25 } };
    }
    case "lounge-window": {
      const r = room("lounge");
      return { pos: { x: r.x0 + 0.8, y: 1.5, z: r.z0 + 0.8 }, target: { x: r.x0 + (r.x1 - r.x0) * 0.7, y: 0.9, z: r.z1 } };
    }
    case "lounge-tea": {
      // 站在休息室东南（吧台凳的西北、茶几的东南）朝西北看：整个茶水台和它上方的搁板、靠北墙的沙发 A（茶几、落地灯）、靠西墙的沙发 B。
      // M5 最终验收：原来站在 (18.2, 4.9)，离懒人沙发 1 号上那人的脸约 0.3 m；现在离每个开局 NPC 都 ≥ 1.2 m（shots.test.ts），
      // 沙发 A 上休息的那人在茶水台右边、不挡台面
      const tea = layout.obstacles.find((o) => o.id === "tea-counter")!;
      return { pos: { x: 19.9, y: DIMS.eyeStand, z: 4.4 }, target: { x: (tea.rect.x0 + tea.rect.x1) / 2 + 0.1, y: 0.8, z: tea.rect.z0 } };
    }
    case "terrace": {
      const r = room("terrace");
      return { pos: { x: r.x0 + 0.6, y: 1.5, z: r.z0 + 1.0 }, target: { x: r.x1 - 1.5, y: 0.6, z: r.z1 + 2.0 } };
    }
    case "terrace-wide": {
      // 站在露台西南角（1 号躺椅和中墙之间）朝东偏北看：落地玻璃的立面、三张躺椅、阳伞（在画面左上角，不切画面）、栏杆外的椰子树，右边是海
      const r = room("terrace");
      return { pos: { x: r.x0 + 0.5, y: 1.6, z: r.z1 - 0.5 }, target: { x: r.x1 - 1.0, y: 0.8, z: r.z0 + 1.6 } };
    }
    case "sea": {
      // 站在露台中间朝正南看海：干沙、水线、白沫、近岸浅青、远处天蓝都在画面里
      const r = room("terrace");
      return { pos: { x: (r.x0 + r.x1) / 2, y: DIMS.eyeStand, z: r.z1 - 1.0 }, target: { x: (r.x0 + r.x1) / 2, y: 0, z: r.z1 - 1.0 + 30 } };
    }
    case "wall": {
      const s = layout.spots.find((p) => p.id === "wall")!;
      const wallX = layout.walls.find((w) => w.id === "lounge-e")!.at; // 墙中心线；机位站在离墙 3.5 m 处
      return { pos: { x: wallX - 3.5, y: 1.4, z: s.stand.z }, target: { x: wallX, y: 1.4, z: s.stand.z } };
    }
    case "npc-library": {
      // M4 批次 C：站在图书馆东南角朝西偏北看：窗边 6 号、长桌 B 北侧中间和南侧东头三个写字的 NPC 和他们的气泡（actors/npc.ts 的 NPC_START）。
      // 镜头仍朝长桌 A 南侧东头和窗边 6 号的中点看（界面 critic 第 1 轮把那里的 NPC 挪到了长桌 B 南侧东头：机位不动，画面里还是三个人）
      const a = seatById("tblA-s-3");
      const w = seatById("win-6");
      return { pos: { x: 13.3, y: 2.0, z: 5.2 }, target: { x: (a.pos.x + w.pos.x) / 2, y: 0.7, z: (a.pos.z + w.pos.z) / 2 - 0.9 } };
    }
    case "npc-lounge": {
      // 站在休息室南边、玻璃门里面朝北偏西看：懒人沙发 2 号上窝着的 NPC（近，画面左边）和沙发 A 上靠着的 NPC（远，画面右边），两个都面朝镜头。
      // M5 最终验收：开局休息的人从懒人沙发 1 号换到了 2 号（actors/npc.ts 的 NPC_START），机位跟着往东挪、镜头偏向 2 号
      const bean = seatById("bean-2");
      const sofa = seatById("sofaA-1");
      return { pos: { x: 18.4, y: 1.7, z: 6.1 }, target: { x: bean.pos.x + (sofa.pos.x - bean.pos.x) * 0.35, y: 0.6, z: bean.pos.z + (sofa.pos.z - bean.pos.z) * 0.35 } };
    }
    case "third-person": {
      const { pos, yaw } = layout.spawn;
      return thirdPersonPose({ x: pos.x, y: DIMS.eyeStand - FOCUS_DROP, z: pos.z }, yaw, THIRD_DEFAULT_PITCH, THIRD_DEFAULT_DIST, wallNav);
    }
  }
}
