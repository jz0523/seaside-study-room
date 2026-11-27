import * as THREE from "three";
import { DIMS, seatById, type Vec2 } from "../layout";
import { type AvatarAssets, type RuntimeClip } from "./assets";
import { createAvatar, type Avatar } from "./avatar";
import { CLIPS, avatarClip, seatPlacementById, seatWeight, type AvatarDrive, type AvatarPhase, type ClipChoice, type ClipName } from "./clips";
import { DEFAULT_AVATAR, type AvatarSpec } from "./looks";
import { type AvatarLook } from "./material";
import { createPlaceholderAvatar } from "./placeholder";

/** 玩家状态里小人要读的那几项（player/controller.ts 的 PlayerState 满足它）。 */
export type PlayerPose = { pos: Vec2; yaw: number; sit: number; phase: AvatarPhase; seatId: string | null; moving: boolean };

/**
 * 玩家的小人：把控制器的状态翻译成"站在哪、朝哪、播哪个片段"。
 *   update   每帧调一次（dt = 这一帧的秒数）。visible = false（第一人称）时整个小人隐藏。
 *   freeze   截图 / gate 冻结画面时调：动画定在当前状态对应片段的固定时刻（站着 = idle 的代表帧，坐着 = 该座位片段的代表帧……），没有淡入。
 *   info     给 window.__avatar() 用：是不是真角色、当前片段和时刻、外观。
 * 模型没加载出来（assets = null）时是 M1 的淡紫色占位小人：照旧跟着走、坐下时下沉，没有动画。
 */
export type PlayerAvatar = {
  group: THREE.Group;
  real: boolean;
  update(state: PlayerPose, eyeY: number, visible: boolean, dt: number): void;
  freeze(state: PlayerPose, eyeY: number, visible: boolean): void;
  info(): { real: boolean; clip: RuntimeClip | null; time: number; look: AvatarLook | null; spec: AvatarSpec | null; cup: boolean; drinking: boolean };
  /** 头顶上方 lift 米的世界坐标（头顶气泡的锚点）；占位小人按固定身高给。 */
  headTop(lift: number, out?: THREE.Vector3): THREE.Vector3;
  /** 换装（M4 批次 D：主页里改了外观）。占位小人没有外观，什么都不做。 */
  dress(spec: AvatarSpec): void;
  /** 站着喝一口茶（M4 批次 D：走到茶水台）：播一遍 drink（手里有杯子），播完回到 idle。一走动、一离开 free 就作罢。占位小人什么都不做。 */
  drink(): void;
};

/**
 * pose：调试入口 ?pose=<片段名>——不管玩家在干什么，小人原地循环播这个片段（截图、看动作用）。
 * spec：玩家的外观（缺省 = 默认外观；M3 只有调试入口 ?look=… 会改它，换装界面是 M4）。
 */
