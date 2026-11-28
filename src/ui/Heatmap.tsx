import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type HeatDay } from "../game/checkin";
import { type Lang, intlLocale } from "../i18n/strings";
import { translator } from "./common";
import { durationText } from "./format";

/** 日期键 → 本地的 Date（只用来格式化月份、日期）。 */
export const dateOfKey = (key: string): Date => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
// 月份和日期：简体 zh-CN、繁体 zh-TW、日文 ja-JP、韩文 ko-KR（"11月" / "11월"），英文 en-GB（"Nov"）
const locale = (lang: Lang) => intlLocale(lang, "en-GB");
export const shortDate = (lang: Lang, key: string) => dateOfKey(key).toLocaleDateString(locale(lang), { month: "short", day: "numeric" });

/** 格子边长和间距（像素）：26 周 × 7 天。和 style.css 的 .hm-grid 一致。 */
const CELL = 14;
const GAP = 4;

/**
 * 学习日历（规格 3.6）：近 6 个月的热力图，一列一周（周一在上），5 档颜色从奶油到海青（style.css 的 --heat-0 … --heat-4）。
 * 悬停（或键盘聚焦）一格显示日期和时长。上面一行是月份（在每个月第一次出现的那一列写），左边是一、三、五。
 */
export function Heatmap({ lang, days }: { lang: Lang; days: readonly HeatDay[] }) {
  const tr = translator(lang);
  const [hover, setHover] = useState<HeatDay | null>(null);
  const weeks = days.length ? days[days.length - 1]!.week + 1 : 0;
  const months: Array<{ week: number; label: string }> = [];
  let lastMonth = -1;
  for (const d of days) {
    if (d.weekday !== 0 && d !== days[0]) continue;
    const m = dateOfKey(d.day).getMonth();
    if (m !== lastMonth) {
      // 第一列如果只剩一周不到就是上个月的尾巴：不写，免得和下一个月的字挤在一起
      if (!(months.length === 0 && dateOfKey(d.day).getDate() > 24)) months.push({ week: d.week, label: dateOfKey(d.day).toLocaleDateString(locale(lang), { month: "short" }) });
      lastMonth = m;
    }
  }
  const tpl = { m: tr("durM"), h: tr("durH"), hm: tr("durHM") };
  const step = CELL + GAP;
  // 窄屏（手机竖屏，2026-11-28）：日历比卡片宽时横向滚动（style.css），一打开就滚到最右边——最近的几周。放得下时 scrollLeft 本来就是 0
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth;
  }, [weeks]);
  return (
    <div ref={box} class="hm" data-testid="heatmap">
      <div class="hm-months" style={{ width: `${weeks * step}px` }}>
        {months.map((m) => (
          <span key={m.week} style={{ left: `${m.week * step}px` }}>
            {m.label}
          </span>
        ))}
      </div>
      <div class="hm-body">
        <div class="hm-days" aria-hidden="true">
          <span style={{ top: `${0 * step}px` }}>{tr("weekMon")}</span>
          <span style={{ top: `${2 * step}px` }}>{tr("weekWed")}</span>
          <span style={{ top: `${4 * step}px` }}>{tr("weekFri")}</span>
        </div>
        <div class="hm-grid" style={{ width: `${weeks * step - GAP}px` }} onPointerLeave={() => setHover(null)}>
          {days.map((d) => (
            <i
              key={d.day}
              class={`hm-cell l${d.level}`}
              data-day={d.day}
              data-level={d.level}
              style={{ left: `${d.week * step}px`, top: `${d.weekday * step}px` }}
              onPointerEnter={() => setHover(d)}
            />
          ))}
          {hover && (
            <div class={`hm-tip${hover.week > weeks - 6 ? " flip" : ""}`} data-testid="heatmap-tip" style={{ left: `${hover.week * step + CELL / 2}px`, top: `${hover.weekday * step}px` }}>
              <b>{shortDate(lang, hover.day)}</b>
              <span>{hover.seconds > 0 ? durationText(hover.seconds, tpl) : tr("calendarNone")}</span>
            </div>
          )}
        </div>
      </div>
      <div class="hm-legend">
        <span>{tr("calendarLess")}</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <i key={l} class={`hm-cell l${l}`} />
        ))}
        <span>{tr("calendarMore")}</span>
      </div>
    </div>
  );
}
