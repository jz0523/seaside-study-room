import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { celDecalMaterial, celMaterial } from "../env/cel";
import { CONTACT, contactPatches, patchGeometry } from "./contact";
import { type Footprint } from "./assets";
import { type AssetId } from "./assetSpecs";
import { type Placement } from "./placements";

const fp = new Map<AssetId, Footprint>([
  ["chair_spindle_low", { minX: -0.21, maxX: 0.21, minZ: -0.22, maxZ: 0.2 }],
  ["counter_window", { minX: -6.2, maxX: 6.2, minZ: -0.325, maxZ: 0.325 }],
  ["lamp_brass", { minX: -0.14, maxX: 0.14, minZ: -0.14, maxZ: 0.14 }],
]);
const p = (asset: AssetId, x: number, y: number, z: number, yaw = 0): Placement => ({ asset, x, y, z, yaw, replaces: null });

/** Octagon area = grown rectangle minus the four chamfer triangles. */
const octArea = (f: Footprint) => {
  const w = f.maxX - f.minX + 2 * CONTACT.grow;
  const d = f.maxZ - f.minZ + 2 * CONTACT.grow;
  return w * d - 4 * 0.5 * CONTACT.chamfer * CONTACT.chamfer;
};
const area = (g: THREE.BufferGeometry) => {
  const a = g.getAttribute("position");
  let s = 0;
  const [A, B, C] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < a.count; i += 3) {
    A.fromBufferAttribute(a, i);
    B.fromBufferAttribute(a, i + 1);
    C.fromBufferAttribute(a, i + 2);
    s += B.sub(A).cross(C.sub(A)).length() / 2;
  }
  return s;
};

describe("contactPatches", () => {
  const ps = [p("chair_spindle_low", 1, 0, 1), p("chair_spindle_low", 2, 0, 1, Math.PI / 2), p("counter_window", 5, 0, 9.5), p("lamp_brass", 3, 0.66, 9.5)];
  const mesh = contactPatches(ps, fp)!;
  const pos = mesh.geometry.getAttribute("position");

  it("only placements standing on the floor get a patch: three (the lamp stands on the counter)", () => {
    expect(pos.count / 3 / 8).toBe(3);
  });

  it("every vertex is at y = 0.004 and every triangle faces up", () => {
    for (let i = 0; i < pos.count; i++) expect(pos.getY(i)).toBeCloseTo(0.004, 6);
    const [A, B, C] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < pos.count; i += 3) {
      A.fromBufferAttribute(pos, i);
      B.fromBufferAttribute(pos, i + 1);
      C.fromBufferAttribute(pos, i + 2);
      expect(B.sub(A).cross(C.sub(A)).y).toBeGreaterThan(0);
    }
    const nrm = mesh.geometry.getAttribute("normal");
    for (let i = 0; i < nrm.count; i++) expect(nrm.getY(i)).toBe(1);
  });

  it("the total area equals the sum of the octagon areas", () => {
    const want = octArea(fp.get("chair_spindle_low")!) * 2 + octArea(fp.get("counter_window")!);
    expect(area(mesh.geometry)).toBeCloseTo(want, 4);
  });

  it("the counter patch grows only 5 cm in front of and behind its footprint", () => {
    const g = patchGeometry(fp.get("counter_window")!);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(-0.325 - 0.05, 6);
    expect(g.boundingBox!.max.z).toBeCloseTo(0.325 + 0.05, 6);
  });

  it("the patch turns with the asset", () => {
    const only = contactPatches([p("chair_spindle_low", 0, 0, 0, Math.PI / 2)], fp)!;
    only.geometry.computeBoundingBox();
    const b = only.geometry.boundingBox!;
    // rotateY(pi/2) maps (x, z) -> (z, -x): the z range [-0.27, 0.25] becomes the x range
    expect(b.min.x).toBeCloseTo(-0.27, 5);
    expect(b.max.x).toBeCloseTo(0.25, 5);
  });

  it("uses the decal variant of floorContact (polygonOffset) and leaves the shared cached material alone", () => {
    const shared = celMaterial("floorContact");
    expect(mesh.material).toBe(celDecalMaterial("floorContact"));
    expect(mesh.material).not.toBe(shared);
    expect((mesh.material as THREE.Material).polygonOffset).toBe(true);
    expect((mesh.material as THREE.Material).polygonOffsetFactor).toBe(-1);
    expect(shared.polygonOffset).toBe(false);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(true);
  });

  it("no placement on the floor -> null", () => {
    expect(contactPatches([p("lamp_brass", 0, 0.66, 0)], fp)).toBeNull();
    expect(contactPatches([], fp)).toBeNull();
  });
});
