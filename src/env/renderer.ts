import * as THREE from "three";

/**
 * 像素比上限。帧代价花在片元上（集显约 2 ms / 百万像素），所以这个数直接决定高分屏上的帧代价：
 * 2560×1600 的屏（CSS 1707×1067、设备像素比 1.5）上，1.5 → 后备缓冲 2560×1600（4.10 MP），1.25 → 2133×1333（2.84 MP）。
 * 2026-11-25 由 1.5 降到 1.25：项目所有者同意拿一点清晰度换帧数（画面略软；读数在 tools/gate.json 的 changelog）。
 */
export const PIXEL_RATIO_CAP = 1.25;
/** 创建渲染器时的像素比：设备像素比，不超过 PIXEL_RATIO_CAP（= 画质 high 档；之后由 app/quality.ts 的档决定，见 main.ts 的 resize）。 */
export const pixelRatio = () => Math.min(window.devicePixelRatio, PIXEL_RATIO_CAP);

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  // 本应用会在学习时一直开在旁边数小时，目标是集成显卡，所以不强制使用独显（不用 "high-performance"）。
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "default" });
  // 平涂卡通风：颜色来自色板，必须原样到达屏幕，所以不做 tone mapping。
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(pixelRatio());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 场景静态：阴影贴图只手动更新一次。必须等整个静态场景都加入之后再设
  // renderer.shadowMap.needsUpdate = true，之后的第一次渲染会把阴影烘出来；之后再加的物体要再设一次才进贴图。
  // 阴影通道渲染背面，太阳的阴影偏移是正的（约 1.5 cm，见 env/lights.ts）：
  // 薄道具（地毯、书、纸、叶子、窗帘）要么做成至少 2 cm 厚的封闭体，
  // 要么设 castShadow = false；若仍然发暗，再设 receiveShadow = false。
  // 不要给单面薄片设 shadowSide = THREE.DoubleSide：在正偏移下它会给自己投上影，阳光下整片发暗。
  renderer.shadowMap.autoUpdate = false;
  // 手动 reset，这样 renderer.info 报的是完整一帧的数字。帧循环必须在每帧渲染前调用一次 renderer.info.reset()。
  renderer.info.autoReset = false;
  return renderer;
}
