import * as THREE from "three";
import { LAYOUT } from "../layout";
import { FLAT } from "../env/palette";
import { type Animated } from "../env/clock";
import { NO_OUTDOOR, createOutdoor } from "../env/outdoor";
import { buildingBounds, createLights, unionBounds, type Lights } from "../env/lights";
import { createRenderer } from "../env/renderer";
import { buildGraybox } from "../world/graybox";
import { createHoverRing } from "../world/hover";
import { buildRefScene } from "../world/refscene";
import { buildArchitecture } from "../world/architecture";
import { buildShell, type Shell } from "../world/shell";
import { buildVines, vinesBounds } from "../world/vines";
import { createPlaceholderAvatar, type PlaceholderAvatar } from "../avatar/placeholder";
import { refPlacement, type RefPlacement } from "./probes";

export type SceneHandles = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  lights: Lights;
  shell: Shell;
  /** 建筑细部的网格（窗框、墙裙、梁……）；加入拾取器的 walls 类。参考模式下为空。 */
  architecture: THREE.Mesh[];
  /** 参考模式下为 null（只有参考物，没有家具）。 */
  graybox: THREE.Mesh | null;
  avatar: PlaceholderAvatar;
  ring: THREE.Mesh;
  ref: RefPlacement;
  /** 天空、云、沙滩和海；参考模式下是空环境。 */
  outdoor: Animated;
};

/** 创建渲染器、场景、相机、灯光和全部内容。静态场景加完之后只触发一次阴影渲染。 */
export function buildScene(canvas: HTMLCanvasElement, opts: { refMode: boolean }): SceneHandles {
  // ── 环境层 ──
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 600);
  // 清屏色：天空球盖住了它；灯光门的"离背景色距离"检查读的是它
  scene.background = new THREE.Color(FLAT.skyHorizon);
  // 参考场景只量灯光：不要天空球和云（背景保持纯色，颜色门的统计不受影响）
  const outdoor = opts.refMode ? NO_OUTDOOR : createOutdoor(scene);
  // 阴影贴图长边 4096，但不超过这块 GPU 的纹理上限（超了 three 会悄悄裁掉一边，像素不再是正方形）。
  // 非参考模式：窗外的藤架在南墙以南、朝太阳一侧，在建筑包围盒之外，要并进阴影相机的覆盖范围，叶影才会落到地板上。
  // 参考模式不建藤架，也不并包围盒：参考场景的阴影拟合和灯光门的读数保持原样。
  const bounds = opts.refMode ? buildingBounds(LAYOUT) : unionBounds(buildingBounds(LAYOUT), vinesBounds(LAYOUT));
  const lights = createLights(scene, bounds, { maxMapSize: Math.min(4096, renderer.capabilities.maxTextureSize) });

  // ── 内容层 ──
  const shell = buildShell(LAYOUT, { planks: !opts.refMode });
  scene.add(shell.group);
  const ref = refPlacement(LAYOUT);
  const built = opts.refMode ? null : buildGraybox(LAYOUT);
  const graybox = built?.mesh ?? null;
  if (built) scene.add(built.mesh, built.outline);
  if (opts.refMode) scene.add(buildRefScene(ref));
  else scene.add(buildVines(LAYOUT));
  // 建筑细部：参考场景不加（竖梃的影子会穿过光斑）。必须在 shadowMap.needsUpdate 之前加完。
  const archGroup = opts.refMode ? null : buildArchitecture(LAYOUT);
  if (archGroup) scene.add(archGroup);
  const architecture = archGroup ? (archGroup.children as THREE.Mesh[]) : [];
  const avatar = createPlaceholderAvatar();
  if (!opts.refMode) scene.add(avatar.group);
  const ring = createHoverRing();
  scene.add(ring);
  renderer.shadowMap.needsUpdate = true; // 静态场景：阴影只算这一次（整个静态场景都加完之后）

  return { renderer, scene, camera, lights, shell, architecture, graybox, avatar, ring, ref, outdoor };
}
