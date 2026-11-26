import { describe, expect, it } from "vitest";
import { FRAME_COST, FRAME_SYNCS, PICK_GRID, frameSync, largestIndices, measurePickCost, median, p95, pickGridPoints, spread, trimmedMean, type PickCell } from "./cost";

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
    expect(PICK_GRID.batches % 2).toBe(1); // 首轮取中位数，奇数批：中位数是真实的一批，不是两批的平均
    // 复测取"去掉最慢 1 批的均值"：只扔一批（一次停顿坏掉的正好是一批；扔得越多越接近中位数，对间歇变慢越宽），剩下的批够多
    expect(PICK_GRID.recheckDrop).toBe(1);
    expect(PICK_GRID.recheckBatches - PICK_GRID.recheckDrop).toBeGreaterThanOrEqual(8);
  });
});

describe("trimmedMean (the reading of a re-measured cell)", () => {
  it("the mean of what is left after dropping the largest values; does not reorder its input", () => {
    const v = [5, 1, 3, 9];
    expect(trimmedMean(v, 1)).toBe(3);
    expect(v).toEqual([5, 1, 3, 9]);
    expect(trimmedMean(v, 0)).toBe(4.5);
    expect(trimmedMean(v, 2)).toBe(2);
    expect(trimmedMean([2, 2, 2], 1)).toBe(2);
  });
  it("dropping everything (or a nonsense count) is an error, not a 0 that would pass a '≤ limit' check", () => {
    expect(() => trimmedMean([1, 2], 2)).toThrow(/leaves nothing/);
    expect(() => trimmedMean([], 0)).toThrow(/leaves nothing/);
    expect(() => trimmedMean([1, 2], -1)).toThrow(/non-negative integer/);
    expect(() => trimmedMean([1, 2], 0.5)).toThrow(/non-negative integer/);
  });
  it("unlike the median, it sees a slowdown that hits fewer than half of the batches", () => {
    const batches = [0.15, 0.15, 1.65, 0.15, 1.65, 0.15, 1.65, 0.15, 0.15]; // 9 批里 3 批是慢的
    expect(median(batches)).toBe(0.15);
    expect(trimmedMean(batches, 1)).toBeCloseTo((2 * 1.65 + 6 * 0.15) / 8, 12); // 0.525
    expect(trimmedMean(batches, 1)).toBeGreaterThan(0.5);
  });
});

