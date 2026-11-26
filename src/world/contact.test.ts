import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PAINT_UNIFORMS, celDecalMaterial, celMaterial } from "../env/cel";
import { FLAT } from "../env/palette";
import { type Layout } from "../layout";
import { CONTACT, LAMP_POOL_RADIUS, POOL, SAND_CONTACT, WALL_GLOW, contactPatches, lampPools, patchGeometry, sandPatches } from "./contact";
import { beachHeight } from "../env/shore";
import { sunDir } from "../env/sun";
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

describe("lampPools", () => {
  const counter: Layout["obstacles"] = [{ id: "c", kind: "counter", rect: { x0: 0.8, z0: 9.25, x1: 13.2, z1: 9.9 }, height: 0.66 }];
  const ps = [p("lamp_brass", 4, 0.66, 9.55), p("lamp_brass", 8, 0.66, 9.55), p("chair_spindle_low", 2, 0, 5), p("lamp_brass", 11, 0.66, 9.55)];
  const mesh = lampPools(ps, counter)!;
  const pos = mesh.geometry.getAttribute("position");
  const tris = (g: THREE.BufferGeometry, f: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void) => {
    const a = g.getAttribute("position");
    for (let i = 0; i < a.count; i += 3) f(new THREE.Vector3().fromBufferAttribute(a, i), new THREE.Vector3().fromBufferAttribute(a, i + 1), new THREE.Vector3().fromBufferAttribute(a, i + 2));
  };

  it("the floor lamp (M2c) gets a wider pool on the floor (radius 0.5 m, 3 mm up) and no dark contact patch; a rug (underfoot) gets no contact patch either", () => {
    expect(LAMP_POOL_RADIUS).toEqual({ lamp_brass: POOL.radius, lamp_floor: 0.5 });
    const floor = lampPools([p("lamp_floor", 20.5, 0, 0.45)])!;
    const fpos = floor.geometry.getAttribute("position");
    expect(fpos.count / 3).toBe(20);
    let rmax = 0;
    for (let i = 0; i < fpos.count; i++) {
      expect(fpos.getY(i)).toBeCloseTo(POOL.lift, 6);
      rmax = Math.max(rmax, Math.hypot(fpos.getX(i) - 20.5, fpos.getZ(i) - 0.45));
    }
    expect(rmax).toBeCloseTo(0.5, 5);
    // aLocal 按这盏灯自己的半径归一：边上的顶点 |aLocal| = 1，渐变正好在半径处落到 0
    const loc = floor.geometry.getAttribute("aLocal");
    let lmax = 0;
    for (let i = 0; i < loc.count; i++) lmax = Math.max(lmax, Math.hypot(loc.getX(i), loc.getY(i)));
    expect(lmax).toBeCloseTo(1, 5);
    const box = { minX: -0.2, maxX: 0.2, minZ: -0.2, maxZ: 0.2 };
    const feet = new Map<AssetId, Footprint>([["lamp_floor", box], ["rug_lounge", { minX: -1.7, maxX: 1.7, minZ: -1, maxZ: 1 }], ["chair_spindle_low", box]]);
    expect(contactPatches([p("lamp_floor", 20.5, 0, 0.45), p("rug_lounge", 17.4, 0, 4.6)], feet)).toBeNull();
    expect(contactPatches([p("lamp_floor", 20.5, 0, 0.45), p("rug_lounge", 17.4, 0, 4.6), p("chair_spindle_low", 1, 0, 1)], feet)!.geometry.getAttribute("position").count / 3 / 8).toBe(1);
  });

  it("one 20-gon (20 triangles) per lamp and nothing for other assets", () => {
    expect(POOL.sides).toBe(20);
    expect(pos.count / 3).toBe(3 * 20);
  });

  it("every vertex is 3 mm above the surface the lamp stands on and every triangle faces up", () => {
    for (let i = 0; i < pos.count; i++) expect(pos.getY(i)).toBeCloseTo(0.663, 6);
    tris(mesh.geometry, (a, b, c) => expect(b.clone().sub(a).cross(c.clone().sub(a)).y).toBeGreaterThan(0));
    const nrm = mesh.geometry.getAttribute("normal");
    for (let i = 0; i < nrm.count; i++) expect(nrm.getY(i)).toBe(1);
  });

  it("an unconstrained disc has radius 0.35 m; on the counter it is clamped to the counter's top (never hangs over the edge or into the wall)", () => {
    const free = lampPools([p("lamp_brass", 4, 0.66, 9.55)])!;
    let rmax = 0;
    for (let i = 0; i < free.geometry.getAttribute("position").count; i++) rmax = Math.max(rmax, Math.hypot(free.geometry.getAttribute("position").getX(i) - 4, free.geometry.getAttribute("position").getZ(i) - 9.55));
    expect(rmax).toBeCloseTo(POOL.radius, 5);
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getZ(i)).toBeGreaterThanOrEqual(9.25 + POOL.edgeInset - 1e-6);
      expect(pos.getZ(i)).toBeLessThanOrEqual(9.9 - POOL.edgeInset + 1e-6);
    }
    tris(mesh.geometry, (a, b, c) => {
      for (const v of [a, b, c]) expect(Math.min(...[4, 8, 11].map((x) => Math.hypot(v.x - x, v.z - 9.55)))).toBeLessThanOrEqual(POOL.radius + 1e-6);
    });
  });

  it("a soft radial gradient, not a flat polygon: alpha-blended, no depth write, colour FLAT.lampPool, centre alpha 0.6 falling to 0 at the 0.35 m radius, polygonOffset like the contact patches, never casts, never a picking target", () => {
    const m = mesh.material as THREE.ShaderMaterial;
    expect(m).toBeInstanceOf(THREE.ShaderMaterial);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.uniforms.uColor!.value.getHex()).toBe(FLAT.lampPool);
    expect(m.uniforms.uAlpha!.value).toBeCloseTo(0.6, 9);
    expect(POOL.alpha).toBeCloseTo(0.6, 9);
    // 渐变在着色器里：alpha = uAlpha × (1 − smoothstep(0, 1, 到灯心的距离 / 半径))，圆心 0.6、半径处 0
    expect(m.fragmentShader).toContain("float a = uAlpha * (1.0 - smoothstep(0.0, 1.0, r));");
    // 共用的纸纹：晕染和屏幕颗粒都进 alpha，且受 uPaint 开关控制
    expect(m.fragmentShader).toContain("paintGrain(gl_FragCoord.xy)");
    expect(m.fragmentShader).toContain("paintWashM(vWorld.xz, paintMpp(vWorld, vec3(0.0, 1.0, 0.0)))");
    expect(m.fragmentShader).toContain("* uPaint;");
    expect(m.uniforms.uPaint).toBe(PAINT_UNIFORMS.uPaint);
    expect(m.polygonOffset).toBe(true);
    expect(m.polygonOffsetFactor).toBe(-1);
    expect(mesh.castShadow).toBe(false);
    const ray = new THREE.Raycaster(new THREE.Vector3(4, 5, 9.55), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(mesh)).toHaveLength(0);
  });

  it("every vertex carries aLocal = offset from the lamp / radius: 0 at the centre, length 1 on an unclamped rim, shorter where the counter clamps the disc", () => {
    const loc = mesh.geometry.getAttribute("aLocal");
    expect(loc.count).toBe(pos.count);
    const lens = Array.from({ length: loc.count }, (_, i) => Math.hypot(loc.getX(i), loc.getY(i)));
    expect(Math.min(...lens)).toBeCloseTo(0, 9);
    expect(Math.max(...lens)).toBeLessThanOrEqual(1 + 1e-6);
    const free = lampPools([p("lamp_brass", 4, 0.66, 9.55)])!.geometry.getAttribute("aLocal");
    expect(Math.max(...Array.from({ length: free.count }, (_, i) => Math.hypot(free.getX(i), free.getY(i))))).toBeCloseTo(1, 6);
  });

  it("a lamp standing on the floor (the lineup view) gets no contact patch: the soft pool replaces it", () => {
    const lampFp: Footprint = { minX: -0.15, maxX: 0.15, minZ: -0.15, maxZ: 0.15 };
    expect(contactPatches([p("lamp_brass", 0, 0, 0)], new Map([["lamp_brass", lampFp]]))).toBeNull();
    const m = contactPatches([p("lamp_brass", 0, 0, 0), p("chair_spindle_low", 2, 0, 0)], new Map([["lamp_brass", lampFp], ["chair_spindle_low", lampFp]]))!;
    expect(m.geometry.getAttribute("position").count / 3).toBe(8); // 只有椅子的一块八边形
  });

  it("wall glow (M2b round 1): with wallGlow on, each sconce adds one vertical 20-gon to the same mesh - radius 0.55 m, centred 0.15 m below the sconce, 2.5 mm in front of its mounting plane, facing the room, flagged aWall = 1 (table pools 0); off by default (the lineup has no wall behind the sconce)", () => {
    const sconce = p("sconce_wall", 5.5, 2.0, 0.55);
    expect(lampPools([sconce])).toBeNull();
    const m = lampPools([sconce, p("lamp_brass", 4, 0.66, 9.55)], [], true)!;
    const q = m.geometry.getAttribute("position");
    const w = m.geometry.getAttribute("aWall");
    expect(q.count / 3).toBe(2 * POOL.sides);
    expect(WALL_GLOW).toEqual({ radius: 0.55, drop: 0.15, lift: 0.0025, alpha: 0.65 });
    let n = 0;
    let rmax = 0;
    for (let i = 0; i < q.count; i++) {
      if (w.getX(i) < 0.5) {
        expect(q.getY(i)).toBeCloseTo(0.663, 6);
        continue;
      }
      n++;
      expect(q.getZ(i)).toBeCloseTo(0.55 + WALL_GLOW.lift, 6);
      rmax = Math.max(rmax, Math.hypot(q.getX(i) - 5.5, q.getY(i) - (2.0 - WALL_GLOW.drop)));
    }
    expect(n).toBe(3 * POOL.sides);
    expect(rmax).toBeCloseTo(WALL_GLOW.radius, 5);
    tris(m.geometry, (a, b, c) => {
      if (Math.abs(a.z - (0.55 + WALL_GLOW.lift)) < 1e-6 && Math.abs(b.z - a.z) < 1e-6 && Math.abs(c.z - a.z) < 1e-6) expect(b.clone().sub(a).cross(c.clone().sub(a)).z).toBeGreaterThan(0);
    });
    expect((m.material as THREE.ShaderMaterial).fragmentShader).toContain("if (vWall > 0.5) {");
    expect(m.material).toBe(mesh.material); // 同一个材质：一次绘制调用
  });

  it("no lamp -> null", () => {
    expect(lampPools([p("chair_spindle_low", 0, 0, 0)])).toBeNull();
    expect(lampPools([])).toBeNull();
  });
});

