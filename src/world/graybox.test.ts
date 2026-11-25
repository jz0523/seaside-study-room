import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { buildGraybox } from "./graybox";
import { furniturePlacements } from "./placements";

const tris = (g: { index: { count: number } | null; getAttribute(n: string): { count: number } }) => (g.index ? g.index.count : g.getAttribute("position").count) / 3;

describe("buildGraybox skip", () => {
  const full = buildGraybox(LAYOUT);

  it("an empty skip set draws everything, same as before", () => {
    expect(tris(buildGraybox(LAYOUT, { skip: new Set() }).mesh.geometry)).toBe(tris(full.mesh.geometry));
  });

  it("skipping the replaced seats and the counter removes exactly their boxes", () => {
    const skip = new Set(furniturePlacements(LAYOUT).map((p) => p.replaces!));
    const g = buildGraybox(LAYOUT, { skip });
    // 8 window chairs: slab + back + base = 3 boxes each; the counter is 1 box; a box is 12 triangles
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe((8 * 3 + 1) * 12);
    expect(tris(g.outline.geometry)).toBeLessThan(tris(full.outline.geometry));
  });

  it("skipping one seat only removes that seat", () => {
    const g = buildGraybox(LAYOUT, { skip: new Set(["win-1"]) });
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe(3 * 12);
  });
});
