import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BOAT, BOAT_PERIOD, boatPose, createBoat } from "./boat";
import { STILL_T } from "./clock";
import { SLOTS } from "./palette";
import { SEA_LEVEL } from "./shore";
import { SHORE } from "../layout";

const adiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

describe("boatPose", () => {
  // 两个来回，每 0.05 s 一个样本
  const DT = 0.05;
  const samples = Array.from({ length: Math.ceil((2 * BOAT_PERIOD) / DT) + 1 }, (_, i) => boatPose(i * DT));

  it("is a pure function of the environment time: the same t gives the same pose, and it repeats every period", () => {
    for (const t of [0, STILL_T, 77.7, 400.25, 12345.6]) {
      expect(boatPose(t)).toEqual(boatPose(t));
      const [a, b] = [boatPose(t), boatPose(t + BOAT_PERIOD)];
      expect(b.x).toBeCloseTo(a.x, 6);
      expect(Math.abs(adiff(b.yaw, a.yaw))).toBeLessThan(1e-6);
    }
    expect(BOAT_PERIOD).toBeGreaterThan(200); // 一个来回四分多钟：慢慢地
  });

  it("x stays inside [x0, x1] and reaches both ends; the track is far out at sea (z = 85, the waterline is at 14)", () => {
    const xs = samples.map((p) => p.x);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(BOAT.x0 - 1e-9);
    expect(Math.max(...xs)).toBeLessThanOrEqual(BOAT.x1 + 1e-9);
    expect(Math.min(...xs)).toBeLessThan(BOAT.x0 + 0.01);
    expect(Math.max(...xs)).toBeGreaterThan(BOAT.x1 - 0.01);
    expect([BOAT.x0, BOAT.x1, BOAT.z]).toEqual([-10, 60, 85]);
    for (const p of samples) expect(p.z).toBe(BOAT.z);
    expect(BOAT.z - SHORE.shorelineZ).toBeGreaterThan(60);
  });

  it("never moves faster than 0.6 m/s, and its speed changes smoothly (no jump when it slows down, turns and speeds up again)", () => {
    expect(BOAT.speed).toBe(0.6);
    let fastest = 0;
    let jerk = 0;
    for (let i = 1; i < samples.length; i++) {
      const v = (samples[i]!.x - samples[i - 1]!.x) / DT;
      fastest = Math.max(fastest, Math.abs(v));
      if (i > 1) jerk = Math.max(jerk, Math.abs(v - (samples[i - 1]!.x - samples[i - 2]!.x) / DT));
    }
    expect(fastest).toBeLessThanOrEqual(BOAT.speed + 1e-6);
    expect(fastest).toBeGreaterThan(BOAT.speed - 1e-6);
    expect(jerk).toBeLessThan(0.01); // 相邻两个 0.05 s 的速度差：最陡处 0.6 × 1.5 / 8 × 0.05 ≈ 0.006
  });

  it("the heading is continuous through both turns: it points along the travel direction while cruising and swings half a turn over the 16 s at each end", () => {
    let worst = 0;
    for (let i = 1; i < samples.length; i++) worst = Math.max(worst, Math.abs(adiff(samples[i]!.yaw, samples[i - 1]!.yaw)));
    expect(worst).toBeLessThan(0.02); // 最快 π × 1.5 / 16 ≈ 0.29 rad/s → 每 0.05 s 约 0.015
    // 巡航时：船首朝着前进方向（向东 = π / 2，向西 = −π / 2）
    let cruising = 0;
    for (let i = 1; i < samples.length; i++) {
      const v = (samples[i]!.x - samples[i - 1]!.x) / DT;
      if (Math.abs(Math.abs(v) - BOAT.speed) > 1e-6) continue;
      cruising++;
      expect(Math.abs(adiff(samples[i - 1]!.yaw, Math.sign(v) * (Math.PI / 2)))).toBeLessThan(1e-3); // 减速刚开始的那一个样本，船首已经转了十万分之一弧度
    }
    expect(cruising / samples.length).toBeGreaterThan(0.8);
  });

  it("bobs +-4 cm around its waterline (the origin sits BOAT.draft under the still sea level) and rolls +-2 degrees", () => {
    const ys = samples.map((p) => p.y - (SEA_LEVEL - BOAT.draft));
    expect(Math.max(...ys)).toBeCloseTo(0.04, 3);
    expect(Math.min(...ys)).toBeCloseTo(-0.04, 3);
    const rolls = samples.map((p) => p.roll);
    expect(Math.max(...rolls)).toBeCloseTo((2 * Math.PI) / 180, 3);
    expect(Math.min(...rolls)).toBeCloseTo((-2 * Math.PI) / 180, 3);
  });

  it("at the screenshot time the boat is cruising east at x = BOAT.xAtStill, inside the 12-28 m stretch the sea shot frames", () => {
    const p = boatPose(STILL_T);
    expect(p.x).toBeCloseTo(BOAT.xAtStill, 9);
    expect(p.x).toBeGreaterThanOrEqual(12);
    expect(p.x).toBeLessThanOrEqual(28);
    expect(p.yaw).toBeCloseTo(Math.PI / 2, 9);
    expect(boatPose(STILL_T + 1).x - p.x).toBeCloseTo(BOAT.speed, 9);
  });
});

