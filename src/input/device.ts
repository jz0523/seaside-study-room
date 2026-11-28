/**
 * 设备判断（2026-11-28 手机与平板适配）：只按能力判断，不看 UA。
 *   touch = 主要的指针是"粗"的（`(pointer: coarse)`：手指）。触屏笔记本的主要指针仍是鼠标 / 触控板（fine），所以还是桌面的那一套；
 *           在那种机器上用手指点画面时，触屏手势照样生效（Input 按每个事件的 pointerType 分流），只是不换默认值、不显示摇杆。
 *   URL 参数 ?touch=1 / ?touch=0 强制打开 / 关掉（调试；截图和端到端测试用真的设备模拟，不靠它）。
 * touch 决定：触屏操作（摇杆、触屏版的操作提示）和手机的默认值（整体限帧 30 fps、画质从"中"起步、像素比封顶更低、阴影贴图小一档）。
 * 布局（横竖屏、小屏）不看它：style.css 按视口尺寸和方向（media query），平板横屏接近桌面布局。
 */
export type MediaQuery = (query: string) => boolean;

export function detectTouch(media: MediaQuery, param: string | null = null): boolean {
  if (param === "1") return true;
  if (param === "0") return false;
  return media("(pointer: coarse)");
}

/** 浏览器里的判断（main.ts 启动时调一次）。 */
export function isTouchDevice(params: URLSearchParams): boolean {
  const media: MediaQuery = (q) => {
    try {
      return typeof window.matchMedia === "function" && window.matchMedia(q).matches;
    } catch {
      return false;
    }
  };
  return detectTouch(media, params.get("touch"));
}
