import * as THREE from "three";
import { CAMERA_FAR, CAMERA_NEAR } from "../camera/math";
import { createLights } from "../env/lights";
import { PAINT_PIXEL_ANGLE, celFor, celMaterial } from "../env/cel";
import { outlineHull, setOutlineAspect } from "../env/outline";
import { FLAT } from "../env/palette";
import { createRenderer, pixelRatio } from "../env/renderer";
import { type AssetId } from "../world/assetSpecs";
import { contactFootprints, footprints, loadFurniture } from "../world/assets";
import { buildStaticBatch } from "../world/batch";
import { contactPatches, lampPools } from "../world/contact";
import { lineupPlacements, type AvatarRow, type BendName } from "../world/lineup";
import { loadAvatarAssets } from "../avatar/assets";
import { createAvatar, createAvatarFigure, type Avatar } from "../avatar/avatar";
import { LINEUP_LOOKS } from "../avatar/looks";
import { type Pose } from "../avatar/rig";
import { DIMS } from "../layout";
import { AVATAR_MANIFEST_URL, AVATAR_URL, FURNITURE_URL } from "./scene";

const LINEUP_FOV = 60;

const SHOTS = ["lineup", "lineup-detail", "lineup-furniture", "lineup-decor", "lineup-table", "lineup-shelf", "lineup-books", "lineup-lounge", "lineup-lounge-small", "lineup-lounge-long", "lineup-terrace", "lineup-outdoor"] as const;
/**
 * M3 的小人（批次 A）：avatar-turnaround = 光头的绑定姿势转一圈（正面、四分之三、纯侧面、背面）加一把椅子；
 * avatar-bends = 计划 A4 的五个弯曲姿势（坐、低头、举手到嘴边、手臂垂下、跨步）的四分之三正面；avatar-bends-side = 同样五个的纯侧面。
 */
const AVATAR_SHOTS = ["avatar-turnaround", "avatar-bends", "avatar-bends-side"] as const;
/** M3 批次 C：avatar-lineup = 8 个打扮各不相同的角色（6 款发型、3 件配饰、各种颜色；第 1 个是默认外观）的正面，avatar-lineup-back = 同一排全体转过去的背面。 */
const LOOK_SHOTS = { "avatar-lineup": 0, "avatar-lineup-back": Math.PI } as const;
/**
 * 这三张用正交相机从正前方略高处拍：透视相机下站在画面边上的小人会被转走十几度（上一步的"侧面"图其实是四分之三背面），正交下每个都是它摆的那个角度。
 * dir = 从小人看相机的方向；aim = 镜头对准多高；margin = 取景范围比那一排宽多少；minHeight = 画面至少这么高（米）。
 * 相机离小人的距离取"正交画面的每像素米数 ÷ 透视相机每像素的视角"，这样水彩晕染按距离淡出的那一套（paintMpp）看到的和同样大小的透视画面一样。
 */
