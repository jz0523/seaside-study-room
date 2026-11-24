import * as THREE from "three";
import { sunDir } from "./sun";

/**
 * 灯光强度。three r155+ 的漫反射会除以 π：强度 1.0 的平行光打在白色表面上只有约 0.32 的线性亮度。
 * 这里是起始值，最终值由灯光门（npm run gate）确定；改动后必须重跑灯光门。
 *   sun  —— 太阳，唯一投影的灯，负责窗格光斑
 *   hemi —— 天光 + 地面反光，负责室内整体亮度
 *   fill —— 从西北上方来的无影补光，模拟房间内的反弹光，让背阴处仍有形体
 */
export const LIGHT: Readonly<Record<"sun" | "hemi" | "fill", number>> = { sun: 1.9, hemi: 1.3, fill: 0.57 };
export type LightName = keyof typeof LIGHT;

export type Lights = {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fill: THREE.DirectionalLight;
  /** 把某盏灯设为它基准强度的 k 倍（测量用，k = 0 即关掉）。k 是相对 `LIGHT` 里的基准值而言。 */
  scale(name: LightName, k: number): void;
};

/** bounds：阴影相机要覆盖的范围（建筑中心和半边长，单位米）。 */
export function createLights(scene: THREE.Scene, bounds: { cx: number; cz: number; half: number }): Lights {
  const d = sunDir();
  const sun = new THREE.DirectionalLight(0xfff1d6, LIGHT.sun);
  sun.name = "sun";
  sun.position.set(bounds.cx + d.x * 40, d.y * 40, bounds.cz + d.z * 40);
  sun.target.position.set(bounds.cx, 0, bounds.cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = -bounds.half;
  cam.right = bounds.half;
  cam.top = bounds.half;
  cam.bottom = -bounds.half;
  cam.near = 1;
  cam.far = 90;
  cam.updateProjectionMatrix();
  // 阴影通道渲染背面，所以封闭实体几乎不需要偏移。bias 以 NDC 深度计，
  // 沿光线约 bias × (far − near) 米（此处约 0.9 cm）。最终值看灯光门截图再定：
  // 只有东向墙（N·L = 0.31）上出现阴影斑纹时才调大。
  sun.shadow.bias = -0.0001;
  sun.shadow.normalBias = 0.01;

  const hemi = new THREE.HemisphereLight(0xfdf6e8, 0xf3e6cf, LIGHT.hemi);
  hemi.name = "hemi";

  const fill = new THREE.DirectionalLight(0xfff4e0, LIGHT.fill);
  fill.name = "fill";
  fill.position.set(bounds.cx - 20, 30, bounds.cz - 20);
  fill.target.position.set(bounds.cx, 0, bounds.cz);

  scene.add(sun, sun.target, hemi, fill, fill.target);
  const byName = { sun, hemi, fill };
  return {
    sun,
    hemi,
    fill,
    scale(name, k) {
      byName[name].intensity = LIGHT[name] * k;
    },
  };
}
