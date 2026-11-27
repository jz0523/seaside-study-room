import { type Lang } from "../i18n/strings";
import { Modal, press, translator, useAutoFocus } from "./common";
import { fill, wholeMinutes } from "./format";

/** 点"休息"后、这段写了内容时："完成了吗？"（规格 3.1 第 5 条、6.2）。默认按钮是"完成了"。 */
export function DoneAsk({ lang, text, seconds, onAnswer }: { lang: Lang; text: string; seconds: number; onAnswer(done: boolean): void }) {
  const tr = translator(lang);
  const yes = useAutoFocus<HTMLButtonElement>();
  return (
    <Modal label={tr("doneTitle")} testid="done-ask">
      <h2>{tr("doneTitle")}</h2>
      <p class="ask-task">
        <span aria-hidden="true">🎯</span> {text}
      </p>
      {seconds > 0 && <p class="sub">{fill(tr("doneSpent"), { n: wholeMinutes(seconds) })}</p>}
      <div class="actions">
        <button class="btn ghost" data-testid="done-no" onClick={press(() => onAnswer(false))}>
          {tr("doneNo")}
        </button>
        <button ref={yes} class="btn primary" data-testid="done-yes" onClick={press(() => onAnswer(true))}>
          {tr("doneYes")}
        </button>
      </div>
    </Modal>
  );
}
