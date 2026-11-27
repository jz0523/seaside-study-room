import { type JSX } from "preact";
import { type Accessory } from "../avatar/looks";

/**
 * 主页换装里的小图标（M4 批次 D）：6 款发型、3 件配饰。线条用 currentColor，头发 / 脸的填色由 style.css 的 .ic-hair / .ic-face 定。
 * 图标只是"一眼认得出是哪款"，不追求和模型一模一样。顺序和 avatar/looks.ts 的 HAIR_STYLES 一致。
 */
const FACE = <circle class="ic-face" cx="12" cy="13.5" r="5.6" />;
const CAP = <path class="ic-hair" d="M6.2 13 C5.6 7.4 8.4 4.6 12 4.6 C15.6 4.6 18.4 7.4 17.8 13 C16.6 10.4 14.6 9.4 12 9.2 C9.4 9.4 7.4 10.4 6.2 13 Z" />;

const HAIR_ICONS = [
  // 短发
  <>
    {FACE}
    {CAP}
  </>,
  // 波波头：两侧垂到下巴
  <>
    <path class="ic-hair" d="M5.2 18.2 C4.4 9.6 7.6 4.6 12 4.6 C16.4 4.6 19.6 9.6 18.8 18.2 L16.6 18.2 C16.8 13 15 10 12 9.6 C9 10 7.2 13 7.4 18.2 Z" />
    {FACE}
    {CAP}
  </>,
  // 双马尾
  <>
    <circle class="ic-hair" cx="4.6" cy="14.6" r="2.6" />
    <circle class="ic-hair" cx="19.4" cy="14.6" r="2.6" />
    {FACE}
    {CAP}
  </>,
  // 马尾：脑后翘出一束
  <>
    <path class="ic-hair" d="M15.4 6 C20.4 4.6 22 9.6 19.4 15 C19 11.4 17.8 9.2 16 8.4 Z" />
    {FACE}
    {CAP}
  </>,
  // 卷发：一圈小卷
  <>
    {FACE}
    <g class="ic-hair">
      <circle cx="6.6" cy="10.6" r="2.3" />
      <circle cx="8.4" cy="7.2" r="2.4" />
      <circle cx="12" cy="5.8" r="2.5" />
      <circle cx="15.6" cy="7.2" r="2.4" />
      <circle cx="17.4" cy="10.6" r="2.3" />
    </g>
  </>,
  // 长发：垂过肩
  <>
    <path class="ic-hair" d="M4.4 22 C3.4 10.4 7 4.6 12 4.6 C17 4.6 20.6 10.4 19.6 22 L16.4 22 C17 14 15 10 12 9.6 C9 10 7 14 7.6 22 Z" />
    {FACE}
    {CAP}
  </>,
];

export function HairIcon({ style }: { style: number }) {
  return (
    <svg class="ic" viewBox="0 0 24 24" aria-hidden="true">
      {HAIR_ICONS[style] ?? HAIR_ICONS[0]}
    </svg>
  );
}

const ACC_ICONS: Record<Accessory, JSX.Element> = {
  glasses: (
    <g class="ic-line">
      <circle cx="7.4" cy="13" r="3.4" />
      <circle cx="16.6" cy="13" r="3.4" />
      <path d="M10.8 12.6 C11.6 11.8 12.4 11.8 13.2 12.6 M4 12 L2.6 10.6 M20 12 L21.4 10.6" />
    </g>
  ),
  headphones: (
    <>
      <path class="ic-line" d="M5 14 C5 7.6 8 4.6 12 4.6 C16 4.6 19 7.6 19 14" />
      <rect class="ic-cup" x="3.2" y="12.6" width="4" height="6.4" rx="1.8" />
      <rect class="ic-cup" x="16.8" y="12.6" width="4" height="6.4" rx="1.8" />
    </>
  ),
  beanie: (
    <>
      <circle class="ic-cup" cx="12" cy="4.4" r="2" />
      <path class="ic-knit" d="M5 15 C5 8.6 8 6 12 6 C16 6 19 8.6 19 15 Z" />
      <rect class="ic-band" x="4.2" y="14" width="15.6" height="4" rx="1.6" />
    </>
  ),
};

export function AccIcon({ acc }: { acc: Accessory }) {
  return (
    <svg class="ic" viewBox="0 0 24 24" aria-hidden="true">
      {ACC_ICONS[acc]}
    </svg>
  );
}

/** 左上角头像按钮里的小人剪影（名字的第一个字放不下或是空白时用）。 */
export function PersonIcon() {
  return (
    <svg class="ic" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8.6" r="4" />
      <path d="M4.6 20.4 C5.4 15.6 8.4 13.6 12 13.6 C15.6 13.6 18.6 15.6 19.4 20.4 Z" />
    </svg>
  );
}
