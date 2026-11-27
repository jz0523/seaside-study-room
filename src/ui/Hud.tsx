import { type ComponentChildren } from "preact";
import { type Lang, type StringKey } from "../i18n/strings";
import { type CamMode } from "../camera/rig";
import { press, translator } from "./common";

/** 视角按钮（右上角）。专注时和面板打开时不显示。 */
export function ViewButton({ lang, mode, onToggle }: { lang: Lang; mode: CamMode; onToggle(): void }) {
  return (
    <button class="btn view" data-testid="view" onClick={press(onToggle)}>
      {translator(lang)(mode === "third" ? "viewFirst" : "viewThird")} (V)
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
