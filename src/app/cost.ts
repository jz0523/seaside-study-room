/**
 * 代价钩子（hooks.ts 的 __frameCost / __pickCost）用的常量和纯函数。放在这里是为了能在 node 里单测；钩子本身要 WebGL，由 tools/gate.mjs 在真浏览器里验。
 */

/** __frameCost 的计时终点。"readPixels" 等 GPU 把这一帧画完；"finish"（gl.finish()）在 Chrome 里不等，只留着给灯光门做对照。 */
export const FRAME_SYNCS = ["readPixels", "finish"] as const;
export type FrameSync = (typeof FRAME_SYNCS)[number];

/** __frameCost 的默认取值：连续渲染 frames 帧，丢掉前 warmup 帧（着色器编译、缓冲区上传、上一帧没画完的排队）。 */
export const FRAME_COST = { frames: 90, warmup: 10, sync: "readPixels" } as const satisfies { frames: number; warmup: number; sync: FrameSync };

/** 不认识的 sync 值直接抛错：悄悄按某个默认方式去量，读数会被当成另一种量法的读数。 */
export function frameSync(sync: unknown): FrameSync {
  if (typeof sync === "string" && (FRAME_SYNCS as readonly string[]).includes(sync)) return sync as FrameSync;
  throw new Error(`__frameCost: unknown sync ${JSON.stringify(sync)} (expected ${FRAME_SYNCS.map((s) => `"${s}"`).join(" or ")})`);
}

/**
 * __pickCost 的取样：把画面分成 cols × rows 格，每格中心量 batches 批、每批连续 picks 次拾取，取各批"每次拾取毫秒数"的中位数作为这一格的读数
 * （一次垃圾回收或调度停顿只会坏掉一批）。画面中心一个点比最坏的格子低约一半，所以量整张网格。
 * 然后复测：首轮读数最高的 recheck 格各重新量 recheckBatches 批，去掉最慢的 recheckDrop 批，用剩下各批的均值替换原读数（trimmedMean）。
 *
 * 为什么复测：144 个带噪声的读数里取最大值，报出来的往往是"哪一格刚好被打扰了"而不是"哪一格最贵"——实测（2026-11-25，带负载）不复测时
 * 同一页连量 8 次，最大值 0.29–0.45 ms、每次落在不同的格子上；复测后落在同样的两三格上。
 *
 * 为什么是"去掉最慢 1 批的均值"而不是中位数（Task 1b 用的是 9 批的中位数）：中位数只要有一半以上的批是快的就报快的那个值，
 * 对间歇性变慢是放宽——审查做过：让一格 40 % 的拾取各多等 1.5 ms（那一格的均值约 0.75 ms），门报 0.31 / 0.44 ms，放过了。
 * 均值把每一批都算进去；只扔掉最慢的一批，是因为一次停顿（垃圾回收、调度）坏掉的正好是一批。
 *
 * 这个统计量挡得住的（上限 0.5 ms，格子本身 0.15–0.25 ms）：
 *   - 稳定变慢：每次拾取都多 d，读数就多 d。
 *   - 落在单次拾取上的间歇变慢（每次拾取以概率 p 多等 d）：读数约为 本底 + p × d，再略低一点（最慢的一批被扔掉了）。
 *     实测（一格、p = 40 %、d = 1.5 ms）：门 4 次都不过，8 个读数 0.53–0.71 ms。
 *   - 成段的变慢（一段比一批长，一批 = 10 次拾取 ≈ 2 ms）：9 批里坏掉 k 批，算进读数的是 k − 1 批，k ≥ 2 才看得见。
 *     只是多数时候挡得住——实测（一格、连续 40 次慢 1.5 ms 再 60 次不慢）：门 6 次里 5 次不过，12 个读数只有 6 个超过 0.5 ms。
 * 挡不住的：
 *   - 9 批里只坏掉 1 批的东西（按批算占空比约 11 % 以下）：和一次偶发停顿分不开，被当成停顿扔掉；
 *   - 首轮没排进前 recheck 名的格子：首轮每格只有 batches 批、取中位数，3 批里只坏 1 批的成段变慢在首轮读数里看不出来，
 *     也就不会被复测（落在单次拾取上的那种每批都带着它，漏不掉）；
 *   - 均值本来就在上限以下的变慢（p × d 小于余量）。
 * 逐次读数和量的条件在 tools/gate.json 的 changelog。
 */
export const PICK_GRID = { cols: 16, rows: 9, batches: 3, picks: 10, recheck: 8, recheckBatches: 9, recheckDrop: 1 } as const;
export type PickGrid = { cols: number; rows: number; batches: number; picks: number; recheck: number; recheckBatches: number; recheckDrop: number };