describe("createBoat", () => {
  // 一个朝 +z 的三角片（船身白）和一个朝 +x 的三角片（帆）：够验证"一个网格、顶点色、按朝向选 lit / shade"
  const tri = (n: [number, number, number], pts: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute([...n, ...n, ...n], 3));
    return g;
  };
  const parts = [
    { slot: "woodWhite", geometry: tri([0, 0, 1], [0, 0, 0, 1, 0, 0, 0, 1, 0]) },
    { slot: "linen", geometry: tri([1, 0, 0], [0, 0, 0, 0, 1, 0, 0, 0, 1]) },
  ];
  const hex = (c: THREE.BufferAttribute, i: number) => new THREE.Color(c.getX(i), c.getY(i), c.getZ(i)).getHex();

  it("is one mesh with one unlit vertex-colour material: no shadow, never picked, placed by boatPose", () => {
    const boat = createBoat(parts);
    expect(boat.mesh.name).toBe("boat");
    expect(boat.mesh.geometry.getAttribute("position").count).toBe(6);
    const mat = boat.mesh.material as THREE.MeshBasicMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(mat.vertexColors).toBe(true);
    expect(boat.mesh.castShadow).toBe(false);
    expect(boat.mesh.receiveShadow).toBe(false);
    const hits: THREE.Intersection[] = [];
    boat.mesh.raycast(new THREE.Raycaster(new THREE.Vector3(0.2, 0.2, 5), new THREE.Vector3(0, 0, -1)), hits);
    expect(hits).toEqual([]);
    boat.update(STILL_T);
    const p = boatPose(STILL_T);
    expect(boat.mesh.position.toArray()).toEqual([p.x, p.y, p.z]);
    expect(boat.mesh.rotation.y).toBe(p.yaw);
    expect(boat.mesh.rotation.z).toBe(p.roll);
    expect(boat.mesh.rotation.order).toBe("YXZ");
  });

  it("bakes palette colours by facing: sun-facing faces get the slot's lit colour, the rest its shade; sails are lit from either side; turning the boat re-bakes", () => {
    const boat = createBoat(parts);
    const col = boat.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    // 向东巡航（yaw π / 2）：局部 +z 的面朝世界 +x（东），太阳在东南偏南（x 分量 0.36 > 0.15）→ 受光；帆的局部 +x 朝世界 −z（北）→ 背光，但帆两面都算
    boat.update(STILL_T);
    expect(boatPose(STILL_T).yaw).toBeCloseTo(Math.PI / 2, 9);
    for (let i = 0; i < 3; i++) expect(hex(col, i)).toBe(SLOTS.woodWhite.lit);
    for (let i = 3; i < 6; i++) expect(hex(col, i)).toBe(SLOTS.linen.lit);
    // 向西巡航（半个周期之后）：同一个面朝西 → 背光
    boat.update(STILL_T + BOAT_PERIOD / 2);
    expect(Math.abs(adiff(boatPose(STILL_T + BOAT_PERIOD / 2).yaw, -Math.PI / 2))).toBeLessThan(1e-6);
    for (let i = 0; i < 3; i++) expect(hex(col, i)).toBe(SLOTS.woodWhite.shade);
    for (let i = 3; i < 6; i++) expect(hex(col, i)).toBe(SLOTS.linen.lit);
  });
});
