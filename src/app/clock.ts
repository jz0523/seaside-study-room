/**
 * 游戏时钟（毫秒时间戳）。玩法里所有用到"现在"的地方（计时、打卡、番茄钟、"还在吗"、占座到期、心跳）都从这里取，
 * 不直接读 Date.now()：端到端测试通过钩子把它往前拨（快进 25 分钟验证打卡），界面截图机位把它冻住。
 * src/game/ 不读它——时间由调用方传进去。
 */
export type Clock = { now(): number };

let offset = 0;
let frozenAt: number | null = null;

export const clock = {
  now: (): number => frozenAt ?? Date.now() + offset,
  /** 往前拨（ms 可以是负数）。冻住时拨的是冻住的那个时刻。 */
  advance(ms: number): void {
    if (!Number.isFinite(ms)) return;
    if (frozenAt !== null) frozenAt += ms;
    else offset += ms;
  },
  /** 让"现在"等于 ms（之后照常走）。 */
  set(ms: number): void {
    if (!Number.isFinite(ms)) return;
    if (frozenAt !== null) frozenAt = ms;
    else offset = ms - Date.now();
  },
  /** 停在 at（缺省 = 现在）。 */
  freeze(at?: number): void {
    frozenAt = at ?? clock.now();
  },
};
