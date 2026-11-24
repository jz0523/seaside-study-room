import * as THREE from "three";

let ramp: THREE.DataTexture | null = null;

/**
 * 两级渐变贴图：背光 = 0，受光 = 1。只有两级——
 * 第三级会在阴影边缘的每一个半影像素上渲染出来，变成到处都是的"中间色带"。
 */
export function twoStepRamp(): THREE.DataTexture {
  if (!ramp) {
    ramp = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1, THREE.RGBAFormat);
    ramp.minFilter = THREE.NearestFilter;
    ramp.magFilter = THREE.NearestFilter;
    ramp.generateMipmaps = false;
    ramp.needsUpdate = true;
  }
  return ramp;
}

const cache = new Map<number, THREE.MeshToonMaterial>();

/**
 * 按颜色缓存的两级卡通材质。相同颜色共用一个材质实例。
 * 返回的材质被所有同色调用者共享，不要修改它；需要变体（贴图、side、透明）时，
 * 请新建 `MeshToonMaterial` 并设 `gradientMap: twoStepRamp()`。
 */
export function toonMaterial(color: number): THREE.MeshToonMaterial {
  let m = cache.get(color);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: twoStepRamp() });
    cache.set(color, m);
  }
  return m;
}
