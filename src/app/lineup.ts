import * as THREE from "three";
import { CAMERA_FAR, CAMERA_NEAR } from "../camera/math";
import { createLights } from "../env/lights";
import { celFor, celMaterial } from "../env/cel";
import { outlineHull, setOutlineAspect } from "../env/outline";
import { FLAT } from "../env/palette";
import { createRenderer, pixelRatio } from "../env/renderer";
import { type AssetId } from "../world/assetSpecs";
import { contactFootprints, footprints, loadFurniture } from "../world/assets";
import { buildStaticBatch } from "../world/batch";
import { contactPatches, lampPools } from "../world/contact";
import { lineupPlacements, type LineupRect } from "../world/lineup";
import { buildAvatarBase } from "../avatar/base";
import { DIMS } from "../layout";
import { FURNITURE_URL } from "./scene";

const LINEUP_FOV = 60;

const SHOTS = ["lineup", "lineup-detail", "lineup-furniture", "lineup-decor", "lineup-table", "lineup-shelf", "lineup-books", "lineup-lounge", "lineup-lounge-small", "lineup-lounge-long", "lineup-terrace", "lineup-outdoor"] as const;
/** M3 底模对比：lineup-avatar = 两组八个小人加中间的椅子；lineup-avatar-a / -b = 各自的四个加椅子（两张的镜头距离和取景相同）；lineup-avatar-side = 四个纯侧面（看身体的厚度）。 */
const AVATAR_SHOTS = ["lineup-avatar", "lineup-avatar-a", "lineup-avatar-b", "lineup-avatar-side"] as const;
/** 底模对比用长焦一点的镜头（视角 28°）从正前方略高处看：60° 的广角在画面两侧会把小人拉宽，比不了比例。 */
const AVATAR_VIEW = { fov: 28, dir: new THREE.Vector3(0, 0.14, 1).normalize(), aim: 0.74, margin: 1.04 } as const;

/**
 * ?lineup=1：只有一块地面、一个 1 m 参考立方、一把 10 cm 刻度的尺，和全部资产（各转 4 个朝向）按真实尺寸排开（分组见 world/lineup.ts）。
 * 光照和水彩层都是正常页面的那一套（不是参考模式）。相机在资产加载完之后按包围球取景。
 * 钩子只装 __shot / __shotNames / __info / __assets（正常页面的其余钩子依赖布局和玩家，这里没有）。
 */
