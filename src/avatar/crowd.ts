import * as THREE from "three";
import { DIMS, seatById } from "../layout";
import { type Actor } from "../actors/actor";
import { type AvatarAssets, type RuntimeClip } from "./assets";
import { createAvatar, type Avatar } from "./avatar";
import { CLIPS, avatarClip, seatPlacementById, seatWeight, type AvatarDrive, type ClipChoice } from "./clips";
import { createPlaceholderAvatar, type PlaceholderAvatar } from "./placeholder";

/**
 * 角色池（M4 批次 C；规格 7.2"渲染侧只消费 Actor 列表"）：每个 Actor 一个角色实例，按 id 复用。
 *   sync(actors, dt)   每帧调：没见过的 id 建一个角色，列表里没有了的拿掉；外观（actor.avatar）换了就 dress；
 *                      pose → 片段（复用 M3 的 avatarClip：走路按实际速度、入座 / 起身按 sit 拖），seatId → 坐姿摆放（seatPlacementById）。
 *   freeze(actors)     截图 / gate 冻结时调：每个角色定在它当前 pose 对应片段的代表帧（喝茶 = drink 的代表帧，杯子在嘴边），没有淡入。
 *   headTop(id, …)     头顶上方 lift 米的世界坐标（头顶气泡的锚点）；没有这个角色 = null。
 * 喝茶（pose "drinking"）：drink 是一次性的片段，这里每 DRINK_CYCLE 秒喝一口（中间站着 idle）。
 * 模型没加载出来（assets = null，降级路径 ?assets=fail / ?avatar=fail）：每个 Actor 一个 M1 的淡紫色占位小人，照样走、坐下时下沉，没有动画。
 * 每帧不分配：驱动用的两个对象是池子共用的，角色按 id 存在 Map 里。
 */
export type CrowdFigureInfo = { id: string; real: boolean; visible: boolean; clip: RuntimeClip | null; time: number; x: number; z: number };
export type Crowd = {
  group: THREE.Group;
  sync(actors: readonly Actor[], dt: number): void;
  freeze(actors: readonly Actor[]): void;
  headTop(id: string, lift: number, out: THREE.Vector3): THREE.Vector3 | null;
  info(): CrowdFigureInfo[];
  dispose(): void;
};

/** 站着喝茶时多久喝一口（秒）：drink 片段 2.6 s，之后站着歇一会儿。 */
export const DRINK_CYCLE = 7;

type Figure = { avatar: Avatar | null; placeholder: PlaceholderAvatar | null; group: THREE.Group; spec: Actor["avatar"]; drinkT: number; seen: number };

const drive: AvatarDrive = { phase: "free", seatId: null, moving: false, speed: 0, sit: 0 };
const choice: ClipChoice = { clip: "idle", rate: 1, at: null };

function driveOf(a: Actor): AvatarDrive {
  drive.seatId = a.seatId;
  drive.sit = a.sit;
  drive.speed = a.speed;
  drive.moving = a.pose === "walk";
  drive.phase = a.pose === "sitting" ? "sitting" : a.pose === "seated" ? "seated" : a.pose === "standing" ? "standing" : a.pose === "walk" ? "path" : "free";
  return drive;
}

export function createCrowd(assets: AvatarAssets | null): Crowd {
  const group = new THREE.Group();
  group.name = "crowd";
  const figures = new Map<string, Figure>();
  let frame = 0;

  const figureOf = (a: Actor): Figure => {
    let f = figures.get(a.id);
    if (!f) {
      if (assets) {
        const avatar = createAvatar(assets, undefined, { spec: a.avatar });
        f = { avatar, placeholder: null, group: avatar.group, spec: a.avatar, drinkT: 0, seen: frame };
      } else {
        const placeholder = createPlaceholderAvatar();
        f = { avatar: null, placeholder, group: placeholder.group, spec: a.avatar, drinkT: 0, seen: frame };
      }
      f.group.name = `crowd.${a.id}`;
      figures.set(a.id, f);
      group.add(f.group);
    }
    if (f.spec !== a.avatar) {
      f.spec = a.avatar;
      f.avatar?.dress(a.avatar);
    }
    f.seen = frame;
    return f;
  };

  const place = (f: Figure, a: Actor) => {
    if (f.placeholder) {
      const seat = a.seatId ? seatById(a.seatId) : null;
      const seatedEye = (seat?.seatHeight ?? DIMS.seatHeight) + DIMS.eyeSeatOffset;
      f.placeholder.update(a, DIMS.eyeStand + (seatedEye - DIMS.eyeStand) * a.sit, true);
      return;
    }
    const av = f.avatar!;
    av.group.visible = true;
    av.group.position.set(a.pos.x, 0, a.pos.z);
    av.group.rotation.y = a.yaw;
    if (a.seatId) {
      const fit = seatPlacementById(a.seatId);
      av.setSeat(fit.forward, fit.y, seatWeight(driveOf(a).phase, a.sit));
    } else {
      av.setSeat(0, 0, 0);
    }
  };

  /** 列表里已经没有的角色拿掉（forEach + 预先定义的回调：每帧不分配迭代器的 [key, value]）。 */
  const sweepOne = (f: Figure, id: string) => {
    if (f.seen === frame) return;
    f.avatar?.dispose();
    f.group.removeFromParent();
    figures.delete(id);
  };
  const sweep = () => figures.forEach(sweepOne);

  return {
    group,
    sync(actors, dt) {
      frame++;
      for (const a of actors) {
        const f = figureOf(a);
        place(f, a);
        const av = f.avatar;
        if (!av) continue;
        if (a.pose === "drinking") {
          f.drinkT += dt;
          if (f.drinkT >= DRINK_CYCLE) f.drinkT -= DRINK_CYCLE;
          // 从别的片段切到 drink 时它自己从头播（一次性片段）；喝完站着 idle，下一轮再切回来
          av.play(f.drinkT < CLIPS.drink.duration ? "drink" : "idle");
        } else {
          f.drinkT = 0;
          const c = avatarClip(driveOf(a), choice);
          av.play(c.clip, c);
        }
        av.update(dt);
      }
      sweep();
    },
    freeze(actors) {
      frame++;
      for (const a of actors) {
        const f = figureOf(a);
        place(f, a);
        const av = f.avatar;
        if (!av) continue;
        f.drinkT = CLIPS.drink.still;
        if (a.pose === "drinking") {
          av.still("drink");
          continue;
        }
        const d = driveOf(a);
        d.speed = a.pose === "walk" ? a.speed : 0;
        const c = avatarClip(d, choice);
        av.still(c.clip, c.at ?? CLIPS[c.clip].still);
      }
      sweep();
    },
    headTop(id, lift, out) {
      const f = figures.get(id);
      if (!f) return null;
      if (f.avatar) return f.avatar.headTop(lift, out);
      const p = f.group.position;
      return out.set(p.x, p.y + DIMS.avatarHeight + lift, p.z);
    },
    info: () =>
      [...figures].map(([id, f]) => ({
        id,
        real: f.avatar !== null,
        visible: f.group.visible && group.visible,
        clip: f.avatar?.clip() ?? null,
        time: f.avatar?.time() ?? 0,
        x: f.group.position.x,
        z: f.group.position.z,
      })),
    dispose() {
      for (const f of figures.values()) f.avatar?.dispose();
      figures.clear();
      group.removeFromParent();
    },
  };
}
