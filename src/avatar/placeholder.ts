import * as THREE from "three";
import { DIMS, type Vec2 } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";

export type PlaceholderAvatar = {
  group: THREE.Group;
  /** eyeY：当前眼睛高度（站立 1.25，坐下更低）；整个小人随它下沉。 */
  update(state: { pos: Vec2; yaw: number }, eyeY: number, visible: boolean): void;
};

/** M1 的临时小人：胶囊身体 + 球头 + 一个标出正面的小鼻子。M3 换成真正的角色。 */
export function createPlaceholderAvatar(): PlaceholderAvatar {
  const group = new THREE.Group();
  group.name = "avatar";
  const mat = toonMaterial(PALETTE.placeholderAvatar);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.45, 6, 16), mat);
  body.position.y = 0.425;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), mat);
  head.position.y = DIMS.avatarHeight - 0.3;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.12), toonMaterial(PALETTE.outline));
  nose.position.set(0, DIMS.avatarHeight - 0.3, 0.32);
  // 阴影图只烘一次：小人不投影，但要接收阴影，否则在室内阴影里也像被阳光直射。
  for (const m of [body, head, nose]) m.receiveShadow = true;
  group.add(body, head, nose);
  return {
    group,
    update(state, eyeY, visible) {
      group.position.set(state.pos.x, eyeY - DIMS.eyeStand, state.pos.z);
      group.rotation.y = state.yaw;
      group.visible = visible;
    },
  };
}
