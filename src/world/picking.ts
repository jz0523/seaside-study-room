import * as THREE from "three";
import { type Seat, type Vec2 } from "../layout";
import { FIXTURES } from "./fixtures";

export type Pick = { kind: "seat"; seatId: string } | { kind: "floor"; point: Vec2 } | null;

export type PickTargets = {
  /** 点击这些地面就走过去。 */
  floors: THREE.Object3D[];
  /** 墙和天花板：只挡住射线，从不被选中。 */
  walls: THREE.Object3D[];
  /** 家具（现在是占位盒，以后是真家具）：射线打到它时，按落点就近映射到座位。 */
  furniture: THREE.Object3D[];
  seats: Seat[];
};

export function seatPickRadius(seat: Seat): number {
  return FIXTURES[seat.fixture].pickRadius;
}

type Role = "floor" | "wall" | "furniture";

export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly targets: THREE.Object3D[];
  /** 根对象 → 类别。家具可以是一组子网格（GLB 的 Group），命中子网格后沿 parent 找到登记过的根。 */
  private readonly roles = new Map<THREE.Object3D, Role>();

  constructor(
    private readonly camera: THREE.Camera,
    private readonly t: PickTargets,
  ) {
    this.targets = [...t.floors, ...t.walls, ...t.furniture];
    for (const o of t.walls) this.roles.set(o, "wall");
    for (const o of t.furniture) this.roles.set(o, "furniture");
    for (const o of t.floors) this.roles.set(o, "floor");
  }

  private roleOf(obj: THREE.Object3D): Role | null {
    for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
      const r = this.roles.get(o);
      if (r) return r;
    }
    return null;
  }

  /** ndcX, ndcY ∈ [-1, 1]，y 向上为正。调用前相机的 matrixWorld 必须是最新的。只看射线打到的第一个面。 */
  pick(ndcX: number, ndcY: number): Pick {
    this.ray.setFromCamera(this.ndc.set(ndcX, ndcY), this.camera);
    const first = this.ray.intersectObjects(this.targets, true)[0];
    if (!first) return null;
    const role = this.roleOf(first.object);
    if (role === "floor") return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
    if (role !== "furniture") return null;
    let best: Seat | null = null;
    let bestD = Infinity;
    for (const s of this.t.seats) {
      const d = Math.hypot(s.pos.x - first.point.x, s.pos.z - first.point.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best && bestD <= seatPickRadius(best) ? { kind: "seat", seatId: best.id } : null;
  }
}
