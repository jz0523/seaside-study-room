/**
 * 点"进入"的那一下（规格 3.1 第 1 条）。浏览器只在用户手势里允许开始播放声音：M5 的混音器在这里登记，
 * 在 runEnterHooks 里创建 AudioContext、开始加载（main.ts 登记 audio/mixer.ts 的 start）。?enter=1 的自动进入不是手势：混音器等第一次点击 / 按键。
 */
const hooks = new Set<() => void>();

/** 登记一个"进入时"要做的事；返回取消登记的函数。 */
export function onEnter(fn: () => void): () => void {
  hooks.add(fn);
  return () => {
    hooks.delete(fn);
  };
}

/** 进入画面的按钮（以及 ?enter=1 的自动进入）调用。某个登记者抛错不影响其他的，也不影响进入。 */
export function runEnterHooks(): void {
  for (const fn of [...hooks]) {
    try {
      fn();
    } catch {
      // 音频解锁失败：静默（规格 11）
    }
  }
}
