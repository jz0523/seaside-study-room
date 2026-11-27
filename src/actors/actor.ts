/**
 * 场景里的每个人（规格 7.2）：渲染侧（src/avatar/crowd.ts 的角色池）只消费 Actor 列表，不关心它来自玩家还是 NPC。
 * 纯数据：不依赖 three.js 和 DOM。
 *
 * 和规格 7.2 相比多了两项渲染要用的过程量（规格的 pose 只有离散的名字）：
 *   sit    0 = 站着，1 = 坐定；入座（sitting）/ 起身（standing）的过程中在两者之间（和玩家控制器的 sit 同义，动作片段按它拖）。
 *   speed  走路的实际速度（米 / 秒）：walk 片段的播放速度按它算，脚不打滑。
 * avatar 是外观数据（规格 5.4，looks.ts 的 AvatarSpec）。
 */
import { type AvatarSpec } from "../avatar/looks";
import { type PlayerState } from "../player/controller";

export type ActorPose = "idle" | "walk" | "sitting" | "seated" | "standing" | "drinking";

export type Actor = {
  id: string;
  name: string;
  avatar: AvatarSpec;
  pos: { x: number; z: number };
  yaw: number;
  pose: ActorPose;
  /** 学习座位或休息位。 */
  seatId: string | null;
  status: "focus" | "rest";
  focusText: string | null;
  focusStartMs: number | null;
  sit: number;
  speed: number;
};

/** 玩家的控制器状态 → 规格 7.2 的 pose（玩家的走路 = 有位移）。 */
export function playerPose(state: Pick<PlayerState, "phase" | "moving">): ActorPose {
  switch (state.phase) {
    case "sitting":
      return "sitting";
    case "seated":
      return "seated";
    case "standing":
      return "standing";
    default:
      return state.moving ? "walk" : "idle";
  }
}

/**
 * 把玩家（控制器状态 + 存档里的名字和外观 + 专注流程）写进一个 Actor（就地改 out，每帧调不分配；pos 拷值）。
 * 渲染侧的玩家小人目前仍走 avatar/player.ts 的老路（第一人称隐藏、?pose= 调试、占位小人都在那里），
 * 这个映射给气泡、测试钩子和以后的联机用（规格 1.3：联机时别人的玩家也是 Actor）。
 */
export function writePlayerActor(
  out: Actor,
  state: Pick<PlayerState, "pos" | "yaw" | "phase" | "moving" | "seatId" | "sit">,
  info: { name: string; avatar: AvatarSpec; focusText: string | null; focusStartMs: number | null; speed: number },
): Actor {
  out.name = info.name;
  out.avatar = info.avatar;
  out.pos.x = state.pos.x;
  out.pos.z = state.pos.z;
  out.yaw = state.yaw;
  out.pose = playerPose(state);
  out.seatId = state.seatId;
  out.status = info.focusStartMs !== null ? "focus" : "rest";
  out.focusText = info.focusStartMs !== null ? info.focusText : null;
  out.focusStartMs = info.focusStartMs;
  out.sit = state.sit;
  out.speed = info.speed;
  return out;
}

export function emptyActor(id: string, avatar: AvatarSpec): Actor {
  return { id, name: "", avatar, pos: { x: 0, z: 0 }, yaw: 0, pose: "idle", seatId: null, status: "rest", focusText: null, focusStartMs: null, sit: 0, speed: 0 };
}
