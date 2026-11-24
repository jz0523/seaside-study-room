import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { sunDir, sunlit } from "../env/sun";
import { refPlacement, sphereProbes } from "./probes";

const ref = refPlacement(LAYOUT);
const L = sunDir();
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

describe("refPlacement", () => {
  test("the sphere and all four cube corners stand in a sun patch", () => {
    expect(sunlit(LAYOUT, { ...ref.sphere.center, y: 0 })).toBe(true);
    const h = ref.cube.size / 2;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        expect(sunlit(LAYOUT, { x: ref.cube.center.x + sx * h, y: 0, z: ref.cube.center.z + sz * h })).toBe(true);
  });

  test("floorSun is lit; floorShade and wallShade are not", () => {
    expect(sunlit(LAYOUT, ref.probes.floorSun)).toBe(true);
    expect(sunlit(LAYOUT, ref.probes.floorShade)).toBe(false);
    expect(sunlit(LAYOUT, ref.probes.wallShade)).toBe(false);
  });

  test("cubeShadow would be lit by the building alone, and its sun ray passes through the cube", () => {
    const p = ref.probes.cubeShadow;
    expect(sunlit(LAYOUT, p)).toBe(true);
    const h = ref.cube.size / 2;
    let through = false;
    for (let s = 0; s < 3 && !through; s += 0.02) {
      const q = { x: p.x + L.x * s, y: p.y + L.y * s, z: p.z + L.z * s };
      through =
        Math.abs(q.x - ref.cube.center.x) < h && Math.abs(q.z - ref.cube.center.z) < h && q.y > 0 && q.y < ref.cube.size;
    }
    expect(through).toBe(true);
  });

  test("the reference camera is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const c = ref.camera.pos;
    expect(c.x > lib.x0 + 0.3 && c.x < lib.x1 - 0.3 && c.z > lib.z0 + 0.3 && c.z < lib.z1 - 0.3).toBe(true);
    expect(c.y).toBeLessThan(3.2);
  });
});

test("sphere probes are on the surface, face the camera, and sit on the lit and dark sides", () => {
  const { sphereLit, sphereDark } = sphereProbes(ref.sphere.center, ref.sphere.radius, ref.camera.pos, L);
  const c = ref.sphere.center;
  const toCam = { x: ref.camera.pos.x - c.x, y: ref.camera.pos.y - c.y, z: ref.camera.pos.z - c.z };
  const camLen = Math.hypot(toCam.x, toCam.y, toCam.z);
  for (const [p, wantLit] of [[sphereLit, true], [sphereDark, false]] as const) {
    const n = { x: (p.x - c.x) / ref.sphere.radius, y: (p.y - c.y) / ref.sphere.radius, z: (p.z - c.z) / ref.sphere.radius };
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1);
    expect(dot(n, toCam) / camLen).toBeGreaterThan(0.3); // 朝着相机
    if (wantLit) expect(dot(n, L)).toBeGreaterThan(0.5);
    else expect(dot(n, L)).toBeLessThan(-0.2);
  }
});
