import * as THREE from "three";
import { LAYOUT } from "../layout";
import { CAMERA_FAR, CAMERA_NEAR } from "../camera/math";
import { FLAT } from "../env/palette";
import { type Animated } from "../env/clock";
import { NO_OUTDOOR, createOutdoor } from "../env/outdoor";
import { createBoat } from "../env/boat";
import { createGulls } from "../env/gulls";
import { buildingBounds, createLights, unionBounds, type Lights } from "../env/lights";
import { createRenderer } from "../env/renderer";
import { buildGraybox } from "../world/graybox";
import { contactFootprints, loadFurniture, type AssetLibrary } from "../world/assets";
import { buildStaticBatch, type StaticBatch } from "../world/batch";
import { contactPatches, lampPools, sandPatches } from "../world/contact";
import { furniturePlacements } from "../world/placements";
import { createHoverRing } from "../world/hover";
import { buildRefScene } from "../world/refscene";
import { buildArchitecture } from "../world/architecture";
import { buildShell, type Shell } from "../world/shell";
import { buildVines, vinesBounds } from "../world/vines";
import { loadAvatarAssets, type AvatarAssets } from "../avatar/assets";
import { type ClipName } from "../avatar/clips";
import { type AvatarSpec } from "../avatar/looks";
import { createPlayerAvatar, createPoseStage, type PlayerAvatar, type PoseStage } from "../avatar/player";
import { createCrowd, type Crowd } from "../avatar/crowd";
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
  /** 玩家的小人：真角色（avatar.glb）；模型没加载出来（或参考模式）时是淡紫色的占位小人。 */
  avatar: PlayerAvatar;
  /** avatar-pose-* 机位里摆姿势的小人们（平时是空的）；没有真角色时为 null。 */
  stage: PoseStage | null;
  /** NPC 们的角色池（M4 批次 C）：真角色，模型没加载出来时是淡紫色的占位小人；参考模式下为 null。 */
  crowd: Crowd | null;
  /** 角色的 GLB（骨架、片段、挂件）；没加载出来（或参考模式）时为 null。主页的 3D 预览用它另建一个角色（M4 批次 D）。 */
  avatarAssets: AvatarAssets | null;
  ring: THREE.Mesh;
  ref: RefPlacement;
  /** 天空、云、沙滩和海，加上会动的小帆船和海鸥（update(t) 一起走）；参考模式下是空环境。 */
  outdoor: Animated;
  /** 家具 GLB 按槽位合并后的批次；没加载（参考模式、加载失败）时为 null。拾取器的家具目标 = batch.pick（拾取索引，不是 batch.meshes）+ graybox。 */
  batch: StaticBatch | null;
  /** 家具库是否加载成功（失败 = 全部灰盒）。 */
  assetsLoaded: boolean;
  /** 家具库本身（占座道具这样的小批次要从里面取资产）；没加载时为 null。 */
  library: AssetLibrary | null;
  /** 已加载进资产库的资产 id（排序）。摆进场景的是 world/placements.ts 列出的那些（窗边椅、窗边台面，加上 layout.decor 里的灯、花瓶、书、窗帘）；库里有而没摆的只在排排站视图里看。 */
  assetIds: string[];
  /** 被真模型取代的布局 id（座位 / 障碍物，排序）；没有批次时为空。只读，给 __assets() 用。 */
  coveredIds: string[];
  /** 灰盒实际画了占位盒的布局 id（排序）；参考模式为空。它和 coveredIds 不能有交集（否则占位盒和真模型叠在一起）。 */
  grayboxIds: string[];
};

export const FURNITURE_URL = import.meta.env.BASE_URL + "assets/models/furniture.glb";
/** 小人自己的 GLB（骨架、蒙皮、动作片段）和它的清单（清单只有排排站的弯曲姿势图和测试读）。 */
export const AVATAR_URL = import.meta.env.BASE_URL + "assets/models/avatar.glb";
export const AVATAR_MANIFEST_URL = import.meta.env.BASE_URL + "assets/models/avatar.manifest.json";