/** 去掉最大的 drop 个之后的均值（不改动传入的数组）。drop 必须小于个数。 */
export function trimmedMean(values: readonly number[], drop: number): number {
  if (!Number.isInteger(drop) || drop < 0) throw new Error(`trimmedMean: drop must be a non-negative integer, got ${drop}`);
  if (values.length <= drop) throw new Error(`trimmedMean: ${values.length} value(s) with ${drop} dropped leaves nothing`);
  const kept = [...values].sort((a, b) => a - b).slice(0, values.length - drop);
  return kept.reduce((a, b) => a + b, 0) / kept.length;
}

export type PickCell = { col: number; row: number; x: number; y: number };
export type PickCost = { meanMs: number; p95Ms: number; maxMs: number; maxAt: { col: number; row: number }; cols: number; rows: number; picksPerCell: number; recheckCells: number; recheckPicks: number };

/**
 * __pickCost 的全部算法（钩子只提供"做一次拾取"和时钟）：首轮每格 batches 批取中位数 → 读数最高的 recheck 格各复测 recheckBatches 批、
 * 去掉最慢 recheckDrop 批取均值 → 汇总。maxMs 是全部格子里最贵那一格的读数（灯光门的 pickCostMaxMs 判的就是它，不是 p95），maxAt 是那一格。
 * pick(cell) 做一次拾取；now() 返回毫秒。放在这里是为了在 node 里用假时钟单测（cost.test.ts）。
 */
export function measurePickCost(cells: readonly PickCell[], pick: (cell: PickCell) => void, now: () => number, grid: PickGrid = PICK_GRID): PickCost {
  if (cells.length === 0) throw new Error("measurePickCost: no cells");
  /** 一批：连续 picks 次拾取，返回每次拾取的毫秒数。 */
  const batch = (c: PickCell): number => {
    const t0 = now();
    for (let i = 0; i < grid.picks; i++) pick(c);
    return (now() - t0) / grid.picks;
  };
  const batches = (c: PickCell, n: number): number[] => Array.from({ length: n }, () => batch(c));
  const perCell = cells.map((c) => median(batches(c, grid.batches)));
  const again = largestIndices(perCell, grid.recheck);
  for (const i of again) perCell[i] = trimmedMean(batches(cells[i]!, grid.recheckBatches), grid.recheckDrop);
  const s = spread(perCell);
  const worst = cells[s.maxIndex]!;
  return {
    meanMs: s.mean,
    p95Ms: s.p95,
    maxMs: s.max,
    maxAt: { col: worst.col, row: worst.row },
    cols: grid.cols,
    rows: grid.rows,
    picksPerCell: grid.batches * grid.picks,
    recheckCells: again.length,
    recheckPicks: grid.recheckBatches * grid.picks,
  };
}

/** 读数最大的 n 个的下标，从大到小（一样大时下标小的在前）。 */
export function largestIndices(values: readonly number[], n: number): number[] {
  return values
    .map((v, i) => [v, i] as const)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .slice(0, Math.max(0, n))
    .map((x) => x[1]);
}

/** 网格各格中心的页面坐标（CSS 像素），按行从上到下、每行从左到右。 */
export function pickGridPoints(rect: { left: number; top: number; width: number; height: number }, cols: number = PICK_GRID.cols, rows: number = PICK_GRID.rows): PickCell[] {
  const out: PickCell[] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) out.push({ col, row, x: rect.left + ((col + 0.5) / cols) * rect.width, y: rect.top + ((row + 0.5) / rows) * rect.height });
  return out;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("median: no values");
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** 第 95 百分位（最近秩：排好序后第 ⌈0.95 n⌉ 个）。 */
export function p95(values: readonly number[]): number {
  if (values.length === 0) throw new Error("p95: no values");
  const s = [...values].sort((a, b) => a - b);
  return s[Math.ceil(s.length * 0.95) - 1]!;
}

/** 一组读数的均值 / 第 95 百分位 / 最大值，以及最大值是第几个。 */
export function spread(values: readonly number[]): { mean: number; p95: number; max: number; maxIndex: number } {
  if (values.length === 0) throw new Error("spread: no values");
  let sum = 0;
  let maxIndex = 0;
  values.forEach((v, i) => {
    sum += v;
    if (v > values[maxIndex]!) maxIndex = i;
  });
  return { mean: sum / values.length, p95: p95(values), max: values[maxIndex]!, maxIndex };
}
