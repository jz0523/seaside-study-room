import { describe, expect, it } from "vitest";
import { SHORE } from "../layout";
import { SEA_LEVEL, SHORE_GLSL, beachHeight, washAt, waterlineZ, wetEdgeZ } from "./shore";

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
  it("the GLSL copy is generated from the same constants", () => {
    for (const v of [SHORE.apronY, SHORE.apronZ, SHORE.slope, SHORE.floorMin]) expect(SHORE_GLSL).toContain(v.toFixed(4));
  });
  it("the GLSL profile has the same formula as beachHeight, and no sin() hash (hard edges at large coordinates on the GPU)", () => {
    expect(SHORE_GLSL).toContain("max(-3.0000, -0.0300 - max(0.0, z - 10.6000) * 0.0450)");
    expect(SHORE_GLSL).not.toMatch(/sin\s*\(/);
  });
});
