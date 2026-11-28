import { useEffect, useRef, useState } from "preact/hooks";
import { type Lang } from "../i18n/strings";
import { TASK_TEXT_MAX } from "../game/save";
import { checkTaskText } from "../game/tasks";
import { graphemeCount, normalizeLine } from "../game/text";
import { Modal, press, translator } from "./common";

/**
 * "现在要专注什么？"（规格 3.1 第 3 条）：≤ 40 字的输入框（按用户看到的字符数，emoji 算 1），预填最近的进行中事项；
 * "开始"（回车）和"跳过"（Esc，由 main.ts 统一处理）。预填没改动时按钮写"继续"——回座的一键继续。
 * 输入框聚焦时 WASD / V 不动角色（Input 看事件目标是不是文本输入）。
 */
export function FocusCard({ lang, prefill, onStart, onSkip, touch = false }: { lang: Lang; prefill: string; onStart(text: string): void; onSkip(): void; touch?: boolean }) {
  const tr = translator(lang);
  const [text, setText] = useState(prefill);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);
  const check = checkTaskText(text);
  const count = graphemeCount(normalizeLine(text));
  const continuing = prefill !== "" && normalizeLine(text) === prefill;
  const submit = () => {
    if (check.ok) onStart(text);
  };
  return (
    <Modal label={tr("cardTitle")} testid="focus-card">
      <h2>{tr(prefill ? "cardTitleContinue" : "cardTitle")}</h2>
      <label class={`field${check.ok ? "" : " bad"}`}>
        <span class="field-icon" aria-hidden="true">
          🎯
        </span>
        <input
          ref={input}
          data-testid="focus-input"
          type="text"
          value={text}
          placeholder={tr("cardPlaceholder")}
          maxLength={TASK_TEXT_MAX * 4}
          autoComplete="off"
          spellcheck={false}
          onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <div class="field-meta">
        {/* 触屏没有 Esc：不写"回车开始 · Esc 跳过"（按钮就在下面） */}
        <span class={check.ok ? "" : "warn"}>{check.ok ? (touch ? "" : tr("cardKeys")) : tr("cardTooLong")}</span>
        <span class={`count${check.ok ? "" : " warn"}`} data-testid="focus-count">
          {count}/{TASK_TEXT_MAX}
        </span>
      </div>
      <div class="actions">
        <button class="btn ghost" data-testid="focus-skip" onClick={press(onSkip)}>
          {tr("cardSkip")}
        </button>
        <button class="btn primary" data-testid="focus-start" disabled={!check.ok} onClick={press(submit)}>
          {tr(continuing ? "cardContinue" : "cardStart")}
        </button>
      </div>
    </Modal>
  );
}
