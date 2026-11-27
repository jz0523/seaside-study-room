import { type Lang } from "../i18n/strings";
import { translator } from "./common";

/** 存档存不下来（隐私模式、localStorage 不可用、写入失败）时角落里的一行提示（规格 7.3、11）。 */
export function StorageNotice({ lang }: { lang: Lang }) {
  return (
    <div class="notice" data-testid="storage-notice" role="status">
      <span class="notice-dot" aria-hidden="true">
        !
      </span>
      {translator(lang)("storageVolatile")}
    </div>
  );
}