describe("sandPatches (M2c batch B: the palms' feet)", () => {
  const foot: Footprint = { minX: -0.29, maxX: 0.29, minZ: -0.29, maxZ: 0.29 };
  const feet = new Map<AssetId, Footprint[]>([
    ["palm_tree", [foot, { minX: -0.25, maxX: 0.25, minZ: -0.25, maxZ: 0.25 }]],
    ["chair_spindle_low", [{ minX: -0.21, maxX: 0.21, minZ: -0.22, maxZ: 0.2 }]],
  ]);
  const trees = [p("palm_tree", 24.9, -0.125, 11.6, 0.4), p("palm_tree", 26.4, -0.08, 9.3, 2.3)];
  const mesh = sandPatches([...trees, p("chair_spindle_low", 1, 0, 1)], feet)!;
  const pos = mesh.geometry.getAttribute("position");

  it("one 12-gon per palm and nothing for furniture: an unlit wet-sand patch that neither casts nor is picked", () => {
    expect(pos.count).toBe(2 * SAND_CONTACT.sides * 3);
    const mat = mesh.material as THREE.MeshBasicMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(mat.color.getHex()).toBe(FLAT.sandWet);
    expect(mat.polygonOffset).toBe(true);
    expect(mesh.castShadow).toBe(false);
    const hits: THREE.Intersection[] = [];
    mesh.raycast(new THREE.Raycaster(new THREE.Vector3(24.9, 3, 11.6), new THREE.Vector3(0, -1, 0)), hits);
    expect(hits).toEqual([]);
    expect(sandPatches([p("chair_spindle_low", 1, 0, 1)], feet)).toBeNull();
  });

  it("every vertex lies on the sand (beachHeight(z) + lift: the patch follows the slope), within about 0.65 m of its tree, and every triangle faces up", () => {
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        v[k]!.fromBufferAttribute(pos, i + k);
        expect(v[k]!.y).toBeCloseTo(beachHeight(v[k]!.z) + SAND_CONTACT.lift, 5);
        const tree = trees[i < pos.count / 2 ? 0 : 1]!;
        expect(Math.hypot(v[k]!.x - tree.x, v[k]!.z - tree.z)).toBeLessThanOrEqual(0.29 + SAND_CONTACT.grow + SAND_CONTACT.stretch + SAND_CONTACT.shift + 1e-6);
      }
      const n = v[1]!.clone().sub(v[0]!).cross(v[2]!.clone().sub(v[0]!));
      expect(n.y).toBeGreaterThan(0);
    }
    // 第一棵树在坡上（z 11.6 > apronZ）：贴片的南北两端高度不同
    const ys = Array.from({ length: pos.count / 2 }, (_, i) => pos.getY(i));
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.02);
  });

  it("the patch reaches further on the side away from the sun than toward it (a hint of a shadow)", () => {
    const sun = sunDir();
    const h = Math.hypot(sun.x, sun.z);
    let away = 0;
    let toward = 0;
    for (let i = 0; i < pos.count / 2; i++) {
      const along = ((pos.getX(i) - trees[0]!.x) * -sun.x + (pos.getZ(i) - trees[0]!.z) * -sun.z) / h;
      away = Math.max(away, along);
      toward = Math.max(toward, -along);
    }
    expect(away - toward).toBeCloseTo(2 * SAND_CONTACT.shift, 3);
    expect(away).toBeCloseTo(0.29 + SAND_CONTACT.grow + SAND_CONTACT.stretch + SAND_CONTACT.shift, 3);
  });
});
