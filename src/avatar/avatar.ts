import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { celDecalMaterial } from "../env/cel";
import { outlineMaterial } from "../env/outline";
import { CONTACT, patchGeometry } from "../world/contact";
import { AVATAR_BODY, AVATAR_OUTLINE, RUNTIME_CLIPS, type AvatarAssets, type RuntimeClip } from "./assets";
import { CLIPS, FADE, drinkLift, type ClipName } from "./clips";
import { DEFAULT_AVATAR, lookOf, validateLook, type AvatarSpec } from "./looks";
import { DEFAULT_LOOK, createAvatarMaterial, type AvatarLook } from "./material";
import { applyPose, rigOf, type Pose, type Rig } from "./rig";
import { sortedAcc, wearGeometry, wearKey, type Wear } from "./wear";

/** 脚下的接触贴片比两只鞋大这么一圈。 */
const FOOT_GROW = 0.025;

export type PlayOptions = {
  /** 播放速度（缺省 1）。 */
  rate?: number;
  /** 不自己走时间，定在片段的这个时刻（秒）；缺省 / null = 正常播放。 */
  at?: number | null;
  /** 已经在播这个片段时也从头开始（一次性的片段再播一遍）。 */
  restart?: boolean;
};

/**
 * 一个角色实例（M3 批次 B 的工厂）。
 *   group      放进场景的根：原点在两脚之间的地面上，面朝 +Z。位置和朝向由使用者摆。
 *   setLook    换色（只改 uniform）。
 *   play       切到一个片段（和正在播的交叉淡入 FADE 秒）；每帧都可以调，片段没变就只更新速度 / 时刻。
 *   still      冻结在一个片段的固定时刻（缺省 = 它的代表帧），没有淡入：截图和帧哈希用。
 *   update     推进动画（秒）。
 *   setSeat    坐着时身体相对根的偏移（沿朝向往前 forward、抬高 y，乘上 weight）；weight ≥ 0.5 时脚下的接触贴片隐藏。
 *   headMount  挂在 head 骨上的一个组：它的子物体按"模型坐标"摆（头发、配饰直接用建模时的坐标），跟着头走。
 *   handMount  挂在 handR 骨上的一个组，同理（茶杯）。
 *   setWear    换发型 / 配饰（批次 C）：头上的东西并成一个网格 + 一个描边外壳，挂在 headMount 下（avatar.wear / avatar.wearOutline）。
 *   dress      按外观数据（规格 5.4，looks.ts 的 AvatarSpec）整个换装 = setLook(颜色) + setWear(发型、配饰)。
 *   headTop    头顶上方 lift 米的世界坐标（头顶气泡的锚点；跟着头的姿势走）。
 *   setPose    摆一个静态姿势（排排站的弯曲姿势图用）；会停掉动画。
 * 茶杯：播 drink / drinkSeated 时出现在右手里（一直是正的，举到嘴边时朝脸斜一点），别的片段隐藏。
 * 几何体、片段和描边材质在所有实例之间共享（同样打扮的角色连头上那个并好的网格也共享）；骨架、材质（一组颜色 uniform）和 mixer 是每个实例自己的。
 * 一个角色 = 身体 1 次绘制 + 身体描边 1 次 + 头上的东西 1 次 + 它的描边 1 次（+ 接触贴片 1 次；喝茶时茶杯再 1 次）。
 */
