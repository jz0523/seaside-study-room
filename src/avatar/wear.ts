import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { withOutlineNormals } from "../env/outline";
import { ACCESSORIES, HAIR_STYLES, type Accessory } from "./looks";
import { isToneRegion, regionCode, type ToneRegion } from "./regions";

/**
 * 挂在头上的东西（M3 批次 C）：发型 ×6、它们的"帽下"版、眼镜、耳机、毛线帽，和喝茶时手里的茶杯。
 * 都是 avatar.glb 里不蒙皮的静态网格（blender/lib/wear.py），按模型坐标建模；运行时一个角色戴的那几件并成**一个**网格（+ 一个描边外壳），
 * 挂在 head 骨的挂点上——不管戴几件配饰，头上的东西都是 2 次绘制。颜色和身体用同一组 uniform（区域属性 aRegion）。
 *
 * 毛线帽：戴帽时发型换成它的"帽下"版（hair_<i>_cap：同一个距离场在帽檐线以下的部分，Blender 那边切好的）。
 * 耳机：一副网格配所有发型——戴的时候按"戴在什么外面"横向放大 sx、把耳罩以上的部分拉高 sy（fitHeadphones；倍数是 Blender 量好写在节点的 extras 里的）。
 * 眼镜贴在脸上，不随发型变。
 */
export type Wear = { hair: number; acc: readonly Accessory[] };

export type HeadphoneFit = {
  /** 耳朵中心（模型坐标）和耳罩的半径：竖直方向的拉伸从耳罩上沿开始。 */
  ear: THREE.Vector3;
  cupRadius: number;
  /** [sx, sy]：光头、戴在第 i 款发型外、戴在毛线帽（+ 第 i 款的帽下发型）外。 */
  none: readonly [number, number];
  hair: ReadonlyArray<readonly [number, number]>;
  beanie: ReadonlyArray<readonly [number, number]>;
};

export type WearAssets = {
  /** 每款发型的几何体（position、normal、aRegion，带索引）。 */
  hair: THREE.BufferGeometry[];
  hairCap: THREE.BufferGeometry[];
  acc: Record<Accessory, THREE.BufferGeometry>;
  cup: THREE.BufferGeometry;
  headphones: HeadphoneFit;
  /** 茶杯：杯底中心相对 handR 骨的关节的位置（手骨的坐标系 = 绑定姿势的模型轴）、喝的时候朝脸斜多少度。 */
  cupGrip: THREE.Vector3;
  cupTilt: number;
  /** 每个节点有多少三角面（节点名 → 数）。 */
  triangles: Record<string, number>;
  /** 并好的几何体按"发型 + 配饰"缓存：外观相同的角色共享同一份。 */
  cache: Map<string, WearGeometry>;
};
/** 一个角色头上的全部东西并成的一个几何体，和它的描边外壳（眼镜框不描边：它本身就是一道墨线）。 */
export type WearGeometry = { geometry: THREE.BufferGeometry; hull: THREE.BufferGeometry };

export const hairNode = (i: number, cap = false) => `hair_${i}${cap ? "_cap" : ""}`;
export const accNode = (a: Accessory) => `acc_${a}`;
export const CUP_NODE = "prop_cup";
/** 不进描边外壳的配饰。 */
const UNLINED: readonly Accessory[] = ["glasses"];

/** 一个节点下的网格（每个材质一个图元，材质名 wear.<区域>）并成一个带 aRegion 的几何体。 */
function nodeGeometry(node: THREE.Object3D): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  node.updateWorldMatrix(true, true);
  node.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const name = (o.material as THREE.Material).name;
    const region = name.startsWith("wear.") ? name.slice(5) : "";
    if (!isToneRegion(region)) throw new Error(`avatar: ${node.name} has a material "${name}" that is not wear.<region>`);
    const src = o.geometry as THREE.BufferGeometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", src.getAttribute("position").clone());
    g.setAttribute("normal", src.getAttribute("normal").clone());
    g.setIndex(src.index!.clone());
    g.applyMatrix4(o.matrixWorld);
    g.setAttribute("aRegion", new THREE.BufferAttribute(new Float32Array(g.getAttribute("position").count).fill(regionCode(region as ToneRegion)), 1));
    parts.push(g);
  });
  if (!parts.length) throw new Error(`avatar: ${node.name} has no mesh`);
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts);
  if (!merged) throw new Error(`avatar: could not merge the parts of ${node.name}`);
  merged.name = node.name;
  return merged;
}

const pair = (v: unknown, what: string): readonly [number, number] => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && x >= 1 && x < 2)) throw new Error(`avatar: bad headphone fit for ${what}: ${JSON.stringify(v)}`);
  return [v[0] as number, v[1] as number];
};

