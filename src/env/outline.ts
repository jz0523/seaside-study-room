import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FLAT } from "./palette";

/** 描边宽度：在 720 像素高的画面上是 OUTLINE_PX 像素，随画面高度等比放大；但换算到世界里不超过 OUTLINE_MAX_WORLD 米（远处的小物件不会被描成一团）。 */
export const OUTLINE_PX = 1.6;
export const OUTLINE_MAX_WORLD = 0.03;

/**
 * 描边随距离变细：视空间深度 ≤ near 时宽度系数 1，≥ far 时 minScale，之间按 smoothstep。
 * 远处的椅子有 7 根细杆、每根两条墨线，不变细就融成一团暗色。上面的世界尺寸上限照旧生效（取两者较小）。
 * M2b：原来是"9 m 处减到一半"，6–7 m 外的小物件（椅腿、细杆）墨线仍然偏重；改成一直减到 10 m 处的 0.3 倍（6.5 m 处约 0.74，原来 0.75；9 m 处约 0.35，原来 0.5）。
 */
export const OUTLINE_FADE = { near: 4, far: 10, minScale: 0.3 } as const;
/** 与着色器里的同一条曲线（测试用）。 */
export function outlineDistanceScale(depth: number): number {
  const t = Math.min(1, Math.max(0, (depth - OUTLINE_FADE.near) / (OUTLINE_FADE.far - OUTLINE_FADE.near)));
  return 1 + (OUTLINE_FADE.minScale - 1) * (t * t * (3 - 2 * t));
}

const uniforms = {
  uOutlineFade: { value: new THREE.Vector3(OUTLINE_FADE.near, OUTLINE_FADE.far, OUTLINE_FADE.minScale) },
  uOutlineNdc: { value: (OUTLINE_PX * 2) / 720 }, // 屏幕高度方向上的 NDC 宽度，与分辨率无关
  uOutlineAspect: { value: 16 / 9 },
  uOutlineMaxWorld: { value: OUTLINE_MAX_WORLD },
};

/** 窗口缩放时调用：只需要宽高比（宽度按画面高度的比例定义，换分辨率不用改）。 */
export function setOutlineAspect(aspect: number): void {
  uniforms.uOutlineAspect.value = aspect;
}

/**
 * 在另一块画布上画一次（M4 批次 D：主页里的 3D 预览，独立的小渲染器）：临时换上那块画布的宽高比和描边宽度（NDC，屏幕高度方向），
 * draw 画完立刻换回主画面的值。uniform 是所有描边材质共享的同一组对象，渲染时才上传：同步地换、画、换回，主画面不受影响。
 */
export function withOutlineView<T>(aspect: number, ndc: number, draw: () => T): T {
  const a = uniforms.uOutlineAspect.value;
  const n = uniforms.uOutlineNdc.value;
  uniforms.uOutlineAspect.value = aspect;
  uniforms.uOutlineNdc.value = ndc;
  try {
    return draw();
  } finally {
    uniforms.uOutlineAspect.value = a;
    uniforms.uOutlineNdc.value = n;
  }
}

/**
 * 复制一份几何体并加上 outlineNormal 属性：同一位置的所有顶点取它们面法线的平均。
 * 硬边模型（方盒、倒角）的顶点法线在棱上是分开的，直接沿它外扩，外壳会在每条棱上裂开。
 * keep：除 position 之外还要留下的属性（蒙皮的外壳要 skinIndex / skinWeight；缺省只留 position）。
 */
export function withOutlineNormals(source: THREE.BufferGeometry, keep: readonly string[] = []): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position" && !keep.includes(name)) g.deleteAttribute(name);
  const p = g.getAttribute("position");
  const sums = new Map<string, THREE.Vector3>();
  const keys: string[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const seenPerVertex = new Map<string, Set<string>>();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.copy(b).sub(a).cross(c.clone().sub(a));
    if (n.lengthSq() < 1e-16) n.set(0, 0, 0);
    else n.normalize();
    const face = `${n.x.toFixed(3)},${n.y.toFixed(3)},${n.z.toFixed(3)}`;
    for (const v of [a, b, c]) {
      const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
      keys.push(key);
      // 同一个平面被拆成两个三角形时只算一次，否则角点法线会偏向三角形多的那个面
      let faces = seenPerVertex.get(key);
      if (!faces) seenPerVertex.set(key, (faces = new Set()));
      if (faces.has(face)) continue;
      faces.add(face);
      const sum = sums.get(key);
      if (sum) sum.add(n);
      else sums.set(key, n.clone());
    }
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(keys[i]!)!;
    const u = s.lengthSq() > 1e-12 ? s.clone().normalize() : new THREE.Vector3(0, 1, 0);
    out.set([u.x, u.y, u.z], i * 3);
  }
  g.setAttribute("outlineNormal", new THREE.BufferAttribute(out, 3));
  return g;
}

export function injectOutlineVertex(src: string): string {
  if (!src.includes("#include <common>") || !src.includes("#include <project_vertex>")) throw new Error("outline: vertex shader anchors not found");
  return src
    .replace(
      "#include <common>",
      "#include <common>\nattribute vec3 outlineNormal;\nuniform float uOutlineNdc;\nuniform float uOutlineAspect;\nuniform float uOutlineMaxWorld;\nuniform vec3 uOutlineFade;",
    )
    .replace(
      "#include <project_vertex>",
      /* glsl */ `#include <project_vertex>
{
	vec3 oN = outlineNormal;
	#ifdef USE_SKINNING
	oN = (skinMatrix * vec4(oN, 0.0)).xyz; // 蒙皮的外壳（小人）：法线跟着骨头转，外推在蒙皮之后做
	#endif
	vec4 oClip = projectionMatrix * vec4(normalize(normalMatrix * oN), 0.0);
	vec2 oDir = oClip.xy / max(length(oClip.xy), 1e-6);
	float worldPerNdc = gl_Position.w / projectionMatrix[1][1];
	float oScale = mix(1.0, uOutlineFade.z, smoothstep(uOutlineFade.x, uOutlineFade.y, gl_Position.w));
	float ndc = min(uOutlineNdc * oScale, uOutlineMaxWorld / max(worldPerNdc, 1e-4));
	gl_Position.xy += oDir * vec2(1.0 / uOutlineAspect, 1.0) * ndc * gl_Position.w;
}`,
    );
}

let material: THREE.MeshBasicMaterial | null = null;
export function outlineMaterial(): THREE.MeshBasicMaterial {
  if (!material) {
    material = new THREE.MeshBasicMaterial({ color: FLAT.outline, side: THREE.BackSide });
    material.name = "outline";
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = injectOutlineVertex(shader.vertexShader);
    };
    material.customProgramCacheKey = () => "outline-v3";
  }
  return material;
}

/** 把若干几何体（已在同一坐标系里）合并成一个描边外壳网格。 */
export function outlineHull(geometries: THREE.BufferGeometry[]): THREE.Mesh {
  const merged = mergeGeometries(geometries.map((g) => withOutlineNormals(g)));
  if (!merged) throw new Error("outline: mergeGeometries failed");
  const mesh = new THREE.Mesh(merged, outlineMaterial());
  mesh.name = "outline";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // 外壳比实体大一圈，绝不能被射线选中（即使有人把它误加进拾取目标）
  mesh.raycast = () => {};
  return mesh;
}
