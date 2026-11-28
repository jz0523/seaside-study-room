import { type Lang } from "../i18n/strings";
import { clockText } from "./format";

/**
 * 头顶的文字气泡（M3 批次 C；规格 3.2）：位置和文字的纯函数。气泡本身是 DOM（ui/Bubbles.tsx），不进 WebGL。
 *   lift         气泡的尖角指着角色头顶上方这么高的世界点（米）。
 *   maxDistance  离镜头超过这么远就不显示（米；规格 3.2 是 15 m——M3 实现时写成了 12，M4 批次 B 改回规格）。
 *   maxChars     文字最多这么多个"全角字符"的宽度（一个汉字 / 全角符号算 1，半角的字母数字算 0.5），超出的截掉、末尾换成省略号。
 */
export const BUBBLE = { lift: 0.25, maxDistance: 15, maxChars: 12, maxCharsEn: 16 } as const;

/**
 * 一行最多多宽（全角字符数）：中文 12；英文 16（界面 critic 第 1 轮：英文的专注内容在 12 里只剩 7 个全角 = 14 个字母，
 * "Coding assig…"、"Interview p…" 全被截断。16 = 状态行里内容能放下约 22 个字母；中文版不变宽）。
 * 繁体、日文、韩文和简体同一套（12）：汉字、假名、谚文都是全角，宽度按 charWidth 算。
 */
export const bubbleMax = (lang: Lang): number => (lang === "en" ? BUBBLE.maxCharsEn : BUBBLE.maxChars);

/** 一串文字有多宽（全角字符数，见 charWidth）。 */
export const textWidth = (text: string): number => Array.from(text).reduce((w, ch) => w + charWidth(ch), 0);

/**
 * 专注时气泡的状态行（规格 3.2）：`🎯 线性代数 · 1:20`；没写内容时 `🎯 专注中 · 1:20`（label = "专注中"）。
 * 太长时只截内容，不截时间：整行宽度不超过 maxChars（clipBubbleText 就不会再动它）。
 */
export function focusLine(task: string | null, elapsedMs: number, label: string, max: number = BUBBLE.maxChars): string {
  const head = "🎯 ";
  const tail = ` · ${clockText(elapsedMs)}`;
  const room = max - textWidth(head) - textWidth(tail);
  const body = (task ?? "").replace(/\s+/g, " ").trim() || label;
  return head + (room >= 1 ? clipBubbleText(body, Math.max(1, room)) : "…") + tail;
}

/** 休息时的状态行：`☕ 休息中`。 */
export const restLine = (label: string): string => `☕ ${label}`;

type V3 = { x: number; y: number; z: number };
export type BubblePlace = { visible: boolean; x: number; y: number };
export type Viewport = { left: number; top: number; width: number; height: number };

/** 一个字符占多宽：东亚的全角字符（汉字、假名、谚文、全角标点和符号、表情）算 1，其余算 0.5。 */
export function charWidth(ch: string): number {
  const c = ch.codePointAt(0)!;
  const wide = (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x1f000;
  return wide ? 1 : 0.5;
}

/** 气泡里实际显示的文字：去掉首尾空白、换行变空格；宽度超过 max 个全角字符时截到 max − 1 再加 "…"。 */
export function clipBubbleText(text: string, max: number = BUBBLE.maxChars): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  let width = 0;
  for (const ch of chars) width += charWidth(ch);
  if (width <= max) return chars.join("");
  let out = "";
  let w = 0;
  for (const ch of chars) {
    if (w + charWidth(ch) > max - 1) break;
    out += ch;
    w += charWidth(ch);
  }
  return out + "…";
}

/**
 * 气泡的尖角落在页面上的哪个点（CSS 像素）。anchor = 世界里的锚点（角色头顶上方 BUBBLE.lift）；viewProjection = 相机的
 * projectionMatrix × matrixWorldInverse（列主序的 16 个数，three.js 的 Matrix4.elements）；eye = 相机的位置；viewport = 画布在页面上的矩形。
 * 不显示的情况：锚点在镜头背后（裁剪坐标 w ≤ 0）、离镜头超过 maxDistance、投影落在画面外一圈以外（|NDC| > 1.1）。
 * 同样的输入给出同样的输出：截图冻结之后气泡的位置是确定的。
 */
export function placeBubble(anchor: V3, viewProjection: ArrayLike<number>, eye: V3, viewport: Viewport, maxDistance: number = BUBBLE.maxDistance, out?: BubblePlace): BubblePlace {
  const m = viewProjection;
  const { x, y, z } = anchor;
  const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  // out：每帧调用时传一个复用的对象，不分配（M4 批次 C：NPC 的气泡每帧都摆）
  const r = out ?? { visible: false, x: 0, y: 0 };
  r.visible = false;
  r.x = 0;
  r.y = 0;
  if (!(cw > 1e-6)) return r;
  if (Math.hypot(x - eye.x, y - eye.y, z - eye.z) > maxDistance) return r;
  const nx = cx / cw;
  const ny = cy / cw;
  if (Math.abs(nx) > 1.1 || Math.abs(ny) > 1.1) return r;
  // 四舍五入到 0.1 像素：位置只由相机和锚点决定，不带浮点尾数的抖动
  r.visible = true;
  r.x = round1(viewport.left + (nx * 0.5 + 0.5) * viewport.width);
  r.y = round1(viewport.top + (-ny * 0.5 + 0.5) * viewport.height);
  return r;
}
const round1 = (v: number) => Math.round(v * 10) / 10;
