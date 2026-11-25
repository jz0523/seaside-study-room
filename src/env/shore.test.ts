import { describe, expect, it } from "vitest";
import { SHORE } from "../layout";
import { SCALLOP, SEA_LEVEL, SHORE_GLSL, WET_MARGIN, WET_SOFT, beachHeight, washAt, waterlineZ, wetEdgeZ } from "./shore";

describe("shore", () => {
  it("is flat around the building and slopes down toward the sea", () => {
    expect(beachHeight(0)).toBe(SHORE.apronY);
    expect(beachHeight(SHORE.apronZ)).toBe(SHORE.apronY);
    expect(beachHeight(SHORE.apronZ + 1)).toBeCloseTo(SHORE.apronY - SHORE.slope, 9);
    expect(beachHeight(1000)).toBe(SHORE.floorMin);
  });
  it("puts the still waterline exactly at the layout's shoreline", () => {
    expect(SEA_LEVEL).toBeCloseTo(beachHeight(SHORE.shorelineZ), 9);
    expect(waterlineZ(0)).toBeCloseTo(SHORE.shorelineZ, 9);
  });
  it("the wash moves the waterline by less than a metre either way", () => {
    for (let t = 0; t < 400; t += 0.37) {
      const z = waterlineZ(washAt(t));
      expect(z).toBeGreaterThan(SHORE.shorelineZ - 1);
      expect(z).toBeLessThan(SHORE.shorelineZ + 1);
    }
  });
  it("wet sand never reaches the dry-sand probe band (at least 1.2 m of dry sand south of the apron)", () => {
    for (let t = 0; t < 400; t += 0.37) expect(wetEdgeZ(washAt(t))).toBeGreaterThan(SHORE.apronZ + 1.2);
  });
  it("the wet edge includes the 0.5 m soft transition toward the dry sand (and still keeps the 1.2 m of dry sand)", () => {
    expect(WET_SOFT / SHORE.slope).toBeCloseTo(0.5, 9);
    expect(wetEdgeZ(0)).toBeCloseTo(SHORE.shorelineZ - (WET_MARGIN + WET_SOFT) / SHORE.slope, 9);
  });
  it("the scallops are 2–3 times the old 3 cm and have a 6–10 m wavelength along the shore, and the seabed stays monotonic in z (one waterline, no islands)", () => {
    expect(SCALLOP).toBeGreaterThanOrEqual(2 * 0.03);
    expect(SCALLOP).toBeLessThanOrEqual(3 * 0.03);
    // 沿岸频率 0.16 / m = 6.25 m 一格；z 向最大坡度：两层 (0.8 × 0.2 + 0.2 × 0.3) × 1.5 × SCALLOP 必须小于海滩坡度（0.045）：海床沿 z 严格下降
    expect(SHORE_GLSL).toContain("shoreNoise(xz * vec2(0.16, 0.2)) * 0.8");
    expect((0.8 * 0.2 + 0.2 * 0.3) * 1.5 * SCALLOP).toBeLessThan(SHORE.slope);
    // 水线最多向海一侧退 SCALLOP / slope 米
    expect(SCALLOP / SHORE.slope).toBeGreaterThan(1.4);
    expect(SCALLOP / SHORE.slope).toBeLessThanOrEqual(2);
  });
  it("the GLSL copy is generated from the same constants", () => {
    for (const v of [SHORE.apronY, SHORE.apronZ, SHORE.slope, SHORE.floorMin]) expect(SHORE_GLSL).toContain(v.toFixed(4));
  });
  it("the GLSL profile has the same formula as beachHeight, and no sin() hash (hard edges at large coordinates on the GPU)", () => {
    expect(SHORE_GLSL).toContain("max(-3.0000, -0.0300 - max(0.0, z - 10.6000) * 0.0450)");
    expect(SHORE_GLSL).not.toMatch(/sin\s*\(/);
  });
});
