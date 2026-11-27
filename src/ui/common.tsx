import { type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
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

// ── Esc 的栈（M4 批次 D）：主页、便利贴面板、面板里的"确定删除？"各自登记一个"关掉我"的函数；后登记的在上面。
// main.ts 的 Esc 先交给专注流程（卡片 / 完成询问 / "还在吗"），没有的话调 escapeTop()：关最上面的那一个。
const escStack: Array<{ fn: () => void }> = [];

/** 关掉最上层登记过的东西；什么都没登记时返回 false。 */
export function escapeTop(): boolean {
  const top = escStack[escStack.length - 1];
  if (!top) return false;
  top.fn();
  return true;
}

/** 挂载期间（active 为真时）登记一个 Esc 处理函数。 */
export function useEscape(fn: () => void, active = true) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!active) return;
    const entry = { fn: () => latest.current() };
    escStack.push(entry);
    return () => {
      const i = escStack.indexOf(entry);
      if (i >= 0) escStack.splice(i, 1);
    };
  }, [active]);
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 大面板（主页、便利贴面板）：背后压暗的遮罩（点遮罩 = 关闭）、奶油色的面板、右上角的关闭按钮。
 * 打开时焦点进面板（initialFocus 指定的元素，没有就是面板本身）；Tab / Shift+Tab 在面板里循环，不会跑到画布或面板外面去；
 * Esc 关闭（经 useEscape 的栈）。关闭之后焦点回到画布由 main.ts 负责。
 */
export function Sheet({ children, label, testid, onClose, closeLabel, initialFocus, class: cls = "" }: { children: ComponentChildren; label: string; testid: string; onClose(): void; closeLabel: string; initialFocus?: { current: HTMLElement | null }; class?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useEffect(() => {
    (initialFocus?.current ?? panel.current)?.focus({ preventScroll: true });
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div class="backdrop" data-testid="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} class={`panel sheet ${cls}`} role="dialog" aria-modal="true" aria-label={label} data-testid={testid} tabIndex={-1} onKeyDown={onKeyDown}>
        <button class="sheet-close" data-testid={`${testid}-close`} aria-label={closeLabel} title={closeLabel} onClick={onClose}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
        {children}
      </div>
    </div>
  );
}

/** 两步确认的删除（M4 批次 D）：先点"删除"，原地换成"确定？[删除][取消]"；Esc = 取消。 */
export function ConfirmDelete({ label, ask, confirm, cancel, onConfirm, testid }: { label: string; ask: string; confirm: string; cancel: string; onConfirm(): void; testid: string }) {
  const [asking, setAsking] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  useEscape(() => setAsking(false), asking);
  useEffect(() => {
    if (asking) yes.current?.focus({ preventScroll: true });
  }, [asking]);
  if (!asking)
    return (
      <button class="link-btn danger" data-testid={testid} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <span class="confirm" role="group" aria-label={ask}>
      <span class="confirm-ask">{ask}</span>
      <button ref={yes} class="link-btn danger strong" data-testid={`${testid}-yes`} onClick={onConfirm}>
        {confirm}
      </button>
      <button class="link-btn" data-testid={`${testid}-no`} onClick={() => setAsking(false)}>
        {cancel}
      </button>
    </span>
  );
}
