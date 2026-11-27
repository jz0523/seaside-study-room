import { type Lang } from "../i18n/strings";
import { press, translator, useAutoFocus } from "./common";

/**
 * 进入画面（规格 3.1 第 1 条）：标题、一句话、两个 GLB（家具、角色）的加载进度条；加载完换成"进入"按钮。
 * 点"进入"之后才能操作（M5 的音频在这一下解锁，见 app/enter.ts）。?enter=1 跳过这一屏（截图和端到端测试用）。
 */
export function EntryScreen({ lang, ready, progress, onEnter }: { lang: Lang; ready: boolean; progress: number; onEnter(): void }) {
  const tr = translator(lang);
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return (
    <div class="entry" data-testid="entry">
      <div class="entry-card">
        <EntryMark />
        <h1>{tr("title")}</h1>
        <p class="tagline">{tr("tagline")}</p>
        {ready ? <EnterButton label={tr("enter")} onEnter={onEnter} /> : (
          <div class="progress" data-testid="loading" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div class="bar">
              <i style={{ width: `${pct}%` }} />
            </div>
            <span>
              {tr("loadingRoom")} {pct}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function EnterButton({ label, onEnter }: { label: string; onEnter(): void }) {
  const ref = useAutoFocus<HTMLButtonElement>();
  return (
    <button ref={ref} class="btn primary big" data-testid="enter" onClick={press(onEnter)}>
      {label}
    </button>
  );
}

/** 进入画面卡片顶上的小标志（太阳和两道浪）。WebGL 说明页（WebglNotice）也用它，两屏看起来是一家。 */
export function EntryMark() {
  return (
    <svg class="entry-mark" viewBox="0 0 64 40" aria-hidden="true">
      <circle cx="44" cy="14" r="9" class="sun" />
      <path d="M2 26 q7 -6 14 0 t14 0 t14 0 t14 0 t14 0" class="wave" />
      <path d="M2 34 q7 -6 14 0 t14 0 t14 0 t14 0 t14 0" class="wave soft" />
    </svg>
  );
}
