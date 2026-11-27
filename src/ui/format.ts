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

/**
 * 时长的写法（M4 批次 D 的主页统计、日历提示、完成记录）：不到 1 小时 `{m} 分钟`；整小时 `{h} 小时`；其余 `{h} 小时 {m} 分`。
 * 分钟向下取整（不到 1 分钟写 0 分钟）。模板由调用方按语言给（i18n 的 durM / durH / durHM）。
 */
export function durationText(seconds: number, tpl: { m: string; h: string; hm: string }): string {
  const total = Math.max(0, Math.floor((Number.isFinite(seconds) ? seconds : 0) / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return fill(tpl.m, { m });
  return m === 0 ? fill(tpl.h, { h }) : fill(tpl.hm, { h, m });
}

/**
 * 头像按钮里的那个字（界面 critic 第 1 轮）：中文名取第一个字，英文名取第一个单词的首字母、大写。
 * 名字是空白 → ""（按钮显示小人剪影）。传进来的是已经按语言显示的名字（game/names.ts 的 displayName）。
 */
export function nameInitial(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return (Array.from(first)[0] ?? "").toUpperCase();
}