export type Avatar = {
  group: THREE.Group;
  rig: Rig;
  headMount: THREE.Group;
  handMount: THREE.Group;
  look(): AvatarLook;
  setLook(look: AvatarLook): void;
  wear(): Wear;
  setWear(wear: Wear): void;
  /** 上一次 dress 的外观数据；没 dress 过（只用 setLook / setWear 调过）= null。 */
  spec(): AvatarSpec | null;
  dress(spec: AvatarSpec): void;
  headTop(lift: number, out?: THREE.Vector3): THREE.Vector3;
  play(clip: RuntimeClip, opts?: PlayOptions): void;
  still(clip: RuntimeClip, time?: number): void;
  update(dt: number): void;
  setSeat(forward: number, y: number, weight: number): void;
  setPose(pose: Pose | null): void;
  /** 身体和头上东西的描边外壳画不画（M5 画质档：远处的 NPC 不画，省 2 次绘制调用）。默认画。 */
  setOutline(on: boolean): void;
  /** 正在播（或冻结在）哪个片段、到了哪个时刻；还没播过 = null。 */
  clip(): RuntimeClip | null;
  time(): number;
  /** 某个片段在上一次 update / still 里实际占的权重（mixer 用的那个数，0–1；全部片段的权重和是 1）。测试和调试用。 */
  weightOf(clip: RuntimeClip): number;
  dispose(): void;
};

const stillTime = (clip: RuntimeClip) => CLIPS[clip === "drinkSeated" ? "drink" : (clip as ClipName)].still;
const loops = (clip: RuntimeClip) => CLIPS[clip === "drinkSeated" ? "drink" : (clip as ClipName)].loop;

export const WEAR_MESH = "avatar.wear";
export const WEAR_OUTLINE = "avatar.wearOutline";
export const CUP_MESH = "avatar.cup";
const DRINKS: readonly RuntimeClip[] = ["drink", "drinkSeated"];

