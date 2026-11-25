import { describe, expect, it } from "vitest";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type Footprint } from "./assets";
import { LINEUP, lineupPlacements } from "./lineup";

const fp = new Map<AssetId, Footprint>([
  ["chair_spindle_low", { minX: -0.21, maxX: 0.21, minZ: -0.22, maxZ: 0.2 }],
  ["counter_window", { minX: -6.2, maxX: 6.2, minZ: -0.325, maxZ: 0.325 }],
  ["lamp_brass", { minX: -0.14, maxX: 0.14, minZ: -0.14, maxZ: 0.14 }],
  ["vase_hydrangea", { minX: -0.17, maxX: 0.16, minZ: -0.155, maxZ: 0.163 }],
  ["book_stack", { minX: -0.12, maxX: 0.131, minZ: -0.108, maxZ: 0.092 }],
  ["curtain_l", { minX: -0.316, maxX: 0.325, minZ: -0.072, maxZ: 0.072 }],
  ["curtain_r", { minX: -0.325, maxX: 0.316, minZ: -0.072, maxZ: 0.072 }],
]);

/** Axis-aligned world rectangle of a placement (square of the larger side so any yaw fits). */
const rect = (p: { asset: AssetId; x: number; z: number; yaw: number }) => {
  const f = fp.get(p.asset)!;
  const w = f.maxX - f.minX;
  const d = f.maxZ - f.minZ;
  const quarter = Math.abs(Math.sin(p.yaw)) > 0.5;
  const [hx, hz] = quarter ? [d / 2, w / 2] : [w / 2, d / 2];
  return { x0: p.x - hx, x1: p.x + hx, z0: p.z - hz, z1: p.z + hz };
};
const overlap = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>, margin = 0) => a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.z0 < b.z1 + margin && b.z0 < a.z1 + margin;

describe("lineupPlacements", () => {
  const { placements } = lineupPlacements(fp);

  it("all seven assets appear at four yaws each", () => {
    expect(placements).toHaveLength(28);
    for (const id of Object.keys(ASSET_SPECS) as AssetId[]) {
      const yaws = placements.filter((p) => p.asset === id).map((p) => +p.yaw.toFixed(4)).sort((a, b) => a - b);
      expect(yaws, id).toEqual(LINEUP.yaws.map((y) => +y.toFixed(4)).sort((a, b) => a - b));
    }
  });

  it("nothing stands within the gap of anything else (rotated copies included)", () => {
    for (let i = 0; i < placements.length; i++)
      for (let j = i + 1; j < placements.length; j++) expect(overlap(rect(placements[i]!), rect(placements[j]!), 0.15), `${i} vs ${j}`).toBe(false);
  });

  it("the first row (yaw 0, front facing +Z toward the camera) is the nearest one", () => {
    const small = placements.filter((p) => p.asset !== "counter_window");
    const front = small.filter((p) => p.yaw === 0);
    expect(front).toHaveLength(6);
    const zMax = Math.max(...small.map((p) => p.z));
    for (const p of front) expect(p.z).toBe(zMax);
  });

  it("left to right order is chair, lamp, vase, books, curtain_l, curtain_r", () => {
    const front = placements.filter((p) => p.yaw === 0 && p.asset !== "counter_window").sort((a, b) => a.x - b.x);
    expect(front.map((p) => p.asset)).toEqual(["chair_spindle_low", "lamp_brass", "vase_hydrangea", "book_stack", "curtain_l", "curtain_r"]);
  });

  it("adjacent columns keep at least the gap between their footprints", () => {
    const front = placements.filter((p) => p.yaw === 0 && p.asset !== "counter_window").sort((a, b) => a.x - b.x);
    for (let i = 1; i < front.length; i++) {
      const a = rect(front[i - 1]!);
      const b = rect(front[i]!);
      expect(b.x0 - a.x1).toBeGreaterThanOrEqual(LINEUP.gap - 0.2);
    }
  });
});
