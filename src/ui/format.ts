/** 界面上的时间与文字格式（纯函数）。 */

/** 计时器的写法：不到 1 小时 `m:ss`（"1:20" = 1 分 20 秒），1 小时以上 `h:mm:ss`。负数按 0。 */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** 把文案里的 `{name}` 换成 vars 里的值（没有的保持原样）。 */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** 整分钟数（向下取整，至少 1）：完成询问里"这段专注了 26 分钟"用。 */
export const wholeMinutes = (seconds: number): number => Math.max(1, Math.floor(Math.max(0, seconds) / 60));
