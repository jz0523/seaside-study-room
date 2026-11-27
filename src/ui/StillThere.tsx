import { type Lang } from "../i18n/strings";
import { Modal, press, translator, useAutoFocus } from "./common";
import { clockText, fill } from "./format";

/** 连续专注 3 小时："还在吗？"，10 分钟倒计时（规格 3.4）。 */
export function StillThere({ lang, expireMs, nowMs, onHere }: { lang: Lang; expireMs: number; nowMs: number; onHere(): void }) {
  const tr = translator(lang);
  const yes = useAutoFocus<HTMLButtonElement>();
  return (
    <Modal label={tr("stillTitle")} testid="still-there">
      <h2>{tr("stillTitle")}</h2>
      <p class="sub">{tr("stillBody")}</p>
      <p class="countdown" data-testid="still-countdown">
        {fill(tr("stillCountdown"), { time: clockText(expireMs - nowMs) })}
      </p>
      <div class="actions center">
        <button ref={yes} class="btn primary" data-testid="still-yes" onClick={press(onHere)}>
          {tr("stillYes")}
        </button>
      </div>
    </Modal>
  );
}
