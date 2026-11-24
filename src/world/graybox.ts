import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type Layout, type Seat, type Vec2 } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";
import { boxGeometry } from "./shell";

/** 这些分组的座位是独立的椅子，需要画占位椅；沙发和躺椅的座位在家具本体上，不另画。 */
const CHAIR_GROUPS = new Set(["win", "tblA", "tblB", "read", "stool"]);

/** 窗边椅的椅背要低于窗边台面，不然会切掉长桌看海的视线。 */
const WIN_BACK = 0.24;
const BACK = 0.45;

export function chairGeometries(seat: Seat): THREE.BufferGeometry[] {
  const h = seat.seatHeight;
  // 本地坐标里 +z 是前方：椅背在 -z 一侧。
  const bh = seat.group === "win" ? WIN_BACK : BACK;
  const slab = new THREE.BoxGeometry(0.44, 0.06, 0.44).translate(0, h - 0.03, 0);
  const back = new THREE.BoxGeometry(0.44, bh, 0.06).translate(0, h + bh / 2, -0.22);
  const base = new THREE.BoxGeometry(0.3, h - 0.06, 0.3).translate(0, (h - 0.06) / 2, 0);
  return [slab, back, base].map((g) => g.rotateY(seat.yaw).translate(seat.pos.x, 0, seat.pos.z));
}

/** 所有占位家具合并成一个网格、一次绘制调用。M2 会用 Blender 家具替换它。 */
export function buildGraybox(layout: Layout): THREE.Mesh {
  const geos: THREE.BufferGeometry[] = [];
  for (const o of layout.obstacles) {
    geos.push(boxGeometry({ min: [o.rect.x0, 0, o.rect.z0], max: [o.rect.x1, o.height, o.rect.z1] }));
  }
  for (const s of layout.seats) {
    if (CHAIR_GROUPS.has(s.group)) geos.push(...chairGeometries(s));
    else if (s.group === "bean") geos.push(new THREE.BoxGeometry(0.7, s.seatHeight, 0.7).translate(s.pos.x, s.seatHeight / 2, s.pos.z));
  }
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("graybox: mergeGeometries failed (incompatible attributes)");
  const mesh = new THREE.Mesh(merged, toonMaterial(PALETTE.placeholder));
  mesh.name = "graybox";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 悬停在可入座的座位上时显示的地面圆环。 */
export function createHoverRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.42, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: true, depthWrite: false }),
  );
  ring.name = "hover-ring";
  ring.position.y = 0.02;
  ring.renderOrder = 10;
  ring.visible = false;
  return ring;
}

/** 这些分组的座位在占位家具"体积"里（沙发、豆袋、躺椅）：悬停圈若放在座位上会埋进占位盒，改放入座接近点。 */
const RING_AT_APPROACH = new Set(["sofaA", "sofaB", "bean", "lounger"]);

/** 悬停圈在地面上的位置（x、z）。 */
export function hoverRingAnchor(seat: Seat): Vec2 {
  return RING_AT_APPROACH.has(seat.group) ? seat.approach : seat.pos;
}