/** look：只给颜色（发型、配饰是默认的短发、无配饰）；opts.spec：按外观数据整个打扮（给了它就不看 look）。 */
export function createAvatar(assets: AvatarAssets, look: AvatarLook = DEFAULT_LOOK, opts: { contact?: boolean; spec?: AvatarSpec } = {}): Avatar {
  let spec: AvatarSpec | null = opts.spec ? validateLook(opts.spec) : null;
  if (spec) look = lookOf(spec);
  const group = new THREE.Group();
  group.name = "avatar";
  const figure = new THREE.Group(); // 身体相对根的偏移（坐到家具上时）
  figure.name = "avatar.figure";
  group.add(figure);
  const tree = SkeletonUtils.clone(assets.template);
  figure.add(tree);
  let body: THREE.SkinnedMesh | null = null;
  tree.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.name === AVATAR_BODY) body = o;
  });
  const mesh = body as THREE.SkinnedMesh | null;
  if (!mesh) throw new Error("avatar: the template has no body mesh");
  const mat = createAvatarMaterial(look);
  mesh.material = mat.material;
  // 描边外壳：同一副骨架上的第二个蒙皮网格（不另克隆骨架）
  const hull = new THREE.SkinnedMesh(assets.hull, outlineMaterial());
  hull.name = AVATAR_OUTLINE;
  hull.bind(mesh.skeleton, mesh.bindMatrix);
  hull.castShadow = false;
  hull.receiveShadow = false;
  hull.frustumCulled = false;
  hull.raycast = () => {};
  mesh.parent!.add(hull);
  const rig = rigOf(tree);

  const headMount = new THREE.Group();
  headMount.name = "avatar.headMount";
  headMount.position.copy(assets.headOrigin).negate();
  rig.bones.head.add(headMount);
  const handMount = new THREE.Group();
  handMount.name = "avatar.handMount";
  handMount.position.copy(assets.handOrigin).negate();
  rig.bones.handR.add(handMount);

  // 头上的东西：一个网格 + 一个描边外壳（几何体按打扮缓存在 assets.wear 里，同样打扮的角色共享）
  let worn: Wear = { hair: spec?.hair ?? DEFAULT_AVATAR.hair, acc: sortedAcc(spec?.acc ?? DEFAULT_AVATAR.acc) };
  const first = wearGeometry(assets.wear, worn);
  const wearMesh = new THREE.Mesh(first.geometry, mat.wear);
  wearMesh.name = WEAR_MESH;
  const wearHull = new THREE.Mesh(first.hull, outlineMaterial());
  wearHull.name = WEAR_OUTLINE;
  // 茶杯：挂在右手的挂点下，位置 = 手骨的关节 + cupGrip（绑定姿势里手骨的轴就是模型的轴）；朝向每帧摆正（syncCup）
  const cup = new THREE.Mesh(assets.wear.cup, mat.wear);
  cup.name = CUP_MESH;
  cup.position.copy(assets.handOrigin).add(assets.wear.cupGrip);
  cup.visible = false;
  for (const m of [wearMesh, wearHull, cup]) {
    m.castShadow = false;
    m.receiveShadow = false;
    m.raycast = () => {};
  }
  headMount.add(wearMesh, wearHull);
  handMount.add(cup);

  let patch: THREE.Mesh | null = null;
  if (opts.contact !== false) {
    // patchGeometry 会把矩形每边外扩 CONTACT.grow（家具用的 5 cm）：小人脚下的影子只比两只鞋大 FOOT_GROW 一圈
    const inset = CONTACT.grow - FOOT_GROW;
    const f = assets.feet;
    patch = new THREE.Mesh(patchGeometry({ minX: f.minX + inset, maxX: f.maxX - inset, minZ: f.minZ + inset, maxZ: f.maxZ - inset }).translate(0, CONTACT.y, 0), celDecalMaterial("floorContact"));
    patch.name = "avatar.contact";
    patch.castShadow = false;
    patch.receiveShadow = true;
    patch.raycast = () => {};
    group.add(patch);
  }

  // 动画：第一次 play / still 时才建 mixer（排排站里只摆静态姿势的那些不需要）
  let mixer: THREE.AnimationMixer | null = null;
  const actions = {} as Record<RuntimeClip, THREE.AnimationAction>;
  /** 每个片段没归一化的权重：正在播的朝 1 走、其余的朝 0 走，每帧除以它们的和再交给 mixer（权重和永远是 1：不会漏出绑定姿势）。 */
  const raw = RUNTIME_CLIPS.map(() => 0);
  let current: RuntimeClip | null = null;
  const ensure = () => {
    if (mixer) return;
    mixer = new THREE.AnimationMixer(tree);
    for (const name of RUNTIME_CLIPS) {
      const a = mixer.clipAction(assets.clips[name]);
      if (!loops(name)) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      a.enabled = false;
      a.weight = 0;
      a.play();
      actions[name] = a;
    }
  };
  const applyWeights = () => {
    let sum = 0;
    for (const w of raw) sum += w;
    for (let i = 0; i < raw.length; i++) {
      const a = actions[RUNTIME_CLIPS[i]!];
      const w = sum > 0 ? raw[i]! / sum : 0;
      a.enabled = w > 0;
      a.weight = w;
    }
  };
  const start = (name: RuntimeClip) => {
    const a = actions[name];
    a.reset(); // 时刻回到 0；一次性的片段播完后被 mixer 暂停，这里解开
    a.enabled = false;
  };
  // 茶杯：只在喝的片段里出现；杯子的世界朝向 = 角色的朝向（杯口朝上），手举到嘴边时绕角色的横轴朝脸斜 cupTilt 度——手怎么转它都是正的
  const qHand = new THREE.Quaternion();
  const qBody = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const X = new THREE.Vector3(1, 0, 0);
  const syncCup = () => {
    const on = current !== null && DRINKS.includes(current);
    cup.visible = on;
    if (!on) return;
    handMount.getWorldQuaternion(qHand);
    figure.getWorldQuaternion(qBody);
    qTilt.setFromAxisAngle(X, -THREE.MathUtils.degToRad(assets.wear.cupTilt) * drinkLift(actions[current!].time));
    cup.quaternion.copy(qHand.invert()).multiply(qBody).multiply(qTilt);
  };

  const setWear = (w: Wear) => {
    const next = { hair: w.hair, acc: sortedAcc(w.acc) };
    if (wearKey(next) === wearKey(worn)) return;
    const g = wearGeometry(assets.wear, next);
    worn = next;
    wearMesh.geometry = g.geometry;
    wearHull.geometry = g.hull;
  };

  return {
    group,
    rig,
    headMount,
    handMount,
    look: mat.look,
    setLook: mat.setLook,
    wear: () => worn,
    setWear,
    spec: () => spec,
    dress(s) {
      spec = validateLook(s);
      mat.setLook(lookOf(spec));
      setWear({ hair: spec.hair, acc: spec.acc });
    },
    headTop(lift, out = new THREE.Vector3()) {
      headMount.updateWorldMatrix(true, false);
      out.set(0, assets.headTop, 0).applyMatrix4(headMount.matrixWorld);
      out.y += lift;
      return out;
    },
    play(clip, o = {}) {
      ensure();
      const i = RUNTIME_CLIPS.indexOf(clip);
      if (clip !== current || o.restart) {
        // 循环片段如果还没淡出完（比如走 → 站 → 又走），接着它现在的相位播，不从头来
        if (o.restart || !loops(clip) || raw[i]! <= 0) start(clip);
        if (current === null) raw[i] = 1; // 第一个片段：没有可以淡出的东西，直接到位
        current = clip;
      }
      const a = actions[clip];
      if (o.at != null) {
        a.setEffectiveTimeScale(0);
        a.time = Math.min(a.getClip().duration, Math.max(0, o.at));
      } else {
        a.setEffectiveTimeScale(o.rate ?? 1);
      }
    },
    still(clip, time = stillTime(clip)) {
      ensure();
      raw.fill(0);
      raw[RUNTIME_CLIPS.indexOf(clip)] = 1;
      current = clip;
      start(clip);
      const a = actions[clip];
      a.setEffectiveTimeScale(0);
      a.time = Math.min(a.getClip().duration, Math.max(0, time));
      applyWeights();
      mixer!.update(0);
      syncCup();
    },
    update(dt) {
      if (!mixer || current === null) return;
      const step = dt / FADE;
      const cur = RUNTIME_CLIPS.indexOf(current);
      for (let i = 0; i < raw.length; i++) raw[i] = i === cur ? Math.min(1, raw[i]! + step) : Math.max(0, raw[i]! - step);
      applyWeights();
      mixer.update(dt);
      syncCup();
    },
    setSeat(forward, y, weight) {
      figure.position.set(0, y * weight, forward * weight);
      if (patch) patch.visible = weight < 0.5;
    },
    setPose(pose) {
      if (mixer) {
        mixer.stopAllAction();
        mixer = null;
        raw.fill(0);
      }
      current = null;
      applyPose(rig, pose);
      syncCup();
    },
    setOutline(on) {
      hull.visible = on;
      wearHull.visible = on;
    },
    clip: () => current,
    time: () => (current && mixer ? actions[current].time : 0),
    weightOf: (clip) => (mixer ? actions[clip].getEffectiveWeight() : 0),
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(tree);
      }
      mesh.skeleton.dispose();
      mat.material.dispose();
      mat.wear.dispose();
      patch?.geometry.dispose();
      group.removeFromParent();
    },
  };
}

export type AvatarFigure = { group: THREE.Group; rig: Rig; setPose(pose: Pose | null): void };

/** 一个摆着固定姿势的小人（排排站的 avatar-turnaround / avatar-bends 用）。contact：脚下要不要接触贴片（站着的要，坐着的不要）。 */
export function createAvatarFigure(assets: AvatarAssets, pose: Pose | null = null, opts: { contact?: boolean } = {}): AvatarFigure {
  const a = createAvatar(assets, DEFAULT_LOOK, opts);
  a.setPose(pose);
  return { group: a.group, rig: a.rig, setPose: a.setPose };
}
