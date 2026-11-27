/** 可复现的随机数（mulberry32）：同一个种子总是同一串 [0, 1) 的数。玩法里所有"随机"都接收一个 `() => number`。 */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** [0, n) 的随机整数（random 返回越界的值时也夹在范围里）。 */
export const randomInt = (random: () => number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(random() * n)));

/** 洗牌出一份新数组（Fisher–Yates）。 */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(random, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
