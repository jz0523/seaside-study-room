import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { injectOutlineVertex, outlineDistanceScale, outlineHull, outlineMaterial, withOutlineNormals } from "./outline";
import { FLAT } from "./palette";

describe("outline", () => {
  it("gives every vertex at the same position the same unit normal (hard edges would split the hull)", () => {
    const g = withOutlineNormals(new THREE.BoxGeometry(1, 1, 1));
    const p = g.getAttribute("position");
    const n = g.getAttribute("outlineNormal");
    const seen = new Map<string, THREE.Vector3>();
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join(",");
      const v = new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i));
      expect(v.length()).toBeCloseTo(1, 5);
      const prev = seen.get(key);
      if (prev) expect(v.distanceTo(prev)).toBeLessThan(1e-5);
      else seen.set(key, v);
      // 中心在原点的立方体：角点的外壳法线就是角点方向
      expect(v.dot(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).normalize())).toBeCloseTo(1, 4);
    }
    expect(seen.size).toBe(8);
  });
  it("does not modify the input geometry", () => {
    const src = new THREE.BoxGeometry(1, 1, 1);
    withOutlineNormals(src);
    expect(src.getAttribute("outlineNormal")).toBeUndefined();
  });
  it("merges several geometries into one hull mesh that neither casts nor receives shadows", () => {
    const a = new THREE.BoxGeometry(1, 1, 1).translate(2, 0, 0);
    const b = new THREE.SphereGeometry(0.5, 8, 6);
    const hull = outlineHull([a, b]);
    expect(hull.isMesh).toBe(true);
    expect(hull.castShadow).toBe(false);
    expect(hull.receiveShadow).toBe(false);
    expect((hull.material as THREE.Material).side).toBe(THREE.BackSide);
    expect(hull.geometry.getAttribute("outlineNormal").count).toBe(hull.geometry.getAttribute("position").count);
  });
  it("thins with distance: full width up to 4 m, 0.3 of it from 10 m, smooth in between (lighter than the old half-at-9-m curve beyond 7 m), and the shader uses the same constants", () => {
    expect(outlineDistanceScale(0.5)).toBe(1);
    expect(outlineDistanceScale(4)).toBe(1);
    expect(outlineDistanceScale(10)).toBeCloseTo(0.3, 12);
    expect(outlineDistanceScale(30)).toBeCloseTo(0.3, 12);
    expect(outlineDistanceScale(7)).toBeCloseTo(0.65, 12);
    // 6–7 m 外比原来的曲线（near 4、far 9、最细 0.5）轻
    const old = (d: number) => {
      const t = Math.min(1, Math.max(0, (d - 4) / 5));
      return 1 - 0.5 * (t * t * (3 - 2 * t));
    };
    for (const d of [7, 8, 9, 10, 12]) expect(outlineDistanceScale(d), `at ${d} m`).toBeLessThan(old(d));
    expect(outlineDistanceScale(9)).toBeLessThan(0.4);
    let prev = 1;
    for (let d = 4; d <= 10; d += 0.25) {
      const v = outlineDistanceScale(d);
      expect(v).toBeLessThanOrEqual(prev + 1e-12);
      prev = v;
    }
    const src = injectOutlineVertex("#include <common>\n#include <project_vertex>");
    expect(src).toContain("smoothstep(uOutlineFade.x, uOutlineFade.y, gl_Position.w)");
    expect(src).toContain("min(uOutlineNdc * oScale, uOutlineMaxWorld");
  });
  it("throws when the vertex shader anchors are missing", () => {
    expect(() => injectOutlineVertex("void main() {}")).toThrow();
    expect(() => injectOutlineVertex("#include <common>\nvoid main() {}")).toThrow();
  });
  it("the line colour is the palette's outline colour, not a literal", () => {
    expect(outlineMaterial().color.getHex(THREE.SRGBColorSpace)).toBe(FLAT.outline);
  });
  it("can never be picked: a ray straight through the hull hits nothing", () => {
    const hull = outlineHull([new THREE.BoxGeometry(1, 1, 1)]);
    hull.updateMatrixWorld(true);
    const rc = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(rc.intersectObject(hull)).toHaveLength(0);
    // 对照：同一条射线打到普通网格是有交点的，说明上面的空结果不是射线打偏了
    const solid = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    solid.updateMatrixWorld(true);
    expect(rc.intersectObject(solid).length).toBeGreaterThan(0);
  });
});
