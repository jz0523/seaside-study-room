import * as THREE from "three";
import { withOutlineView } from "../env/outline";
import { type AvatarAssets } from "./assets";
import { createAvatar } from "./avatar";
import { CLIPS } from "./clips";
import { type AvatarSpec } from "./looks";

/**
 * 主页里的 3D 预览（M4 批次 D；规格 3.6"带可拖拽旋转的 3D 预览"）。
 *
 * 做法：一个独立的小 WebGLRenderer，画在主页面板里自己的 <canvas> 上，只在主页打开时存在，关掉就 dispose（并主动丢掉 GL 上下文）。
 * 为什么不在主渲染器上开一块 scissor 视口：
 *   - 主渲染器的帧循环有自己的节奏（入座专注限 30 fps、截图冻结后不再画、gate 按帧读 renderer.info），预览掺进去要在每个环节都开例外；
 *     主渲染器的 info.autoReset 关着，预览的绘制调用会混进 gate 读的那一帧数字里。
 *   - 灯光状态各管各的：预览的场景只有自己的一盏平行光（角色材质只读 directionalLights[0] 的方向），不碰主场景的灯、阴影贴图（只烘一次）和雾。
 *   - 不影响主画面帧率：预览不跑自己的循环，只在需要时画一帧（打开、换装、拖拽旋转），角色定在 idle 的代表帧；
 *     画布约 300 × 300 CSS 像素，一个角色 4 次绘制调用。
 * 预览里的角色用同一套角色材质（createAvatar：同样的着色器和色板），所以颜色和场景里一致。背景透明，奶油色和脚下的淡阴影圆由界面的 CSS 画
 * （界面颜色只写在 style.css）。描边是共享的 uniform：画预览的那一下临时换成预览画布的宽高比和描边宽度（env/outline.ts 的 withOutlineView）。
 * 几何体和全部角色共享（不 dispose 它们）；材质、骨架是这个预览自己的（dispose 时释放）。
 */
export type AvatarPreview = {
  setSpec(spec: AvatarSpec): void;
  /** 绕竖轴转到 yaw（弧度，0 = 面朝镜头）。 */
  setYaw(yaw: number): void;
  yaw(): number;
  /** 画布的 CSS 尺寸变了（面板布局完成后调一次）。 */
  resize(): void;
  dispose(): void;
};

/** 预览的镜头：看着角色身体中段，竖直视角 26°，距离按角色身高 1.4 m 留出上下余量。 */
export const PREVIEW = { fov: 26, target: 0.68, distance: 3.6, height: 0.95, yaw: -0.45, outlinePx: 1.4 } as const;

export function createAvatarPreview(assets: AvatarAssets, canvas: HTMLCanvasElement, spec: AvatarSpec): AvatarPreview {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "default" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(PREVIEW.fov, 1, 0.1, 20);
  camera.position.set(0, PREVIEW.height, PREVIEW.distance);
  camera.lookAt(0, PREVIEW.target, 0);
  // 光从镜头的左上前方来：脸和身体正面受光，侧面和背面落进背光的那一带
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(-1.6, 3, 2.6);
  scene.add(sun, sun.target);
  const avatar = createAvatar(assets, undefined, { spec, contact: false });
  scene.add(avatar.group);
  avatar.still("idle", CLIPS.idle.still);
  let yaw: number = PREVIEW.yaw;
  avatar.group.rotation.y = yaw;
  let height = 1;
  const draw = () => {
    avatar.group.updateMatrixWorld(true);
    withOutlineView(camera.aspect, (PREVIEW.outlinePx * 2) / Math.max(1, height), () => renderer.render(scene, camera));
  };
  const resize = () => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  };
  resize();
  return {
    setSpec(s) {
      avatar.dress(s);
      avatar.still("idle", CLIPS.idle.still);
      draw();
    },
    setYaw(y) {
      yaw = y;
      avatar.group.rotation.y = y;
      draw();
    },
    yaw: () => yaw,
    resize,
    dispose() {
      avatar.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
