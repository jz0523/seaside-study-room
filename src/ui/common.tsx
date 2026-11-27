import { type ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { type Lang, t, type StringKey } from "../i18n/strings";

/** 当前语言的取词函数。 */
export const translator = (lang: Lang) => (key: StringKey) => t(lang, key);

/** 点完按钮立刻失焦，否则之后按空格 / 回车会再次触发这个按钮。 */
export const press = (fn: () => void) => (e: MouseEvent) => {
  (e.currentTarget as HTMLElement).blur();
  fn();
};

/**
 * 盖在 3D 画面上的面板：背后一层轻微压暗的遮罩（拦住所有点击，画布收不到），中间一张奶油色的卡片。
 * 键盘由 main.ts 挡（Input.blocked）；Esc 关最上层的面板也在 main.ts（交给专注流程的 escape）。
 */
export function Modal({ children, label, testid }: { children: ComponentChildren; label: string; testid: string }) {
  return (
    <div class="backdrop" data-testid="backdrop">
      <div class="panel" role="dialog" aria-modal="true" aria-label={label} data-testid={testid}>
        {children}
      </div>
    </div>
  );
}

/** 挂载时把焦点给这个按钮（面板里的默认按钮）。 */
export function useAutoFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}