export async function bootLineup(canvas: HTMLCanvasElement): Promise<void> {
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(FLAT.skyHorizon);
  const camera = new THREE.PerspectiveCamera(LINEUP_FOV, 1, CAMERA_NEAR, CAMERA_FAR);

  const lib = await loadFurniture(FURNITURE_URL); // 失败就让页面报错：这个视图是检查资产用的，不降级
  const fp = footprints(lib);
  const { placements, small, avatarRow } = lineupPlacements(fp);
  const batch = buildStaticBatch(lib, placements);
  scene.add(batch.group);
  const patches = contactPatches(placements, contactFootprints(lib));
  if (patches) scene.add(patches);
  // M3 底模对比的那一排：小人是运行时拼的（身体 + 按头的大小摆上去的头发），中间一把长桌椅当比例尺
  for (const f of avatarRow.figures) {
    const g = buildAvatarBase(lib, f.base, { hair: f.hair });
    if (!g) throw new Error(`lineup: avatar base ${f.base} is not in the library`);
    g.position.set(f.x, 0, f.z);
    g.rotation.y = f.yaw;
    scene.add(g);
  }
  const scaleChair = buildStaticBatch(lib, [avatarRow.chair]);
  scene.add(scaleChair.group);
  const chairPatch = contactPatches([avatarRow.chair], contactFootprints(lib));
  if (chairPatch) scene.add(chairPatch);
  const pools = lampPools(placements);
  if (pools) scene.add(pools);

  // 参考立方（1 m）放在小件左边；10 cm 刻度的尺放在最前一行前面
  const content = new THREE.Group();
  const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), celMaterial("refGrey"));
  cube.position.set(small.minX - 1.8, 0.5, -0.4);
  cube.castShadow = true;
  cube.receiveShadow = true;
  content.add(cube, outlineHull([cube.geometry.clone().translate(cube.position.x, cube.position.y, cube.position.z)]));
  const ruler = new THREE.Group();
  for (let i = 0; i < 10; i++) {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.04), celMaterial(i % 2 ? "woodDark" : "paper"));
    seg.position.set(small.minX + 0.05 + i * 0.1, 0.01, small.maxZ + 0.7);
    seg.receiveShadow = true;
    ruler.add(seg); // 厚度 2 cm 的小盒：不投影（阴影规则只许投影 ≥ 2 cm 且受光面下无重合面的东西）
  }
  content.add(ruler);
  scene.add(content);

  const box = new THREE.Box3().setFromObject(scene);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(box.max.x - box.min.x + 8, box.max.z - box.min.z + 8).rotateX(-Math.PI / 2), celFor("floor"));
  ground.position.set((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  box.expandByScalar(0.5);
  box.max.y = Math.max(box.max.y, 3);
  const lights = createLights(scene, { min: { x: box.min.x - 2, y: 0, z: box.min.z - 2 }, max: { x: box.max.x + 2, y: box.max.y, z: box.max.z + 2 } }, { maxMapSize: Math.min(4096, renderer.capabilities.maxTextureSize) });
  void lights;
  renderer.shadowMap.needsUpdate = true; // 静态内容全部加完之后

  // 取景：按包围球。lineup = 全部；lineup-detail = 只有 M2a 的六件小资产（窗边台面 12.4 m 长，全景里小件会很小）；
  // 其余几张各看 M2b 的几件（只框最前的两行：yaw 0 和 90°）：furniture = 椅子、扶手椅、边桌、梯子；decor = 壁灯、画框、摊开的书、两盆绿植；
  // table = 长桌；shelf = 书架和两排书；books = 其余的书排（只框 yaw 0 那一行）。
  // M2c：lounge = 休息室的座位家具（沙发、懒人沙发、吧台凳、茶几、落地灯、搁板）；lounge-small = 茶具、点心盘、茶杯（只框 yaw 0 那一行）；lounge-long = 吧台、茶水台、地毯。
  const fit = (b: THREE.Box3, zoom = 1) => {
    const s = b.getBoundingSphere(new THREE.Sphere());
    const dir = new THREE.Vector3(0.28, 0.5, 1).normalize();
    const dist = (s.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2)) * 1.03 * zoom;
    camera.position.copy(s.center).addScaledVector(dir, dist);
    camera.lookAt(s.center);
    camera.updateMatrixWorld(true);
  };
  const allBox = new THREE.Box3().setFromObject(content).union(new THREE.Box3().setFromObject(batch.group));
  const smallBox = new THREE.Box3(new THREE.Vector3(small.minX - 1.6, 0, small.minZ), new THREE.Vector3(small.maxX, 2.4, small.maxZ + 1.2));
  /** 这几件资产最前 rows 行（yaw 0、90°……）的占地方块合起来的盒子，高到 top。 */
  const span = (ids: AssetId[], top: number, rows = 2) => {
    const b = new THREE.Box3();
    for (const p of placements) {
      if (!ids.includes(p.asset) || p.yaw > (rows - 1) * (Math.PI / 2) + 0.01) continue;
      const f = fp.get(p.asset)!;
      const r = Math.max(f.maxX - f.minX, f.maxZ - f.minZ) / 2;
      b.expandByPoint(new THREE.Vector3(p.x - r, 0, p.z - r));
      b.expandByPoint(new THREE.Vector3(p.x + r, top, p.z + r));
    }
    return b;
  };
  // 细节图：包围球只是上界，再拉近一点
  const poses: Record<(typeof SHOTS)[number], [THREE.Box3, number]> = {
    lineup: [allBox, 1],
    "lineup-detail": [smallBox, 0.62],
    "lineup-furniture": [span(["chair_windsor", "armchair_reading", "side_table_round", "ladder_library"], 2.0), 0.6],
    "lineup-decor": [span(["sconce_wall", "picture_frame", "book_open", "plant_trailing", "plant_monstera"], 1.3), 0.6],
    "lineup-table": [span(["table_long"], 0.7), 0.6],
    "lineup-shelf": [span(["bookshelf_bay", "book_row_a", "book_row_b"], 3.4), 0.62],
    "lineup-books": [span(["book_row_c", "book_row_d", "book_row_e", "book_row_f"], 0.4, 1), 0.55],
    "lineup-lounge": [span(["sofa_two", "beanbag", "stool_bar", "coffee_table", "lamp_floor", "shelf_wall"], 1.6), 0.6],
    "lineup-lounge-small": [span(["tea_set", "snack_plate", "tea_cup"], 0.25, 1), 0.6],
    "lineup-lounge-long": [span(["bar_counter", "tea_counter", "rug_lounge"], 1.0), 0.6],
    // M2c 批次 B：terrace = 躺椅、小圆桌、阳伞、花箱；outdoor = 椰子树和小帆船
    "lineup-terrace": [span(["lounger_deck", "table_patio", "parasol", "planter_hydrangea"], 2.45), 0.62],
    "lineup-outdoor": [span(["palm_tree", "sailboat"], 6.5), 0.7],
  };

  /** 底模对比的取景：正前方略高处、长焦；距离按范围的宽度定，所以一样宽的范围（a / b 两组）得到一样的镜头距离。 */
  const fitFront = (r: LineupRect) => {
    const half = THREE.MathUtils.degToRad(AVATAR_VIEW.fov) / 2;
    const w = r.maxX - r.minX;
    const dist = Math.max(w / 2 / (Math.tan(half) * camera.aspect), (DIMS.avatarHeight * 0.62) / Math.tan(half)) * AVATAR_VIEW.margin;
    const target = new THREE.Vector3((r.minX + r.maxX) / 2, AVATAR_VIEW.aim, (r.minZ + r.maxZ) / 2);
    camera.position.copy(target).addScaledVector(AVATAR_VIEW.dir, dist);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
  };
  const avatarPoses: Record<(typeof AVATAR_SHOTS)[number], LineupRect> = {
    "lineup-avatar": avatarRow.frames.all,
    "lineup-avatar-a": avatarRow.frames.a,
    "lineup-avatar-b": avatarRow.frames.b,
    "lineup-avatar-side": avatarRow.frames.side,
  };
  const setFov = (fov: number) => {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  };

  const render = () => {
    renderer.info.reset();
    renderer.render(scene, camera);
  };
  const resize = () => {
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    setOutlineAspect(camera.aspect);
  };
  resize();
  window.addEventListener("resize", () => {
    resize();
    render();
  });
  fit(allBox);
  render();

  window.__shotNames = () => [...SHOTS, ...AVATAR_SHOTS];
  window.__shot = (name) => {
    if (name in avatarPoses) {
      setFov(AVATAR_VIEW.fov);
      fitFront(avatarPoses[name as (typeof AVATAR_SHOTS)[number]]);
      render();
      return true;
    }
    if (!(name in poses)) return false;
    setFov(LINEUP_FOV);
    fit(...poses[name as (typeof SHOTS)[number]]);
    render();
    return true;
  };
  window.__info = () => {
    render();
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  };
  window.__assets = () => ({ loaded: true, ids: [...lib.keys()].sort(), covered: [], graybox: [] }); // 排排站没有布局：没有被取代的座位，也没有灰盒
  const loop = () => {
    render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
