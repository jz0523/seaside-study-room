import { type Lang } from "../i18n/strings";
import { press, translator } from "./common";
import { clockText, fill } from "./format";

/** 座位还保留着时的"回到座位"按钮（规格 3.1 第 8 条），旁边是剩余的保留时间。 */
export function ReturnSeat({ lang, untilMs, nowMs, onReturn }: { lang: Lang; untilMs: number; nowMs: number; onReturn(): void }) {
  const tr = translator(lang);
  return (
    <div class="return-seat">
      <button class="btn primary" data-testid="return-seat" onClick={press(onReturn)}>
        <span aria-hidden="true">↩</span> {tr("returnSeat")}
      </button>
      <span class="held" data-testid="return-held">
        {fill(tr("returnHeld"), { time: clockText(untilMs - nowMs) })}
      </span>
    </div>
  );
}
