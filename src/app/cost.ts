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
 * 然后复测：读数最高的 recheck 格各重新量 recheckBatches 批，用新的中位数替换原读数。144 个带噪声的读数里取最大值，报出来的往往是"哪一格刚好被打扰了"
 * 而不是"哪一格最贵"——实测（2026-11-25）不复测时同一页连量 8 次，最大值 0.29–0.45 ms、每次落在不同的格子上；复测后 0.28–0.30 ms、落在同样的两三格上。
 * 真贵的格子复测之后仍然贵，所以这不是放宽。
 */
export const PICK_GRID = { cols: 16, rows: 9, batches: 3, picks: 10, recheck: 8, recheckBatches: 9 } as const;

/** 读数最大的 n 个的下标，从大到小（一样大时下标小的在前）。 */
export function largestIndices(values: readonly number[], n: number): number[] {
  return values
    .map((v, i) => [v, i] as const)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .slice(0, Math.max(0, n))
    .map((x) => x[1]);
}

/** 网格各格中心的页面坐标（CSS 像素），按行从上到下、每行从左到右。 */
export function pickGridPoints(rect: { left: number; top: number; width: number; height: number }, cols: number = PICK_GRID.cols, rows: number = PICK_GRID.rows): Array<{ col: number; row: number; x: number; y: number }> {
  const out: Array<{ col: number; row: number; x: number; y: number }> = [];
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
