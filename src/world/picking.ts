import * as THREE from "three";
import { type Vec2 } from "../layout";

export type Pick = { kind: "seat"; seatId: string } | { kind: "floor"; point: Vec2 } | null;

/** 座位拾取盒被家具挡住不超过这么远时仍算点中座位（例如沙发座位在沙发盒子里面）。 */
const SEAT_BEHIND_TOLERANCE = 0.8;

export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly targets: THREE.Object3D[];

  /** floors：可以点击行走的地面；blockers：墙、天花板、家具（挡住点击）；proxies：座位拾取盒。 */
  constructor(
    private readonly camera: THREE.Camera,
    private readonly floors: THREE.Object3D[],
    blockers: THREE.Object3D[],
    proxies: THREE.Object3D[],
  ) {
    this.targets = [...floors, ...blockers, ...proxies];
  }

  /** ndcX, ndcY ∈ [-1, 1]，y 向上为正。调用前相机的 matrixWorld 必须是最新的。 */
  pick(ndcX: number, ndcY: number): Pick {
    this.ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.ray.intersectObjects(this.targets, false);
    const first = hits[0];
    if (!first) return null;
    for (const h of hits) {
      if (h.distance - first.distance > SEAT_BEHIND_TOLERANCE) break;
      const id = h.object.userData.seatId;
      if (typeof id === "string") return { kind: "seat", seatId: id };
    }
    if (this.floors.includes(first.object)) return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
    return null;
  }
}
