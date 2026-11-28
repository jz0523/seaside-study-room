import { useEffect, useState } from "preact/hooks";
import { type Lang, intlLocale } from "../i18n/strings";
import { translator } from "./common";

/** 盖章留在屏幕上多久（真实时间，不随游戏时钟快进）。 */
export const STAMP_MS = 4800;

/**
 * 打卡的盖章（规格 3.5：屏幕角落一枚盖章动画，每天一次）。seq 每加 1 播一次：章从上方压下来、停一会儿、淡出。
 * "每天一次"由专注流程保证（同一天只加一次 seq）。
 */
export function Stamp({ lang, seq, nowMs }: { lang: Lang; seq: number; nowMs: number }) {
  const tr = translator(lang);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (seq === 0) {
      setShown(0); // 只有界面截图机位会把序号放回 0
      return;
    }
    setShown(seq);
    const id = setTimeout(() => setShown(0), STAMP_MS);
    return () => clearTimeout(id);
  }, [seq]);
  if (!shown) return null;
  // 简体 / 繁体 / 日文 "11/26"；韩文 "11월 26일"（数字月份的 "11. 26." 在章里不像日期）；英文 "Nov 26"
  const month = lang === "en" || lang === "ko" ? "short" : "numeric";
  const date = new Intl.DateTimeFormat(intlLocale(lang, "en-US"), { month, day: "numeric" }).format(nowMs);
  return (
    <div class="stamp" data-testid="stamp" role="status">
      <div class={`stamp-seal ${lang}`}>
        <span class="stamp-text">{tr("stamp")}</span>
        <span class="stamp-date">{date}</span>
      </div>
      <div class="stamp-sub">{tr("stampSub")}</div>
    </div>
  );
}
