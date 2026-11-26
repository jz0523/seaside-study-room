import * as THREE from "three";

/**
 * 小人的骨骼（blender/build_avatar.py 的 BONES）：17 根，L = 小人自己的左手边（面朝 +Z 时是 +X）。
 * 每根骨在绑定姿势里的朝向都是单位旋转（骨的局部轴 = 模型的 x / y / z），所以"骨的局部四元数"就是
 * "在父骨的坐标系里、按模型轴表示的旋转"：同一组数在 Blender 的 pose bone 和这里的 bone.quaternion 里含义相同。
 */
export const BONES = [
  "hips", "spine", "chest", "neck", "head",
  "upperArmL", "foreArmL", "handL",
  "upperArmR", "foreArmR", "handR",
  "thighL", "shinL", "footL",
  "thighR", "shinR", "footR",
] as const;
export type BoneName = (typeof BONES)[number];
export const BONE_PARENT: Record<BoneName, BoneName | null> = {
  hips: null, spine: "hips", chest: "spine", neck: "chest", head: "neck",
  upperArmL: "chest", foreArmL: "upperArmL", handL: "foreArmL",
  upperArmR: "chest", foreArmR: "upperArmR", handR: "foreArmR",
  thighL: "hips", shinL: "thighL", footL: "shinL",
  thighR: "hips", shinR: "thighR", footR: "shinR",
};
export const isBoneName = (s: string): s is BoneName => (BONES as readonly string[]).includes(s);

/** 一个静态姿势：根骨（hips）相对绑定姿势的平移（米，模型坐标），和若干骨的局部四元数 [x, y, z, w]（没列出的骨 = 绑定姿势）。 */
export type Pose = { hips?: readonly number[]; rot: Partial<Record<BoneName, readonly number[]>> };

export type Rig = { bones: Record<BoneName, THREE.Bone>; rest: Record<BoneName, THREE.Vector3> };

/** 从一棵骨骼树里按名字取出 17 根骨，记下它们绑定姿势的局部位置。缺骨就抛错。 */
export function rigOf(root: THREE.Object3D): Rig {
  const bones = {} as Record<BoneName, THREE.Bone>;
  const rest = {} as Record<BoneName, THREE.Vector3>;
  root.traverse((o) => {
    if (o instanceof THREE.Bone && isBoneName(o.name)) {
      bones[o.name] = o;
      rest[o.name] = o.position.clone();
    }
  });
  for (const name of BONES) if (!bones[name]) throw new Error(`avatar: bone "${name}" is missing`);
  return { bones, rest };
}

/** 把姿势摆到骨骼上（null = 回到绑定姿势）。只改骨的局部旋转和根骨的位置；世界矩阵由调用方（或渲染器）更新。 */
export function applyPose(rig: Rig, pose: Pose | null): void {
  for (const name of BONES) {
    const q = pose?.rot[name];
    if (q) rig.bones[name].quaternion.set(q[0]!, q[1]!, q[2]!, q[3]!);
    else rig.bones[name].quaternion.identity();
    rig.bones[name].position.copy(rig.rest[name]);
  }
  const h = pose?.hips;
  if (h) rig.bones.hips.position.add(new THREE.Vector3(h[0]!, h[1]!, h[2]!));
}