export function createPlayerAvatar(assets: AvatarAssets | null, opts: { pose?: ClipName | null; spec?: AvatarSpec } = {}): PlayerAvatar {
  if (!assets) {
    const p = createPlaceholderAvatar();
    return {
      group: p.group,
      real: false,
      update: (state, eyeY, visible) => p.update(state, eyeY, visible),
      freeze: (state, eyeY, visible) => p.update(state, eyeY, visible),
      info: () => ({ real: false, clip: null, time: 0, look: null, spec: null, cup: false, drinking: false }),
      headTop: (lift, out = new THREE.Vector3()) => out.set(p.group.position.x, p.group.position.y + DIMS.avatarHeight + lift, p.group.position.z),
      dress: () => {},
      drink: () => {},
    };
  }
  const avatar = createAvatar(assets, undefined, { spec: opts.spec ?? DEFAULT_AVATAR });
  const group = avatar.group;
  const drive: AvatarDrive = { phase: "free", seatId: null, moving: false, speed: 0, sit: 0 };
  const choice: ClipChoice = { clip: "idle", rate: 1, at: null };
  const forced = opts.pose ?? null;
  let lastX = NaN;
  let lastZ = NaN;
  let forcedAge = 0;
  /** 喝茶还剩多少秒（≤ 0 = 不在喝）；drinkFresh = 下一帧从头播 drink。 */
  let drinkLeft = 0;
  let drinkFresh = false;

  const place = (state: PlayerPose, visible: boolean) => {
    group.visible = visible;
    group.position.set(state.pos.x, 0, state.pos.z);
    group.rotation.y = state.yaw;
    if (state.seatId) {
      const fit = seatPlacementById(state.seatId);
      avatar.setSeat(fit.forward, fit.y, seatWeight(state.phase, state.sit));
    } else {
      avatar.setSeat(0, 0, 0);
    }
  };
  const choose = (state: PlayerPose, speed: number) => {
    drive.phase = state.phase;
    drive.seatId = state.seatId;
    drive.moving = state.moving;
    drive.speed = speed;
    drive.sit = state.sit;
    return avatarClip(drive, choice);
  };

  return {
    group,
    real: true,
    update(state, _eyeY, visible, dt) {
      place(state, visible);
      const moved = Number.isNaN(lastX) ? 0 : Math.hypot(state.pos.x - lastX, state.pos.z - lastZ);
      lastX = state.pos.x;
      lastZ = state.pos.z;
      if (forced) {
        // 调试：循环片段一直播；一次性的片段播完停半秒再来一遍
        forcedAge += dt;
        const again = !CLIPS[forced].loop && forcedAge > CLIPS[forced].duration + 0.5;
        if (again) forcedAge = 0;
        avatar.play(forced, { restart: again });
      } else {
        const c = choose(state, dt > 0 ? moved / dt : 0);
        if (drinkLeft > 0 && (state.phase !== "free" || c.clip !== "idle")) drinkLeft = 0; // 走动了 / 坐下了：不喝了
        if (drinkLeft > 0) {
          avatar.play("drink", { restart: drinkFresh });
          drinkFresh = false;
          drinkLeft -= dt;
        } else avatar.play(c.clip, c);
      }
      avatar.update(dt);
    },
    freeze(state, _eyeY, visible) {
      place(state, visible);
      if (forced) {
        avatar.still(forced);
        return;
      }
      const c = choose(state, 0); // 冻结的画面里不算"在走"：站着就是 idle 的代表帧
      avatar.still(c.clip, c.at ?? CLIPS[c.clip].still);
    },
    info: () => ({ real: true, clip: avatar.clip(), time: avatar.time(), look: avatar.look(), spec: avatar.spec(), cup: avatar.handMount.children.some((c) => c.visible), drinking: drinkLeft > 0 }),
    headTop: (lift, out) => avatar.headTop(lift, out),
    dress: (spec) => avatar.dress(spec),
    drink() {
      drinkLeft = CLIPS.drink.duration;
      drinkFresh = true;
    },
  };
}

/** avatar-pose-* 机位里的一个小人：坐在某个座位上，或站在某一点；定在某个片段的某个时刻（缺省 = 代表帧）。 */
export type StageFigure = { clip: ClipName; time?: number; spec?: AvatarSpec } & ({ seatId: string } | { pos: Vec2; yaw: number });

/**
 * 摆姿势的小人们（avatar-pose-* 机位用；不走玩家逻辑，平时不在场景里）。show(figures) 把场上换成这一组（null = 清空）。
 * 坐着的那些和玩家用同一张表摆（clips.ts 的 seatPlacement）：这些机位看到的就是玩家坐上去的样子。
 */
export type PoseStage = { group: THREE.Group; show(figures: readonly StageFigure[] | null): void };
export function createPoseStage(assets: AvatarAssets): PoseStage {
  const group = new THREE.Group();
  group.name = "avatar.stage";
  const pool: Avatar[] = [];
  return {
    group,
    show(figures) {
      for (const a of pool) a.group.visible = false;
      (figures ?? []).forEach((f, i) => {
        let a = pool[i];
        if (!a) {
          a = createAvatar(assets, undefined, { spec: f.spec ?? DEFAULT_AVATAR });
          pool.push(a);
          group.add(a.group);
        }
        a.group.visible = true;
        a.dress(f.spec ?? DEFAULT_AVATAR);
        if ("seatId" in f) {
          const seat = seatById(f.seatId);
          const fit = seatPlacementById(f.seatId);
          a.group.position.set(seat.pos.x, 0, seat.pos.z);
          a.group.rotation.y = seat.yaw;
          a.setSeat(fit.forward, fit.y, 1);
        } else {
          a.group.position.set(f.pos.x, 0, f.pos.z);
          a.group.rotation.y = f.yaw;
          a.setSeat(0, 0, 0);
        }
        a.still(f.clip, f.time);
      });
    },
  };
}
