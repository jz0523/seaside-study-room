import { type Lang } from "../i18n/strings";
import { translator } from "./common";

/**
 * 角落里的一行提示（左上角，计时器下面）：
 *   storageVolatile  存档存不下来（隐私模式、localStorage 不可用、写入失败；规格 7.3、11）；
 *   otherTab         另一个标签页（或同一个标签页里后来打开的那一页）写了存档（M5 批次 B）：这里的记录可能会被覆盖。
 */
export function StorageNotice({ lang, kind = "storageVolatile" }: { lang: Lang; kind?: "storageVolatile" | "otherTab" }) {
  return (
    <div class="notice" data-testid={kind === "otherTab" ? "other-tab-notice" : "storage-notice"} role="status">
      <span class="notice-dot" aria-hidden="true">
        !
      </span>
      {translator(lang)(kind)}
    </div>
  );
}
