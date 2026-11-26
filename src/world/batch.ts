import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PAINT_UNIFORMS, celFor } from "../env/cel";
import { outlineHull } from "../env/outline";
import { FLAT, NO_CAST_SLOTS, NO_OUTLINE_SLOTS } from "../env/palette";
import { type AssetLibrary, type AssetPart } from "./assets";
import { buildPickIndex, type PickIndex } from "./pick";
import { type Placement } from "./placements";

export type StaticBatch = {
  group: THREE.Group;
  meshes: THREE.Mesh[];
  outline: THREE.Mesh | null;
  /** 真正并进批次的摆放的 replaces id（库里缺的资产不在内）：调用方据此决定灰盒跳过哪些占位盒。 */
  covered: Set<string>;
  /**
   * 拾取索引：并进批次的每件摆放一条（包围盒 + 逆变换 + 资产局部三角面），给 world/pick.ts 的 pickFurniture 用。
   * 拾取家具走它，不要把 meshes 交给 Raycaster（合并后的网格只能逐个三角面去试）。
   */
  pick: PickIndex;
};

/**
 * 亮着的灯罩（pal.glow）：不受光的 FLAT.lampGlow，外加一个很轻的竖向渐变——上沿是 lampGlow，往下沿过渡到 FLAT.lampGlowLow（略深、略橙），
 * 纯平的一块奶黄色读不出灯罩的形。渐变属于水彩层（乘 uPaint：关掉水彩层就是纯色），不用贴图：每个顶点带 glowT（零件自己的包围盒里 0 = 最低、1 = 最高，
 * 见 glowHeights），片元里按它在两色之间插值。共享一份实例。
 */
export const GLOW_VERT_DECL = "attribute float glowT;\nvarying float vGlowT;";
export const GLOW_FRAG_DECL = "varying float vGlowT;\nuniform vec3 uGlowLow;\nuniform float uPaint;";
export const GLOW_FRAG = "diffuseColor.rgb = mix(diffuseColor.rgb, uGlowLow, (1.0 - clamp(vGlowT, 0.0, 1.0)) * uPaint);";
let glowMat: THREE.MeshBasicMaterial | null = null;
export function glowMaterial(): THREE.MeshBasicMaterial {
  if (!glowMat) {
    glowMat = new THREE.MeshBasicMaterial({ color: FLAT.lampGlow, name: "flat.lampGlow" });
    const uGlowLow = { value: new THREE.Color(FLAT.lampGlowLow) };
    glowMat.onBeforeCompile = (shader) => {
      shader.uniforms.uGlowLow = uGlowLow;
      shader.uniforms.uPaint = PAINT_UNIFORMS.uPaint;
      shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${GLOW_VERT_DECL}`).replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlowT = glowT;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${GLOW_FRAG_DECL}`).replace("#include <color_fragment>", `#include <color_fragment>\n${GLOW_FRAG}`);
    };
    glowMat.customProgramCacheKey = () => "glow-v1";
  }
  return glowMat;
}

/** 给发光零件的几何体加 glowT：顶点在零件包围盒里的相对高度（0 = 最低点，1 = 最高点）。在摆放（平移 / 绕 Y 转）之后算也一样：相对高度不变。 */
export function glowHeights(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute("position");
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    lo = Math.min(lo, pos.getY(i));
    hi = Math.max(hi, pos.getY(i));
  }
  const t = new Float32Array(pos.count);
  const span = Math.max(hi - lo, 1e-6);
  for (let i = 0; i < pos.count; i++) t[i] = (pos.getY(i) - lo) / span;
  g.setAttribute("glowT", new THREE.BufferAttribute(t, 1));
  return g;
}

/** 只留 position / normal 的非索引副本：合并要求所有几何体属性一致。 */
function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const c = g.index ? g.toNonIndexed() : g.clone();
  for (const name of Object.keys(c.attributes)) if (name !== "position" && name !== "normal") c.deleteAttribute(name);
  return c;
}

/**
 * 把所有摆放的资产按（槽位, 是否投影）合并成网格：每组一次绘制调用，glow 另成一个不受光、不投影的网格。
 * 描边是全部几何体合并后的一个外壳（不投影、不受影、永不被拾取）。库里没有的资产 → 跳过并 console.warn（每种一次）。
 */
export function buildStaticBatch(lib: AssetLibrary, placements: Placement[]): StaticBatch {
  const groups = new Map<string, { slot: AssetPart["slot"]; cast: boolean; geos: THREE.BufferGeometry[] }>();
  const all: THREE.BufferGeometry[] = [];
  const covered = new Set<string>();
  const warned = new Set<string>();
  for (const p of placements) {
    const parts = lib.get(p.asset);
    if (!parts) {
      if (!warned.has(p.asset)) console.warn(`batch: asset "${p.asset}" is not in the library; skipped (graybox stays)`);
      warned.add(p.asset);
      continue;
    }
    if (p.replaces) covered.add(p.replaces);
    for (const part of parts) {
      const g = plain(part.geometry).rotateY(p.yaw).translate(p.x, p.y, p.z);
      const cast = part.slot === "glow" || (NO_CAST_SLOTS as ReadonlySet<string>).has(part.slot) ? false : part.cast; // 灯泡永不投影；半透明的纱（窗帘）也不投影，否则背光照亮的布会遮住自己
      const key = `${part.slot}|${cast}`;
      let grp = groups.get(key);
      if (!grp) groups.set(key, (grp = { slot: part.slot, cast, geos: [] }));
      // 发光零件多带一个 glowT（竖向渐变用）；描边外壳只取 position，不受影响
      grp.geos.push(part.slot === "glow" ? glowHeights(g.clone()) : g);
      // 纱没有墨线（参考图的窗帘不描边）；对象名带 _noline 的零件也不进外壳（它仍然渲染、按 cast 投影）
      if (!(NO_OUTLINE_SLOTS as ReadonlySet<string>).has(part.slot) && part.line !== false) all.push(g);
    }
  }
  const group = new THREE.Group();
  group.name = "furniture-batch";
  const meshes: THREE.Mesh[] = [];
  for (const { slot, cast, geos } of groups.values()) {
    const merged = mergeGeometries(geos);
    if (!merged) throw new Error(`batch: mergeGeometries failed for ${slot}`);
    const material = slot === "glow" ? glowMaterial() : celFor(slot);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `batch.${slot}`;
    mesh.castShadow = cast;
    mesh.receiveShadow = slot !== "glow";
    meshes.push(mesh);
    group.add(mesh);
  }
  let outline: THREE.Mesh | null = null;
  if (all.length) {
    outline = outlineHull(all);
    group.add(outline);
  }
  return { group, meshes, outline, covered, pick: buildPickIndex(lib, placements) };
}
