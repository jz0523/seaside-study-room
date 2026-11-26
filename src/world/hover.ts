import * as THREE from "three";
import { type Seat, type Vec2 } from "../layout";
import { FLAT } from "../env/palette";
import { RENDER_ORDER } from "../env/renderOrder";
import { FIXTURES } from "./fixtures";

/** 悬停圈离地多高（m）：在接触贴片（0.004）和休息室的地毯顶面（0.02）之上——懒人沙发的圈落在入座点上，那里铺着地毯。 */
export const HOVER_RING_Y = 0.028;

/** 悬停在可入座的座位上时显示的地面圆环。 */
export function createHoverRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.42, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: FLAT.hoverRing, transparent: true, opacity: 0.85, depthTest: true, depthWrite: false }),
  );
  ring.name = "hover-ring";
  ring.position.y = HOVER_RING_Y;
  ring.renderOrder = RENDER_ORDER.hoverRing;
  ring.visible = false;
  return ring;
}

/** 悬停圈在地面上的位置（x、z）：座位埋在家具体积里（沙发、豆袋、躺椅）时放入座接近点，否则放座位上。 */
export function hoverRingAnchor(seat: Seat): Vec2 {
  return FIXTURES[seat.fixture].ringAt === "approach" ? seat.approach : seat.pos;
}
