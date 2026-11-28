import { type ComponentChildren } from "preact";
import { type Lang, type StringKey } from "../i18n/strings";
import { type CamMode } from "../camera/rig";
import { press, translator } from "./common";
import { PersonIcon } from "./icons";
import { nameInitial } from "./format";
import { displayName } from "../game/names";

/** 视角按钮（右上角）。专注时和面板打开时不显示。 */
export function ViewButton({ lang, mode, onToggle, touch = false }: { lang: Lang; mode: CamMode; onToggle(): void; touch?: boolean }) {
  // 触屏没有键盘：不写快捷键 (V)
  return (
    <button class="btn view" data-testid="view" onClick={press(onToggle)}>
      {translator(lang)(mode === "third" ? "viewFirst" : "viewThird")}
      {touch ? "" : " (V)"}
    </button>
  );
}

/** 坐在休息位上时的"起身"按钮。 */
export function StandButton({ lang, onStand }: { lang: Lang; onStand(): void }) {
  return (
    <button class="btn stand" data-testid="stand" onClick={press(onStand)}>
      {translator(lang)("stand")}
    </button>
  );
}

/**
 * 左上角自己的头像（M4 批次 D）：小圆形，里面是名字的第一个字（空白时是小人剪影）；点开我的主页。
 * name 是存档里的名字：按当前语言显示（displayName：生成的名字跟着语言换），中文取第一个字、英文取第一个单词的首字母大写（nameInitial）。
 */
export function AvatarButton({ lang, name, onOpen }: { lang: Lang; name: string; onOpen(): void }) {
  const first = nameInitial(displayName(name, lang));
  const label = translator(lang)("profileOpen");
  return (
    <button class="avatar-btn" data-testid="avatar-btn" aria-label={label} title={label} onClick={press(onOpen)}>
      {first ? <span class="avatar-initial">{first}</span> : <PersonIcon />}
    </button>
  );
}

/** 底部的操作提示条。 */
export function Hint({ lang, hint }: { lang: Lang; hint: StringKey }) {
  return (
    <div class="hint" data-testid="hint">
      {translator(lang)(hint)}
    </div>
  );
}

/** 屏幕底部正中的一列（回到座位、起身、提示），自上而下排开，不互相盖住。 */
export function Dock({ children }: { children: ComponentChildren }) {
  return <div class="dock">{children}</div>;
}
