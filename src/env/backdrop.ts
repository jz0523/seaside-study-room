import * as THREE from "three";
import { FLAT } from "./palette";

/** M1 的窗外占位：纯色天空、一片沙、一片海。M2 换成 shader 海和真正的沙滩。
 * MeshBasicMaterial 不受光照和阴影影响（建筑不会在占位沙滩上投影）。 */
/** 沙滩和海的分界 z：南墙在 z = 10，墙外留 4 m 沙滩，海从这里开始。 */
export const SHORELINE_Z = 14;

export function createBackdrop(scene: THREE.Scene): void {
  scene.background = new THREE.Color(FLAT.skyHorizon);
  const flat = (name: string, color: number, w: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color }));
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  flat("backdrop-sand", FLAT.sandDry, 300, SHORELINE_Z + 35, 11.5, -0.03, (SHORELINE_Z - 35) / 2); // z 从 -35 到 14
  flat("backdrop-sea", FLAT.seaMid, 600, 400, 11.5, -0.02, SHORELINE_Z + 200); // z 从 14 到 414
}
