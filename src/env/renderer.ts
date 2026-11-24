import * as THREE from "three";

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  // 本应用会在学习时一直开在旁边数小时，目标是集成显卡，所以不强制使用独显（不用 "high-performance"）。
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "default" });
  // 平涂卡通风：颜色来自色板，必须原样到达屏幕，所以不做 tone mapping。
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 场景静态：阴影贴图只手动更新一次。必须等整个静态场景都加入之后再设
  // renderer.shadowMap.needsUpdate = true，之后的第一次渲染会把阴影烘出来。
  // 阴影通道渲染背面，所以朝向太阳的薄单面投影体（零厚度平面）不会投影：
  // 给这类网格设 shadowSide = THREE.DoubleSide，或者把它们做成封闭体。
  renderer.shadowMap.autoUpdate = false;
  // 手动 reset，这样 renderer.info 报的是完整一帧的数字。帧循环必须在每帧渲染前调用一次 renderer.info.reset()。
  renderer.info.autoReset = false;
  return renderer;
}
