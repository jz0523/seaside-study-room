import * as THREE from "three";
import { type Layout, type Rect, type Seat, type Spot, type Vec2 } from "../layout";
import { FIXTURES } from "./fixtures";
import { pickFurniture, type PickIndex } from "./pick";

export type SpotId = Spot["id"];
export type Pick = { kind: "seat"; seatId: string } | { kind: "floor"; point: Vec2 } | { kind: "spot"; spotId: SpotId } | null;

/**
 * 能点的站位点（M4 批次 D）：茶水台（spot "tea"）和分享墙（spot "wall"）。
 *   objects  射线打到这些对象（软木板、墙上的便利贴贴片）= 点了这个站位点（它们本来在 walls 里，这里的登记优先）。
 *   rects    射线打到的家具（批次或灰盒）的落点在这个地面矩形里 = 点了这个站位点（茶水台本身、台上的茶具和点心、上方的搁板）。
 */
export type SpotTargets = { objects: Array<{ object: THREE.Object3D; id: SpotId }>; rects: Array<{ rect: Rect; id: SpotId }> };

/** 茶水台：台面矩形外扩一圈（台上的摆件和北墙上的搁板都落在里面）。 */
export const TEA_PICK_GROW = 0.15;
export function spotRects(layout: Layout): SpotTargets["rects"] {
  const tea = layout.obstacles.find((o) => o.id === "tea-counter");
  if (!tea) return [];
  const g = TEA_PICK_GROW;
  return [{ id: "tea", rect: { x0: tea.rect.x0 - g, z0: tea.rect.z0 - g, x1: tea.rect.x1 + g, z1: tea.rect.z1 + g } }];
}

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
  /** 茶水台和分享墙（M4 批次 D）；不给 = 没有站位点可点。 */
  spots?: SpotTargets | null;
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
  private readonly spotOf = new Map<THREE.Object3D, SpotId>();

  constructor(
    private readonly camera: THREE.Camera,
    private readonly t: PickTargets,
  ) {
    const spotObjects = (t.spots?.objects ?? []).map((s) => s.object).filter((o) => ![...t.floors, ...t.walls, ...t.furniture].includes(o));
    this.targets = [...t.floors, ...t.walls, ...t.furniture, ...spotObjects];
    for (const o of t.walls) this.roles.set(o, "wall");
    for (const o of t.furniture) this.roles.set(o, "furniture");
    for (const o of t.floors) this.roles.set(o, "floor");
    for (const s of t.spots?.objects ?? []) this.spotOf.set(s.object, s.id);
  }

  private roleOf(obj: THREE.Object3D): Role | null {
    for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
      const r = this.roles.get(o);
      if (r) return r;
    }
    return null;
  }

  private spotObject(obj: THREE.Object3D): SpotId | null {
    for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
      const s = this.spotOf.get(o);
      if (s) return s;
    }
    return null;
  }

  /** 家具上的落点在哪个站位点的矩形里（茶水台）。 */
  private spotAt(p: { x: number; z: number }): SpotId | null {
    for (const s of this.t.spots?.rects ?? []) if (p.x >= s.rect.x0 && p.x <= s.rect.x1 && p.z >= s.rect.z0 && p.z <= s.rect.z1) return s.id;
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
      const spot = this.spotAt(hit.point);
      if (spot) return { kind: "spot", spotId: spot };
      const id = this.t.batch!.replaces[hit.placementIndex] ?? null;
      if (this.t.seatFurniture && (id === null || !this.t.seatFurniture.has(id))) return null;
      point = hit.point;
    }
    else {
      if (!first) return null;
      const spot = this.spotObject(first.object);
      if (spot) return { kind: "spot", spotId: spot };
      const role = this.roleOf(first.object);
      if (role === "floor") return { kind: "floor", point: { x: first.point.x, z: first.point.z } };
      if (role !== "furniture") return null;
      const near = this.spotAt(first.point);
      if (near) return { kind: "spot", spotId: near };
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
