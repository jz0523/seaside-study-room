import { useEffect, useState } from "preact/hooks";
import { type Lang } from "../i18n/strings";
import { type ToastKey } from "../app/focus";
import { translator } from "./common";

/** 提示停留多久（真实时间）。 */
export const TOAST_MS = 7000;
const ICON: Record<ToastKey, string> = { pomoBreak: "🍅", pomoBack: "🍅", afkEnded: "🌙", seatTaken: "🪑" };

/** 柔和的一条提示（番茄钟到点、"还在吗"超时）：屏幕上方淡入、停一会儿、淡出；不打断任何操作。seq 每加 1 显示一次。 */
export function Toast({ lang, seq, toastKey }: { lang: Lang; seq: number; toastKey: ToastKey | null }) {
  const tr = translator(lang);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (seq === 0) {
      setShown(0); // 只有界面截图机位会把序号放回 0
      return;
    }
    setShown(seq);
    const id = setTimeout(() => setShown(0), TOAST_MS);
    return () => clearTimeout(id);
  }, [seq]);
  if (!shown || !toastKey) return null;
  return (
    <div class="toast" data-testid="toast" data-key={toastKey} role="status">
      <span aria-hidden="true">{ICON[toastKey]}</span> {tr(toastKey)}
    </div>
  );
}
