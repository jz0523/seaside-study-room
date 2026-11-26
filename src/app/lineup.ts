import * as THREE from "three";
import { CAMERA_FAR, CAMERA_NEAR } from "../camera/math";
import { createLights } from "../env/lights";
import { celFor, celMaterial } from "../env/cel";
import { outlineHull, setOutlineAspect } from "../env/outline";
import { FLAT } from "../env/palette";
import { createRenderer, pixelRatio } from "../env/renderer";
import { footprints, loadFurniture } from "../world/assets";
import { buildStaticBatch } from "../world/batch";
import { contactPatches, lampPools } from "../world/contact";
import { lineupPlacements } from "../world/lineup";
import { FURNITURE_URL } from "./scene";

const SHOTS = ["lineup", "lineup-detail", "lineup-furniture", "lineup-shelf"] as const;

/**
 * ?lineup=1：只有一块地面、一个 1 m 参考立方、一把 10 cm 刻度的尺，和全部资产（各转 4 个朝向）按真实尺寸排开（分组见 world/lineup.ts）。
 * 光照和水彩层都是正常页面的那一套（不是参考模式）。相机在资产加载完之后按包围球取景。
 * 钩子只装 __shot / __shotNames / __info / __assets（正常页面的其余钩子依赖布局和玩家，这里没有）。
 */
export async function bootLineup(canvas: HTMLCanvasElement): Promise<void> {
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(FLAT.skyHorizon);
  const camera = new THREE.PerspectiveCamera(60, 1, CAMERA_NEAR, CAMERA_FAR);

  const lib = await loadFurniture(FURNITURE_URL); // 失败就让页面报错：这个视图是检查资产用的，不降级
  const fp = footprints(lib);
  const { placements, small, groups } = lineupPlacements(fp);
  const batch = buildStaticBatch(lib, placements);
  scene.add(batch.group);
  const patches = contactPatches(placements, fp);
  if (patches) scene.add(patches);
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
  // lineup-furniture = M2b 接在同一排右边的小件；lineup-shelf = 长桌、书架和书排（排在最后面）。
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
  const boxOf = (r: { minX: number; maxX: number; minZ: number; maxZ: number }, top: number) => new THREE.Box3(new THREE.Vector3(r.minX, 0, r.minZ), new THREE.Vector3(Math.max(r.maxX, r.minX + 1), top, r.maxZ + 0.6));
  const furnitureBox = boxOf(groups.furniture, 2.6);
  const shelfBox = boxOf(groups.long, 0.7).union(boxOf(groups.shelf, 3.4));
  // 细节图：包围球只是上界，再拉近一点
  const poses: Record<(typeof SHOTS)[number], [THREE.Box3, number]> = { lineup: [allBox, 1], "lineup-detail": [smallBox, 0.62], "lineup-furniture": [furnitureBox, 0.85], "lineup-shelf": [shelfBox, 0.8] };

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

  window.__shotNames = () => [...SHOTS];
  window.__shot = (name) => {
    if (!(name in poses)) return false;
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