describe("measurePickCost (the whole of __pickCost, on a fake clock)", () => {
  const CELLS = pickGridPoints({ left: 0, top: 0, width: 1280, height: 720 });
  const at = (col: number, row: number) => row * PICK_GRID.cols + col;
  /** 假时钟：每次拾取把时间往前拨 costOf(格子下标, 这一格的第几次拾取) 毫秒。 */
  function run(costOf: (cell: number, nth: number) => number) {
    let t = 0;
    const picks = new Array<number>(CELLS.length).fill(0);
    const index = new Map<PickCell, number>(CELLS.map((c, i) => [c, i]));
    const pick = (c: PickCell) => {
      const i = index.get(c)!;
      t += costOf(i, picks[i]!);
      picks[i]!++;
    };
    return { cost: measurePickCost(CELLS, pick, () => t), picks };
  }
  const FIRST = PICK_GRID.batches * PICK_GRID.picks; // 首轮每格 30 次
  const AGAIN = PICK_GRID.recheckBatches * PICK_GRID.picks; // 复测每格 90 次
  /** 确定性的伪随机数（测试里不用 Math.random）。 */
  const rng = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };

  it("reports the grid it measured and how many picks went into a cell", () => {
    const { cost, picks } = run(() => 0.1);
    expect(cost).toMatchObject({ cols: 16, rows: 9, picksPerCell: 30, recheckCells: 8, recheckPicks: 90 });
    expect(picks.filter((n) => n === FIRST)).toHaveLength(144 - 8);
    expect(picks.filter((n) => n === FIRST + AGAIN)).toHaveLength(8);
    expect(cost.meanMs).toBeCloseTo(0.1, 12);
    expect(cost.maxMs).toBeCloseTo(0.1, 12);
  });
  it("maxMs is the most expensive cell, not the p95: one expensive cell out of 144 is what the gate must see", () => {
    // 4 格贵（不到 144 的 5 %，p95 看不见它们），其中一格最贵
    const price = new Map([[at(14, 7), 0.4], [at(15, 7), 0.4], [at(14, 8), 0.4], [at(15, 8), 0.7]]);
    const { cost } = run((i) => price.get(i) ?? 0.1);
    expect(cost.maxMs).toBeCloseTo(0.7, 12);
    expect(cost.maxAt).toEqual({ col: 15, row: 8 });
    expect(cost.p95Ms).toBeCloseTo(0.1, 12);
    expect(cost.meanMs).toBeCloseTo((140 * 0.1 + 3 * 0.4 + 0.7) / 144, 12);
  });
  it("re-measures the cells that read highest in the first pass, and only those", () => {
    const dear = [at(0, 0), at(3, 1), at(5, 2), at(7, 3), at(9, 4), at(11, 5), at(13, 6), at(15, 7)];
    const { picks } = run((i) => (dear.includes(i) ? 0.3 : 0.1));
    picks.forEach((n, i) => expect(n, `cell ${i}`).toBe(dear.includes(i) ? FIRST + AGAIN : FIRST));
  });
  it("first pass: a single stall spoils one batch of three and the median ignores it", () => {
    const { cost, picks } = run((i, nth) => (i === at(4, 4) && nth === 12 ? 50 : 0.1));
    expect(cost.maxMs).toBeCloseTo(0.1, 12);
    expect(picks[at(4, 4)]).toBe(FIRST); // 没有因为那一下被排进复测
  });
  it("re-measurement: a single stall spoils one batch of nine and that batch is the one dropped", () => {
    const cell = at(8, 4);
    const { cost } = run((i, nth) => (i !== cell ? 0.1 : nth === FIRST + 45 ? 50 : 0.3));
    expect(cost.maxAt).toEqual({ col: 8, row: 4 });
    expect(cost.maxMs).toBeCloseTo(0.3, 12);
  });
  it("a steady slowdown reads as what it is", () => {
    const { cost } = run((i) => (i === at(2, 6) ? 0.15 + 0.45 : 0.15));
    expect(cost.maxMs).toBeCloseTo(0.6, 12);
    expect(cost.maxAt).toEqual({ col: 2, row: 6 });
  });
  it("an intermittent slowdown on single picks (40 % of them wait 1.5 ms longer) reads close to its mean, well above 0.5 ms", () => {
    // 审查的变异：9 批的中位数时门报 0.31 / 0.44 ms。这里每次拾取独立地以 40 % 的概率变慢
    const cell = at(15, 8);
    for (let seed = 1; seed <= 200; seed++) {
      const rand = rng(seed);
      const { cost } = run((i) => (i === cell ? 0.15 + (rand() < 0.4 ? 1.5 : 0) : 0.15));
      expect(cost.maxAt, `seed ${seed}`).toEqual({ col: 15, row: 8 });
      expect(cost.maxMs, `seed ${seed}`).toBeGreaterThan(0.5);
      expect(cost.maxMs, `seed ${seed}`).toBeLessThan(0.15 + 1.5); // 也不会报成"每次都慢"
    }
  });
  it("a slowdown in bursts that fills 4 batches of the 9 is seen (the median of the 9 would report the fast value)", () => {
    // 这一格本身略贵（0.2 ms，排得进复测）；复测的第 2、3、6、7 批整批变慢
    const cell = at(6, 2);
    const slowBatch = new Set([2, 3, 6, 7]);
    const { cost } = run((i, nth) => (i !== cell ? 0.1 : 0.2 + (nth >= FIRST && slowBatch.has(Math.floor((nth - FIRST) / PICK_GRID.picks)) ? 1.5 : 0)));
    expect(cost.maxAt).toEqual({ col: 6, row: 2 });
    expect(cost.maxMs).toBeCloseTo((3 * 1.7 + 5 * 0.2) / 8, 12); // 0.7625：坏掉 4 批，算进去 3 批
    expect(median([1.7, 1.7, 1.7, 1.7, 0.2, 0.2, 0.2, 0.2, 0.2])).toBe(0.2);
  });
  it("known limits (kept as assertions so that a change to the statistic has to revisit them)", () => {
    // 1. 9 批里只坏 1 批：和一次停顿分不开，被扔掉
    const a = at(6, 2);
    const one = run((i, nth) => (i !== a ? 0.1 : 0.2 + (nth >= FIRST && Math.floor((nth - FIRST) / PICK_GRID.picks) === 4 ? 1.5 : 0)));
    expect(one.cost.maxMs).toBeCloseTo(0.2, 12);
    // 2. 首轮 3 批里只坏 1 批、这一格平时又不比别的格子贵：首轮的中位数看不出来，排不进复测（另有 8 格略贵的占着名额），后面再慢也没人量
    const b = at(9, 5);
    const dear = new Set([at(0, 0), at(3, 1), at(5, 2), at(7, 3), at(9, 4), at(11, 6), at(13, 7), at(15, 8)]);
    const missed = run((i, nth) => (i === b && (nth < PICK_GRID.picks || nth >= FIRST) ? 1.6 : dear.has(i) ? 0.2 : 0.1));
    expect(missed.picks[b]).toBe(FIRST);
    expect(missed.cost.maxMs).toBeCloseTo(0.2, 12);
  });
  it("no cells is an error", () => {
    expect(() => measurePickCost([], () => {}, () => 0)).toThrow(/no cells/);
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
