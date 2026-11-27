import { render } from "preact";
import { type Lang } from "../i18n/strings";
import { press, translator, useAutoFocus } from "./common";
import { EntryMark } from "./EntryScreen";
import "./fonts.css";
import "./style.css";

/**
 * WebGL 不可用时的说明页（规格 11；M5 批次 C）：画风和进入画面一样（同一张奶油色卡片、同一个小标志），
 * 写清楚为什么打不开、怎么办，再给一个"刷新"按钮。3D 场景完全不建。
 */
export function WebglNotice({ lang, onReload }: { lang: Lang; onReload(): void }) {
  const tr = translator(lang);
  const ref = useAutoFocus<HTMLButtonElement>();
  return (
    <div class="hud">
      <div class="entry webgl-notice" data-testid="webgl-notice" role="alert">
        <div class="entry-card">
          <EntryMark />
          <h1>{tr("title")}</h1>
          <h2>{tr("webglTitle")}</h2>
          <p class="webgl-body">{tr("webglBody")}</p>
          <button ref={ref} class="btn primary big" data-testid="webgl-reload" onClick={press(onReload)}>
            {tr("webglReload")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function mountWebglNotice(root: HTMLElement, lang: Lang): void {
  render(<WebglNotice lang={lang} onReload={() => location.reload()} />, root);
}

export function unmountWebglNotice(root: HTMLElement): void {
  render(null, root);
}