/** 从已解析的 GLTF 场景里取出全部挂件，并把它们的节点从树上摘掉（模板树之后会被克隆给每个角色：只留骨架和身体）。 */
export function wearFromScene(root: THREE.Object3D): WearAssets {
  root.updateMatrixWorld(true);
  const taken: THREE.Object3D[] = [];
  const triangles: Record<string, number> = {};
  const take = (name: string) => {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`avatar: the GLB has no node "${name}" (hair, accessories and the cup are built by blender/lib/wear.py)`);
    taken.push(node);
    const g = nodeGeometry(node);
    triangles[name] = g.index!.count / 3;
    return { node, g };
  };
  const hair = HAIR_STYLES.map((_, i) => take(hairNode(i)).g);
  const hairCap = HAIR_STYLES.map((_, i) => take(hairNode(i, true)).g);
  const accParts = Object.fromEntries(ACCESSORIES.map((a) => [a, take(accNode(a))])) as Record<Accessory, { node: THREE.Object3D; g: THREE.BufferGeometry }>;
  const cup = take(CUP_NODE);
  // 节点的 extras（Blender 对象上的自定义属性，JSON 字符串）：耳机怎么配各款发型、茶杯在手里的位置
  const fit = JSON.parse(String(accParts.headphones.node.userData.fit ?? "null")) as { ear: number[]; cupRadius: number; none: unknown; hair: Record<string, unknown>; beanie: Record<string, unknown> } | null;
  if (!fit) throw new Error("avatar: acc_headphones carries no fit data (node extras)");
  const grip = JSON.parse(String(cup.node.userData.grip ?? "null")) as { at: number[]; tilt: number } | null;
  if (!grip) throw new Error("avatar: prop_cup carries no grip data (node extras)");
  for (const n of taken) n.removeFromParent();
  return {
    hair,
    hairCap,
    acc: Object.fromEntries(ACCESSORIES.map((a) => [a, accParts[a].g])) as Record<Accessory, THREE.BufferGeometry>,
    cup: cup.g,
    headphones: {
      ear: new THREE.Vector3(fit.ear[0], fit.ear[1], fit.ear[2]),
      cupRadius: fit.cupRadius,
      none: pair(fit.none, "the bare head"),
      hair: HAIR_STYLES.map((_, i) => pair(fit.hair[String(i)], `hair ${i}`)),
      beanie: HAIR_STYLES.map((_, i) => pair(fit.beanie[String(i)], `the beanie over hair ${i}`)),
    },
    cupGrip: new THREE.Vector3(grip.at[0], grip.at[1], grip.at[2]),
    cupTilt: grip.tilt,
    triangles,
    cache: new Map(),
  };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * 把耳机放大到戴得上：x 方向整体乘 sx（耳罩贴到头发外面）；耳罩上沿以上的部分沿竖直方向拉高（头梁绕过头顶的头发）——
 * y' = y + (sy − 1)(y − 耳朵的高度) × w，w 从耳罩的 0.8 倍半径处的 0 过渡到 1.5 倍处的 1（耳罩本身不变形）。返回新的几何体。
 * blender/build_avatar.py 的 fit_headphones 是同一个式子（预览图用）。
 */
export function fitHeadphones(source: THREE.BufferGeometry, fit: Pick<HeadphoneFit, "ear" | "cupRadius">, sx: number, sy: number): THREE.BufferGeometry {
  const g = source.clone();
  const p = g.getAttribute("position");
  const y0 = fit.ear.y;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) * sx);
    p.setY(i, y + (sy - 1) * (y - y0) * smoothstep(y0 + fit.cupRadius * 0.8, y0 + fit.cupRadius * 1.5, y));
  }
  p.needsUpdate = true;
  return g;
}

/** 配饰去重并按固定顺序排（缓存的键和合并的顺序都靠它）。 */
export const sortedAcc = (acc: readonly Accessory[]): Accessory[] => ACCESSORIES.filter((a) => acc.includes(a));
export const wearKey = (w: Wear): string => `${w.hair}|${sortedAcc(w.acc).join("+")}`;

/** 耳机戴在这身打扮外面的放大倍数。 */
export function headphoneScale(assets: WearAssets, w: Wear): readonly [number, number] {
  return w.acc.includes("beanie") ? assets.headphones.beanie[w.hair]! : assets.headphones.hair[w.hair]!;
}

/** 一身打扮（发型 + 配饰）并成的几何体和描边外壳。同样的打扮返回同一份（缓存在 assets 里）。 */
export function wearGeometry(assets: WearAssets, w: Wear): WearGeometry {
  if (!Number.isInteger(w.hair) || w.hair < 0 || w.hair >= assets.hair.length) throw new Error(`avatar: no hair style ${w.hair}`);
  const key = wearKey(w);
  const hit = assets.cache.get(key);
  if (hit) return hit;
  const acc = sortedAcc(w.acc);
  const capped = acc.includes("beanie");
  const lined: THREE.BufferGeometry[] = [capped ? assets.hairCap[w.hair]! : assets.hair[w.hair]!];
  const unlined: THREE.BufferGeometry[] = [];
  for (const a of acc) {
    const g = a === "headphones" ? fitHeadphones(assets.acc.headphones, assets.headphones, ...headphoneScale(assets, w)) : assets.acc[a];
    (UNLINED.includes(a) ? unlined : lined).push(g);
  }
  const all = [...lined, ...unlined];
  const geometry = all.length === 1 ? all[0]! : mergeGeometries(all);
  const hullSource = lined.length === 1 ? lined[0]! : mergeGeometries(lined);
  if (!geometry || !hullSource) throw new Error(`avatar: could not merge the wear ${key}`);
  const out = { geometry, hull: withOutlineNormals(hullSource) };
  assets.cache.set(key, out);
  return out;
}
