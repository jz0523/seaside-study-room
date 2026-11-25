import { describe, expect, it } from "vitest";
import { FRAME_COST, FRAME_SYNCS, PICK_GRID, frameSync, largestIndices, median, p95, pickGridPoints, spread } from "./cost";

describe("frameSync", () => {
  it("accepts the two known timer end points", () => {
    expect(FRAME_SYNCS).toEqual(["readPixels", "finish"]);
    expect(frameSync("readPixels")).toBe("readPixels");
    expect(frameSync("finish")).toBe("finish");
  });
  it("throws on anything else instead of silently measuring with readPixels", () => {
    for (const bad of ["bogus", "", "Finish", "readpixels", undefined, null, 1]) expect(() => frameSync(bad), String(bad)).toThrow(/unknown sync/);
    expect(() => frameSync("bogus")).toThrow(/"bogus".*"readPixels" or "finish"/);
  });
  it("the default waits for the GPU (readPixels) and keeps more frames than it throws away", () => {
    // 灯光门另有一条在真浏览器里量的检查（默认方式的读数必须明显高于同页 gl.finish() 的读数）；这里只锁住默认值本身
    expect(FRAME_COST.sync).toBe("readPixels");
    expect(FRAME_COST.frames).toBeGreaterThan(FRAME_COST.warmup + 50);
  });
});

describe("pickGridPoints", () => {
  const rect = { left: 10, top: 20, width: 1600, height: 900 };
  it("16 x 9 cell centres over the whole canvas, row by row", () => {
    const pts = pickGridPoints(rect);
    expect(pts).toHaveLength(PICK_GRID.cols * PICK_GRID.rows);
    expect(PICK_GRID.cols * PICK_GRID.rows).toBe(144);
    expect(pts[0]).toEqual({ col: 0, row: 0, x: 10 + 50, y: 20 + 50 });
    expect(pts[1]).toEqual({ col: 1, row: 0, x: 10 + 150, y: 20 + 50 });
    expect(pts[16]).toEqual({ col: 0, row: 1, x: 10 + 50, y: 20 + 150 });
    expect(pts[143]).toEqual({ col: 15, row: 8, x: 10 + 1550, y: 20 + 850 });
  });
  it("every point is inside the canvas and no two cells share a point", () => {
    const pts = pickGridPoints(rect);
    for (const p of pts) {
      expect(p.x).toBeGreaterThan(rect.left);
      expect(p.x).toBeLessThan(rect.left + rect.width);
      expect(p.y).toBeGreaterThan(rect.top);
      expect(p.y).toBeLessThan(rect.top + rect.height);
    }
    expect(new Set(pts.map((p) => `${p.x},${p.y}`)).size).toBe(pts.length);
  });
  it("the grid is more than the single centre point the first version measured", () => {
    // 16 列是偶数：画面正中落在中间一行两格的交界上，最近的两个格心各离它半格（40 px）
    const pts = pickGridPoints({ left: 0, top: 0, width: 1280, height: 720 });
    expect(pts.some((p) => p.x === 640 && p.y === 360)).toBe(false);
    expect(Math.min(...pts.map((p) => Math.hypot(p.x - 640, p.y - 360)))).toBeCloseTo(40, 9);
    expect(pts.filter((p) => p.y === 360).map((p) => p.x)).toEqual(Array.from({ length: 16 }, (_, i) => 40 + 80 * i));
  });
});

describe("largestIndices (which cells __pickCost measures again)", () => {
  it("the n largest values, largest first; equal values keep their order", () => {
    expect(largestIndices([0.2, 0.5, 0.1, 0.5, 0.3], 3)).toEqual([1, 3, 4]);
    expect(largestIndices([3, 1, 2], 5)).toEqual([0, 2, 1]);
    expect(largestIndices([3, 1, 2], 0)).toEqual([]);
    expect(largestIndices([], 4)).toEqual([]);
  });
  it("the recheck covers a real share of the grid and uses more batches than the first pass", () => {
    expect(PICK_GRID.recheck).toBeGreaterThanOrEqual(4);
    expect(PICK_GRID.recheck).toBeLessThan(PICK_GRID.cols * PICK_GRID.rows);
    expect(PICK_GRID.recheckBatches).toBeGreaterThan(PICK_GRID.batches);
    expect(PICK_GRID.batches % 2).toBe(1); // 奇数批：中位数是真实的一批，不是两批的平均
    expect(PICK_GRID.recheckBatches % 2).toBe(1);
  });
});

describe("median / p95 / spread", () => {
  it("median: middle value, or the mean of the two middle values; does not reorder its input", () => {
    const v = [5, 1, 3];
    expect(median(v)).toBe(3);
    expect(v).toEqual([5, 1, 3]);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
  });
  it("p95: nearest rank", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(p95(hundred)).toBe(95);
    expect(p95([3, 1, 2])).toBe(3);
    expect(p95(Array.from({ length: 144 }, (_, i) => i))).toBe(136); // ⌈0.95 × 144⌉ = 137 → 第 137 个
  });
  it("spread: mean, p95, max and where the max is (the first one on a tie)", () => {
    expect(spread([1, 4, 2, 4, 1])).toEqual({ mean: 2.4, p95: 4, max: 4, maxIndex: 1 });
  });
  it("an empty list is an error, not a 0 that would pass a '≤ limit' check", () => {
    expect(() => median([])).toThrow();
    expect(() => p95([])).toThrow();
    expect(() => spread([])).toThrow();
  });
});