const AVATAR_VIEW = { dir: new THREE.Vector3(0, 0.16, 1).normalize(), aim: 0.7, margin: 1.02, minHeight: DIMS.avatarHeight * 1.2 } as const;
/** 地面比内容多铺出去多少：四周各 margin；朝相机的一侧（+Z）再多铺 front——正交相机俯角很小，画面下沿的视线要往前十几米才落到地面上。 */
const GROUND = { margin: 4, front: 12 } as const;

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
  const { placements, small, avatar: stage } = lineupPlacements(fp);
  const batch = buildStaticBatch(lib, placements);
  scene.add(batch.group);
  const patches = contactPatches(placements, contactFootprints(lib));
  if (patches) scene.add(patches);
  // M3 的小人：自己的 GLB（骨架 + 蒙皮），姿势是 avatar.manifest.json 里 Blender 解出来的那几组四元数；坐姿的那个坐在一把长桌椅上
  const avatarAssets = await loadAvatarAssets(AVATAR_URL);
  const manifest = (await (await fetch(AVATAR_MANIFEST_URL)).json()) as { avatar: { bends: Record<BendName, Pose> } };
  const rows: AvatarRow[] = [stage.turnaround, stage.bends, stage.bendsSide];
  for (const row of rows) {
    for (const f of row.figures) {
      const pose = f.pose ? manifest.avatar.bends[f.pose] : null;
      if (f.pose && !pose) throw new Error(`lineup: avatar.manifest.json has no bend pose "${f.pose}"`);
      const fig = createAvatarFigure(avatarAssets, pose, { contact: f.pose !== "sit" });
      fig.group.position.set(f.x, 0, f.z);
      fig.group.rotation.y = f.yaw;
      scene.add(fig.group);
    }
  }
  // 换装的一排：每人一身打扮，都定在 idle 的代表帧（和正常页面里站着的玩家同一帧）
  if (stage.looks.spots.length !== LINEUP_LOOKS.length) throw new Error("lineup: the looks row and LINEUP_LOOKS disagree");
  const dressed: Avatar[] = stage.looks.spots.map((spot, i) => {
    const a = createAvatar(avatarAssets, undefined, { spec: LINEUP_LOOKS[i]! });
    a.group.position.set(spot.x, 0, spot.z);
    scene.add(a.group);
    a.still("idle");
    return a;
  });
  const stageChairs = rows.flatMap((r) => r.chairs);
  scene.add(buildStaticBatch(lib, stageChairs).group);
  const chairPatch = contactPatches(stageChairs, contactFootprints(lib));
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
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(box.max.x - box.min.x + 2 * GROUND.margin, box.max.z - box.min.z + 2 * GROUND.margin + GROUND.front).rotateX(-Math.PI / 2), celFor("floor"));
  ground.position.set((box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2 + GROUND.front / 2);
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

  /** 小人那几排的取景（正交）：画面宽 = 那一排的宽度 × margin，不够高就按 minHeight 放大。 */
  // near 是负的：相机只离小人两米（见 AVATAR_VIEW），画面下沿看到的地面在相机所在的平面后面
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -GROUND.front, CAMERA_FAR);
  let active: THREE.Camera = camera;
  const fitRow = (row: Pick<AvatarRow, "frame">) => {
    const r = row.frame;
    const aspect = window.innerWidth / window.innerHeight;
    const width = Math.max((r.maxX - r.minX) * AVATAR_VIEW.margin, AVATAR_VIEW.minHeight * aspect);
    ortho.left = -width / 2;
    ortho.right = width / 2;
    ortho.top = width / aspect / 2;
    ortho.bottom = -width / aspect / 2;
    ortho.updateProjectionMatrix();
    const target = new THREE.Vector3((r.minX + r.maxX) / 2, AVATAR_VIEW.aim, (r.minZ + r.maxZ) / 2);
    ortho.position.copy(target).addScaledVector(AVATAR_VIEW.dir, width / window.innerWidth / PAINT_PIXEL_ANGLE);
    ortho.lookAt(target);
    ortho.updateMatrixWorld(true);
  };
  const avatarRows: Record<(typeof AVATAR_SHOTS)[number], AvatarRow> = { "avatar-turnaround": stage.turnaround, "avatar-bends": stage.bends, "avatar-bends-side": stage.bendsSide };

  const render = () => {
    renderer.info.reset();
    renderer.render(scene, active);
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

  window.__shotNames = () => [...SHOTS, ...AVATAR_SHOTS, ...Object.keys(LOOK_SHOTS)];
  window.__shot = (name) => {
    if (name in LOOK_SHOTS) {
      for (const a of dressed) {
        a.group.rotation.y = LOOK_SHOTS[name as keyof typeof LOOK_SHOTS];
        a.still("idle");
      }
      active = ortho;
      fitRow(stage.looks);
      render();
      return true;
    }
    if (name in avatarRows) {
      active = ortho;
      fitRow(avatarRows[name as (typeof AVATAR_SHOTS)[number]]);
      render();
      return true;
    }
    if (!(name in poses)) return false;
    active = camera;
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
