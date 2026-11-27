import { type Lang } from "../i18n/strings";
import { press, translator } from "./common";
import { clockText } from "./format";

/** 专注时角落的小计时器（规格 3.1 第 4 条：`🎯 内容 · 1:20`）和"休息"按钮；其余界面这时都收起。 */
export function FocusHud({ lang, text, startMs, nowMs, onRest }: { lang: Lang; text: string | null; startMs: number; nowMs: number; onRest(): void }) {
  const tr = translator(lang);
  return (
    <div class="focus-hud" data-testid="focus-hud">
      <div class="fh-timer">
        <span class="fh-icon" aria-hidden="true">
          🎯
        </span>
        <span class={`fh-task${text ? "" : " idle"}`} data-testid="focus-task">
          {text ?? tr("focusing")}
        </span>
        <span class="fh-dot" aria-hidden="true">
          ·
        </span>
        <span class="fh-time" data-testid="focus-time">
          {clockText(nowMs - startMs)}
        </span>
      </div>
      <button class="btn rest" data-testid="rest" onClick={press(onRest)}>
        {tr("rest")}
      </button>
    </div>
  );
}
