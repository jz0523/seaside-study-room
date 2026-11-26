import * as THREE from "three";
import { type Layout, type Seat, type Vec2 } from "../layout";
import { FIXTURES } from "./fixtures";
import { pickFurniture, type PickIndex } from "./pick";

export type Pick = { kind: "seat"; seatId: string } | { kind: "floor"; point: Vec2 } | null;

export type PickTargets = {
  /** 点击这些地面就走过去。 */
  floors: THREE.Object3D[];
  /** 墙和天花板：只挡住射线，从不被选中。 */
  walls: THREE.Object3D[];
  /** 家具里交给 Raycaster 的那部分（灰盒占位盒）：射线打到它时，按落点就近映射到座位。 */
  furniture: THREE.Object3D[];
  /**
   * 家具里的真模型（合并成批次的那些）：不交给 Raycaster，用批次的拾取索引求最近命中（world/pick.ts），语义同上。
   * 没有批次（参考模式、家具加载失败）时不给或给 null。
   */
  batch?: PickIndex | null;
  /**
   * 能坐的家具的 id（seatFurnitureIds）：给了它，批次里只有 replaces 在这个集合里的摆放才会映射到座位，
   * 点别的家具（桌子、台面、灯、摆件）什么都不选——否则拾取半径大的座位（躺椅 1.15 m）旁边的小圆桌整张都算"点躺椅"。不给就不筛。
   */
  seatFurniture?: ReadonlySet<string> | null;
  seats: Seat[];
};

/** 能坐的家具：每个座位自己的椅子（replaces = 座位 id），加上座位就在本体上的沙发和躺椅（replaces = 障碍物 id）。 */
export function seatFurnitureIds(layout: Layout): Set<string> {
  return new Set([...layout.seats.map((s) => s.id), ...layout.obstacles.filter((o) => o.kind === "sofa" || o.kind === "lounger").map((o) => o.id)]);
}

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

  /**
   * ndcX, ndcY ∈ [-1, 1]，y 向上为正。调用前相机的 matrixWorld 必须是最新的。只看射线打到的第一个面：
   * Raycaster 对外壳 / 建筑细部 / 灰盒的第一个命中，和拾取索引对家具批次的最近命中，两者取更近的那个（一样远时算前者）。
   */
  pick(ndcX: number, ndcY: number): Pick {
    this.ray.setFromCamera(this.ndc.set(ndcX, ndcY), this.camera);
    const first = this.ray.intersectObjects(this.targets, true)[0];
    const hit = this.t.batch ? pickFurniture(this.t.batch, this.ray.ray.origin, this.ray.ray.direction) : null;
    let point: { x: number; z: number };
    if (hit && (!first || hit.distance < first.distance)) {
      const id = this.t.batch!.replaces[hit.placementIndex] ?? null;
      if (this.t.seatFurniture && (id === null || !this.t.seatFurniture.has(id))) return null;
      point = hit.point;
    }
    else {
      if (!first) return null;
      const role = this.roleOf(first.object);
      if (role === "floor") return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
      if (role !== "furniture") return null;
      point = first.point;
    }
    let best: Seat | null = null;
    let bestD = Infinity;
    for (const s of this.t.seats) {
      const d = Math.hypot(s.pos.x - point.x, s.pos.z - point.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best && bestD <= seatPickRadius(best) ? { kind: "seat", seatId: best.id } : null;
  }
}
