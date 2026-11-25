/** 截图和测量时环境动画（云、海）冻结在这个时刻（秒）。它是构图的一部分：改它等于改所有截图。 */
export const STILL_T = 12;
/** 随时间变化的环境内容。t 是环境时间（秒），由主循环累计；截图时固定为 STILL_T。 */
export type Animated = { update(t: number): void };