/**
 * 创建渲染器、场景、相机、灯光和全部内容。静态场景（含异步加载的家具）全部加完之后才触发一次阴影渲染。
 * forceAssetFail：?assets=fail（家具和小人都加载失败），forceAvatarFail：?avatar=fail（只有小人失败）——只供降级路径的端到端测试。
 * avatarPose：?pose=<片段名>，玩家的小人原地循环播这个片段（调试 / 截图用）。avatarSpec：?look=…，玩家的外观（缺省 = 默认外观）。
 */
export type LoadKind = "furniture" | "avatar";

/** onProgress：两个 GLB 各自的下载进度（0–1；总大小未知时按 0 报，加载结束——成功或失败——报 1）。进入画面的进度条用。 */
export async function buildScene(canvas: HTMLCanvasElement, opts: { refMode: boolean; forceAssetFail?: boolean; forceAvatarFail?: boolean; avatarPose?: ClipName | null; avatarSpec?: AvatarSpec; shadowMapMax?: number; onProgress?: (kind: LoadKind, fraction: number) => void }): Promise<SceneHandles> {
  const progress = (kind: LoadKind) => (e: ProgressEvent) => opts.onProgress?.(kind, e.total > 0 ? Math.min(1, e.loaded / e.total) : 0);
  // ── 环境层 ──
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, CAMERA_NEAR, CAMERA_FAR);
  // 清屏色：天空球盖住了它；灯光门的"离背景色距离"检查读的是它
  scene.background = new THREE.Color(FLAT.skyHorizon);
  // 参考场景只量灯光：不要天空球和云（背景保持纯色，颜色门的统计不受影响）
  const sky = opts.refMode ? NO_OUTDOOR : createOutdoor(scene);
  // 阴影贴图长边 4096，但不超过这块 GPU 的纹理上限（超了 three 会悄悄裁掉一边，像素不再是正方形）。
  // 非参考模式：窗外的藤架在南墙以南、朝太阳一侧，在建筑包围盒之外，要并进阴影相机的覆盖范围，叶影才会落到地板上。
  // 参考模式不建藤架，也不并包围盒：参考场景的阴影拟合和灯光门的读数保持原样。
  const bounds = opts.refMode ? buildingBounds(LAYOUT) : unionBounds(buildingBounds(LAYOUT), vinesBounds(LAYOUT));
  // shadowMapMax（2026-11-28）：触屏设备传 2048（贴图占的显存是 4096 的四分之一；阴影偏移按像素边长跟着变，lights.ts），桌面不传 = 4096
  const lights = createLights(scene, bounds, { maxMapSize: Math.min(opts.shadowMapMax ?? 4096, renderer.capabilities.maxTextureSize) });

  // ── 内容层 ──
  const shell = buildShell(LAYOUT, { planks: !opts.refMode });
  scene.add(shell.group);
  const ref = refPlacement(LAYOUT);
  if (opts.refMode) scene.add(buildRefScene(ref));
  else scene.add(buildVines(LAYOUT));
  // 建筑细部：参考场景不加（竖梃的影子会穿过光斑）。必须在 shadowMap.needsUpdate 之前加完。
  const archGroup = opts.refMode ? null : buildArchitecture(LAYOUT);
  if (archGroup) scene.add(archGroup);
  const architecture = archGroup ? (archGroup.children as THREE.Mesh[]) : [];
  // 家具：参考模式不加载。加载失败（重试一次后）→ 一条警告，整个场景退回灰盒，和没有 GLB 时完全一样。
  let lib: AssetLibrary | null = null;
  // 小人的 GLB 和家具的同时下载；失败（重试一次后）→ 一条警告，玩家的小人退回淡紫色的占位物
  const avatarLoad: Promise<AvatarAssets | null> = opts.refMode
    ? Promise.resolve(null)
    : loadAvatarAssets(AVATAR_URL, { forceFail: opts.forceAssetFail || opts.forceAvatarFail, onProgress: progress("avatar") })
        .catch((e: unknown) => {
          console.warn("avatar failed to load; falling back to the placeholder figure:", e instanceof Error ? e.message : e);
          return null;
        })
        .finally(() => opts.onProgress?.("avatar", 1));
  if (!opts.refMode) {
    try {
      lib = await loadFurniture(FURNITURE_URL, { forceFail: opts.forceAssetFail, onProgress: progress("furniture") });
    } catch (e) {
      console.warn("furniture failed to load; falling back to graybox boxes:", e instanceof Error ? e.message : e);
    }
    opts.onProgress?.("furniture", 1);
  }
  let batch: StaticBatch | null = null;
  if (lib) {
    const placements = furniturePlacements(LAYOUT);
    batch = buildStaticBatch(lib, placements);
    scene.add(batch.group);
    const patches = contactPatches(
      placements.filter((p) => lib.has(p.asset)),
      contactFootprints(lib),
    );
    if (patches) scene.add(patches);
    const pools = lampPools(
      placements.filter((p) => lib.has(p.asset)),
      LAYOUT.obstacles,
      true, // 壁灯在书架正面上的暖光也并进这个网格（落地灯脚下的光圈也在里面）
    );
    if (pools) scene.add(pools);
    // 沙地上的东西（椰子树）脚下的接触影：贴在沙面上的另一个小网格
    const sand = sandPatches(
      placements.filter((p) => lib.has(p.asset)),
      contactFootprints(lib),
    );
    if (sand) scene.add(sand);
  }
  // 会动的东西（M2c 批次 B）：海鸥是代码生成的，参考模式之外总有；小帆船取自家具库，库没加载出来（降级路径）就没有船。
  // 它们不投影、不参与拾取；位置是环境时间的纯函数，和天空、海一起由 outdoor.update(t) 推进（截图时冻结在 STILL_T）。
  const movers: Animated[] = [];
  if (!opts.refMode) {
    const gulls = createGulls();
    scene.add(gulls.mesh);
    movers.push(gulls);
    const boatParts = lib?.get("sailboat");
    if (boatParts) {
      // 船只是点缀：资产的零件拼不起来时（createBoat 抛错）警告一声、不要船，页面照常起来
      try {
        const boat = createBoat(boatParts);
        scene.add(boat.mesh);
        movers.push(boat);
      } catch (err) {
        console.warn("sailboat: could not build the boat, continuing without it", err);
      }
    }
  }
  const outdoor: Animated = movers.length
    ? {
        update(t) {
          sky.update(t);
          for (const m of movers) m.update(t);
        },
      }
    : sky;
  // 灰盒只画批次没有真正覆盖到的座位 / 障碍物（逐件降级）。M2c 批次 B 起全部家具都有真模型：正常页面上没有盒子可画（ids 为空），就不加任何东西
  const all = opts.refMode ? null : buildGraybox(LAYOUT, { skip: batch?.covered });
  const built = all && all.ids.length > 0 ? all : null;
  const graybox = built?.mesh ?? null;
  if (built) scene.add(built.mesh, built.outline);
  const avatarAssets = await avatarLoad;
  const avatar = createPlayerAvatar(avatarAssets, { pose: opts.avatarPose, spec: opts.avatarSpec });
  if (!opts.refMode) scene.add(avatar.group);
  const stage = avatarAssets ? createPoseStage(avatarAssets) : null;
  if (stage) scene.add(stage.group);
  const crowd = opts.refMode ? null : createCrowd(avatarAssets);
  if (crowd) scene.add(crowd.group);
  const ring = createHoverRing();
  scene.add(ring);
  renderer.shadowMap.needsUpdate = true; // 静态场景：阴影只算这一次（整个静态场景都加完之后）

  const assetIds = lib ? [...lib.keys()].sort() : [];
  const coveredIds = batch ? [...batch.covered].sort() : [];
  const grayboxIds = built ? [...built.ids].sort() : [];
  return { renderer, scene, camera, lights, shell, architecture, graybox, avatar, stage, crowd, avatarAssets, ring, ref, outdoor, batch, assetsLoaded: lib !== null, library: lib, assetIds, coveredIds, grayboxIds };
}
