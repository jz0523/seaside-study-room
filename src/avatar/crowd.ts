import * as THREE from "three";
import { AVATAR_BASE, DIMS, seatById } from "../layout";
import { type Actor } from "../actors/actor";
import { tooNearCamera } from "../actors/sight";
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
 * 画质（M5 批次 B，app/quality.ts）：setDetail 给出描边和动画的距离；view(camera) 每帧在相机定了之后调——离镜头超过 outlineM 的不画描边，
 * 超过 animFullM 或不在画面里的，下一帧起动画每 animEvery 帧才推一次（攒着的 dt 一起推，动作不变慢；各人错开帧，不在同一帧扎堆）。
 * 贴着镜头（M5 最终验收，actors/sight.ts 的 tooNearCamera）：view 里头的包围球离眼点不到 0.5 m 的角色整个不画（连描边），退到 0.6 m 外恢复；
 * 这样的角色 headTop 返回 null（不挂气泡，也不占气泡的"头"那块地方）。在所有画质档、所有视角下都生效（截图冻结时也是：freeze 之后 view 照样跑）。
 */
export type CrowdDetail = { outlineM: number; animFullM: number; animEvery: number };
export const FULL_DETAIL: CrowdDetail = Object.freeze({ outlineM: Infinity, animFullM: Infinity, animEvery: 1 });
/** near：因为贴着镜头而隐藏着（这时 visible 也是 false）；head：头的中心（世界坐标，贴镜头的判断用的那个点）。 */
export type CrowdFigureInfo = { id: string; real: boolean; visible: boolean; near: boolean; head: { x: number; y: number; z: number }; clip: RuntimeClip | null; time: number; x: number; z: number; outline: boolean; throttled: boolean };
export type Crowd = {
  group: THREE.Group;
  sync(actors: readonly Actor[], dt: number): void;
  freeze(actors: readonly Actor[]): void;
  headTop(id: string, lift: number, out: THREE.Vector3): THREE.Vector3 | null;
  info(): CrowdFigureInfo[];
  setDetail(detail: CrowdDetail): void;
  view(camera: THREE.Camera): void;
  /** 调试 / 测试：现在画着描边的角色数、动画减帧的角色数。 */
  detailInfo(): { outlined: number; throttled: number; detail: CrowdDetail };
  dispose(): void;
};

/** 站着喝茶时多久喝一口（秒）：drink 片段 2.6 s，之后站着歇一会儿。 */
export const DRINK_CYCLE = 7;

type Figure = {
  avatar: Avatar | null;
  placeholder: PlaceholderAvatar | null;
  group: THREE.Group;
  spec: Actor["avatar"];
  drinkT: number;
  seen: number;
  /** 错开减帧用的序号。 */
  slot: number;
  /** 画着描边；离得远 / 不在画面里（动画减帧）；减帧时攒着没推的 dt。 */
  outline: boolean;
  far: boolean;
  pendingDt: number;
  /** 贴着镜头、不画（view 每帧定）。 */
  near: boolean;
};

/** 角色的根离镜头（水平）超过这么远就不用再算头的位置：头离根最多约半米（坐着往前探），隐藏的门槛是头的球心离眼点 0.9 m 以内。 */
const NEAR_PREFILTER_M = 2;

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
  let slots = 0;
  let detail: CrowdDetail = FULL_DETAIL;
  const frustum = new THREE.Frustum();
  const vp = new THREE.Matrix4();
  const sphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const camPos = new THREE.Vector3();

  const figureOf = (a: Actor): Figure => {
    let f = figures.get(a.id);
    if (!f) {
      if (assets) {
        const avatar = createAvatar(assets, undefined, { spec: a.avatar });
        f = { avatar, placeholder: null, group: avatar.group, spec: a.avatar, drinkT: 0, seen: frame, slot: slots++, outline: true, far: false, pendingDt: 0, near: false };
      } else {
        const placeholder = createPlaceholderAvatar();
        f = { avatar: null, placeholder, group: placeholder.group, spec: a.avatar, drinkT: 0, seen: frame, slot: slots++, outline: true, far: false, pendingDt: 0, near: false };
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
  const viewOne = (f: Figure) => {
    const p = f.group.position;
    const d = Math.hypot(p.x - camPos.x, p.z - camPos.z);
    const outline = d <= detail.outlineM;
    if (outline !== f.outline) {
      f.outline = outline;
      f.avatar?.setOutline(outline);
    }
    sphere.center.set(p.x, DIMS.avatarHeight / 2, p.z);
    f.far = detail.animEvery > 1 && (d > detail.animFullM || !frustum.intersectsSphere(sphere));
    // 贴着镜头：整个不画（place 每帧把它设回可见，这里在相机定了之后再关；离得远的不用算头在哪）
    let near = false;
    if (d < NEAR_PREFILTER_M) near = tooNearCamera(camPos, headCenter(f, head), f.near);
    f.near = near;
    f.group.visible = !near;
  };
  /** 头的中心（世界坐标）：头顶往下半个头高。真角色跟着头的姿势走；占位小人按它的头球摆的高度。 */
  const head = new THREE.Vector3();
  const headCenter = (f: Figure, out: THREE.Vector3): THREE.Vector3 => {
    if (f.avatar) return f.avatar.headTop(-AVATAR_BASE.headHeight / 2, out);
    const p = f.group.position;
    return out.set(p.x, p.y + DIMS.avatarHeight - 0.3, p.z);
  };
  /** 这一帧推不推它的动画、推多少：不减帧 = dt；减帧 = 轮到它的那一帧推攒着的全部，其余帧 0（不推）。 */
  const animDt = (f: Figure, dt: number): number => {
    if (!f.far) {
      const d = dt + f.pendingDt;
      f.pendingDt = 0;
      return d;
    }
    f.pendingDt += dt;
    if ((frame + f.slot) % detail.animEvery !== 0) return 0;
    const d = f.pendingDt;
    f.pendingDt = 0;
    return d;
  };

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
        const step = animDt(f, dt);
        if (step > 0 || !f.far) av.update(step);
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
        f.pendingDt = 0;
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
      if (!f || f.near) return null;
      if (f.avatar) return f.avatar.headTop(lift, out);
      const p = f.group.position;
      return out.set(p.x, p.y + DIMS.avatarHeight + lift, p.z);
    },
    info: () =>
      [...figures].map(([id, f]) => ({
        id,
        real: f.avatar !== null,
        visible: f.group.visible && group.visible,
        near: f.near,
        head: ((v) => ({ x: v.x, y: v.y, z: v.z }))(headCenter(f, new THREE.Vector3())),
        clip: f.avatar?.clip() ?? null,
        time: f.avatar?.time() ?? 0,
        x: f.group.position.x,
        z: f.group.position.z,
        outline: f.outline,
        throttled: f.far,
      })),
    setDetail(d) {
      detail = d;
    },
    view(camera) {
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(vp);
      camera.getWorldPosition(camPos);
      figures.forEach(viewOne);
    },
    detailInfo() {
      let outlined = 0;
      let throttled = 0;
      for (const f of figures.values()) {
        if (f.avatar && f.outline) outlined++;
        if (f.far) throttled++;
      }
      return { outlined, throttled, detail };
    },
    dispose() {
      for (const f of figures.values()) f.avatar?.dispose();
      figures.clear();
      group.removeFromParent();
    },
  };
}
