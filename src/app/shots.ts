import { DIMS, seatById, type Layout, type RoomId } from "../layout";
import { firstPersonPose, thirdPersonPose, type Pose } from "../camera/math";
import { FOCUS_DROP, SEATED_DEFAULT_PITCH, THIRD_DEFAULT_DIST, THIRD_DEFAULT_PITCH } from "../camera/rig";
import { type Nav } from "../nav/nav";

/** 固定复审机位。全部由布局推出：布局改了，机位跟着走。（参考场景的机位在 probes.ts 里。） */
export const SHOT_NAMES = [
  "library-overview",
  "seated-window",
  "seated-longtable",
  "seated-sofa",
  "seated-lounger",
  "reading-corner",
  "bookshelf",
  "lounge-window",
  "lounge-tea",
  "terrace",
  "terrace-wide",
  "sea",
  "wall",
  "third-person",
] as const;
export type ShotName = (typeof SHOT_NAMES)[number];

export const isShotName = (name: string): name is ShotName => (SHOT_NAMES as readonly string[]).includes(name);

/**
 * M3 底模对比的机位（只在 ?avatar=a / b 的页面上截；不在 __shotNames 里，默认的截图流程不受影响）。
 * avatar-close：从小人的左前方（面对着它看是右手边）约 2.2 m、眼高 1.1 m 看它的四分之三正面。
 */
export const AVATAR_SHOT_NAMES = ["avatar-close"] as const;
export type AvatarShotName = (typeof AVATAR_SHOT_NAMES)[number];
export const isAvatarShotName = (name: string): name is AvatarShotName => (AVATAR_SHOT_NAMES as readonly string[]).includes(name);
/** 机位相对小人正前方转多少（弧度，朝它的左手边 = 朝东：出生点面朝东南偏东，这样南墙的窗在画面里）、多远、多高，镜头对准小人身上多高、往它的右手边（南）偏多少。 */
export const AVATAR_CLOSE = { turn: 0.62, dist: 2.2, eye: 1.1, aim: 0.8, aimSide: 0.55 } as const;

export function avatarShotPose(_name: AvatarShotName, layout: Layout): Pose {
  const { pos, yaw } = layout.spawn;
  const a = yaw + AVATAR_CLOSE.turn;
  // 小人的右手边 = (-cos yaw, sin yaw)：镜头往那边偏一点，小人落在画面右侧三分之一处，左边让给窗
  return {
    pos: { x: pos.x + Math.sin(a) * AVATAR_CLOSE.dist, y: AVATAR_CLOSE.eye, z: pos.z + Math.cos(a) * AVATAR_CLOSE.dist },
    target: { x: pos.x - Math.cos(yaw) * AVATAR_CLOSE.aimSide, y: AVATAR_CLOSE.aim, z: pos.z + Math.sin(yaw) * AVATAR_CLOSE.aimSide },
  };
}

function seated(seatId: string): Pose {
  const s = seatById(seatId);
  return firstPersonPose({ x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset, z: s.pos.z }, s.yaw, SEATED_DEFAULT_PITCH);
}

export function shotPose(name: ShotName, layout: Layout, wallNav: Nav): Pose {
  const room = (id: RoomId) => layout.rooms.find((r) => r.id === id)!.rect;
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
      // 站在休息室中间偏南朝北偏西看：茶水台和它上方的搁板、靠北墙的沙发 A（茶几、落地灯）、靠西墙的沙发 B
      const tea = layout.obstacles.find((o) => o.id === "tea-counter")!;
      return { pos: { x: 18.2, y: DIMS.eyeStand, z: 4.9 }, target: { x: (tea.rect.x0 + tea.rect.x1) / 2 + 0.5, y: 0.8, z: tea.rect.z0 } };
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
    case "third-person": {
      const { pos, yaw } = layout.spawn;
      return thirdPersonPose({ x: pos.x, y: DIMS.eyeStand - FOCUS_DROP, z: pos.z }, yaw, THIRD_DEFAULT_PITCH, THIRD_DEFAULT_DIST, wallNav);
    }
  }
}
