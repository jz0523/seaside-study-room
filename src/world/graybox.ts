import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type Layout, type Seat } from "../layout";
import { celMaterial } from "../env/cel";
import { outlineHull } from "../env/outline";
import { FIXTURES } from "./fixtures";
import { boxGeometry } from "./shell";

/** 窗边椅的椅背要低于窗边台面，不然会切掉长桌看海的视线。 */
const WIN_BACK = 0.24;
const BACK = 0.45;

export function chairGeometries(seat: Seat): THREE.BufferGeometry[] {
  const h = seat.seatHeight;
  // 本地坐标里 +z 是前方：椅背在 -z 一侧。
  const bh = seat.fixture === "chairLow" ? WIN_BACK : BACK;
  const slab = new THREE.BoxGeometry(0.44, 0.06, 0.44).translate(0, h - 0.03, 0);
  const back = new THREE.BoxGeometry(0.44, bh, 0.06).translate(0, h + bh / 2, -0.22);
  const base = new THREE.BoxGeometry(0.3, h - 0.06, 0.3).translate(0, (h - 0.06) / 2, 0);
  return [slab, back, base].map((g) => g.rotateY(seat.yaw).translate(seat.pos.x, 0, seat.pos.z));
}

/**
 * 所有占位家具合并成一个网格、一次绘制调用，外加一个描边外壳（再一次调用）。M2 逐件用 Blender 家具替换它：
 * skip 里的座位 / 障碍物 id 已经有真模型，不再画占位盒（家具没加载出来时 skip 为空 = 完整灰盒）。
 * 拾取只用 mesh：外壳比实体大一圈，不能当拾取目标。
 * ids：实际画了占位盒的障碍物 / 座位 id（沙发、躺椅上的座位没有自己的盒子，不在内）。只读信息，给 __assets() 和端到端测试核对"灰盒与真模型不重叠"。
 * M2c 批次 B 起全部家具都有真模型：skip 盖住了所有东西时没有盒子可画，ids 为空，mesh / outline 是两个空几何体的网格（没有顶点）——
 * 调用方见 ids 为空就不要把它们加进场景（空网格照样占一次绘制调用）。
 */
export function buildGraybox(layout: Layout, opts: { skip?: ReadonlySet<string> } = {}): { mesh: THREE.Mesh; outline: THREE.Mesh; ids: string[] } {
  const skip = opts.skip ?? new Set<string>();
  const geos: THREE.BufferGeometry[] = [];
  const ids: string[] = [];
  for (const o of layout.obstacles) {
    if (skip.has(o.id)) continue; // 已经被真模型取代
    geos.push(boxGeometry({ min: [o.rect.x0, 0, o.rect.z0], max: [o.rect.x1, o.height, o.rect.z1] }));
    ids.push(o.id);
  }
  for (const s of layout.seats) {
    if (skip.has(s.id)) continue;
    if (FIXTURES[s.fixture].ownChair) geos.push(...chairGeometries(s));
    else if (s.fixture === "bean") geos.push(new THREE.BoxGeometry(0.7, s.seatHeight, 0.7).translate(s.pos.x, s.seatHeight / 2, s.pos.z));
    else continue;
    ids.push(s.id);
  }
  if (!geos.length) {
    // 没有东西可画（mergeGeometries 对空数组会抛错）：两个空网格，调用方不加进场景
    const empty = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
      return g;
    };
    const mesh = new THREE.Mesh(empty(), celMaterial("placeholder"));
    mesh.name = "graybox";
    const outline = new THREE.Mesh(empty(), mesh.material);
    outline.name = "outline";
    return { mesh, outline, ids };
  }
  const merged = mergeGeometries(geos);
  if (!merged) throw new Error("graybox: mergeGeometries failed (incompatible attributes)");
  const mesh = new THREE.Mesh(merged, celMaterial("placeholder"));
  mesh.name = "graybox";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, outline: outlineHull([merged]), ids };
}
