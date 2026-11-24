import * as THREE from "three";

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  // 平涂卡通风：颜色来自色板，必须原样到达屏幕，所以不做 tone mapping。
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 场景静态：阴影贴图只在需要时手动更新一次（renderer.shadowMap.needsUpdate = true）。
  renderer.shadowMap.autoUpdate = false;
  // 手动 reset，这样 renderer.info 报的是完整一帧的数字。
  renderer.info.autoReset = false;
  return renderer;
}
