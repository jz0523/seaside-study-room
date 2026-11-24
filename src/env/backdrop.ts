import * as THREE from "three";
import { PALETTE } from "./palette";

/** M1 的窗外占位：纯色天空、一片沙、一片海。M2 换成 shader 海和真正的沙滩。
 * MeshBasicMaterial 不受光照和阴影影响（建筑不会在占位沙滩上投影）。 */
export function createBackdrop(scene: THREE.Scene): void {
  scene.background = new THREE.Color(PALETTE.sky);
  const flat = (name: string, color: number, w: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color }));
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  flat("backdrop-sand", PALETTE.sand, 300, 80, 11.5, -0.03, 5); // z 从 -35 到 45
  flat("backdrop-sea", PALETTE.sea, 600, 400, 11.5, -0.02, 245); // z 从 45 到 445
}
