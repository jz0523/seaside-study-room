import * as THREE from "three";
import { REF_CHECKER_CELLS, refCheckerWhite, type RefPlacement } from "../app/probes";
import { celMaterial, celMaterialWithMap } from "../env/cel";
import { outlineHull } from "../env/outline";

function checker(): THREE.CanvasTexture {
  const size = 256;
  const cells = REF_CHECKER_CELLS; // 格数和哪一格是白的由 app/probes.ts 定义：cubeDeep 探针要落在白格里
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      ctx.fillStyle = refCheckerWhite(i, j) ? "#ffffff" : "#9a9a9a";
      ctx.fillRect((i * size) / cells, (j * size) / cells, size / cells, size / cells);
    }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 灯光参考物：0.5 m 中灰球（读形体和明暗）+ 1 m 棋盘格方块（读尺度和投影）。只在 ?ref=1 下出现。 */
export function buildRefScene(ref: RefPlacement): THREE.Group {
  const group = new THREE.Group();
  group.name = "refscene";
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(ref.sphere.radius, 48, 32), celMaterial("refGrey"));
  sphere.name = "ref-sphere";
  sphere.position.set(ref.sphere.center.x, ref.sphere.center.y, ref.sphere.center.z);
  const s = ref.cube.size;
  const cube = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), celMaterialWithMap("refGrey", checker()));
  cube.name = "ref-cube";
  cube.position.set(ref.cube.center.x, ref.cube.center.y, ref.cube.center.z);
  for (const m of [sphere, cube]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  // 球（曲面）和方块（硬边）各带一个外壳，用来量描边宽度、看八个角有没有缺口
  for (const m of [sphere, cube]) m.add(outlineHull([m.geometry]));
  group.add(sphere, cube);
  return group;
}
