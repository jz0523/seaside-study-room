/**
 * 用户输入的文字：按"用户看到的字符"（字素簇）数长度，emoji（含肤色、ZWJ 组合）算 1 个。
 * 有 Intl.Segmenter 时用它，没有时退回按码点数（组合 emoji 会多算，但普通汉字、字母和单个 emoji 都对）。
 */

type SegmenterLike = { segment(s: string): Iterable<{ segment: string }> };
const segmenter: SegmenterLike | null = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/** 拆成字素簇。 */
export function graphemes(s: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(s), (g) => g.segment);
  return Array.from(s);
}

/** 用户看到的字符数。 */
export const graphemeCount = (s: string): number => graphemes(s).length;

/** 截到最多 n 个字符（不会切开一个 emoji）。 */
export function truncateGraphemes(s: string, n: number): string {
  const g = graphemes(s);
  return g.length <= n ? s : g.slice(0, n).join("");
}

// 控制字符（保留换行和制表，它们另外处理）。
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** 单行文字（专注内容、名字）：去控制字符，所有空白（含换行）合成一个空格，去首尾空白。 */
export const normalizeLine = (s: string): string => s.replace(CONTROL, "").replace(/\s+/g, " ").trim();

/** 多行文字（便利贴）：去控制字符，统一换行，最多连续两个换行，去首尾空白。 */
export const normalizeMultiline = (s: string): string =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/\t/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
