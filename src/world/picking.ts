import * as THREE from "three";
import { type Seat, type Vec2 } from "../layout";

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

/** 家具表面落点离座位水平距离不超过这个值，就算点中该座位（按 seat.group）。 */
const PICK_RADIUS: Record<string, number> = {
  bean: 0.5, // 豆袋本体半宽 0.35
  sofaA: 0.75, // 沙发两个坐垫间距 1 m，取最近的座位
  sofaB: 0.75,
  lounger: 1.15, // 整个躺椅（长 1.9 m）都选中它的座位
};
/** 椅子和凳子：椅面与椅背都在座位 0.33 m 以内，而所有桌沿离座位至少 0.40 m。 */
const DEFAULT_PICK_RADIUS = 0.35;

export function seatPickRadius(seat: Seat): number {
  return PICK_RADIUS[seat.group] ?? DEFAULT_PICK_RADIUS;
}

export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly targets: THREE.Object3D[];
  private readonly furniture: ReadonlySet<THREE.Object3D>;
  private readonly floors: ReadonlySet<THREE.Object3D>;

  constructor(
    private readonly camera: THREE.Camera,
    private readonly t: PickTargets,
  ) {
    this.targets = [...t.floors, ...t.walls, ...t.furniture];
    this.furniture = new Set(t.furniture);
    this.floors = new Set(t.floors);
  }

  /** ndcX, ndcY ∈ [-1, 1]，y 向上为正。调用前相机的 matrixWorld 必须是最新的。只看射线打到的第一个面。 */
  pick(ndcX: number, ndcY: number): Pick {
    this.ray.setFromCamera(this.ndc.set(ndcX, ndcY), this.camera);
    const first = this.ray.intersectObjects(this.targets, false)[0];
    if (!first) return null;
    if (this.floors.has(first.object)) return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
    if (!this.furniture.has(first.object)) return null;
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
