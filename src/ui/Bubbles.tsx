import { render } from "preact";
import { BUBBLE, clipBubbleText, type BubblePlace } from "./bubble";

/**
 * 头顶气泡的那一层（M3 批次 C）。DOM，和 HUD 一样盖在画布上（自己的根元素 #bubbles，在 #ui 下面一层：截图冻结时 HUD 隐藏、气泡留着）。
 *   setBubble(avatarId, text | null, title?)  给一个角色挂上 / 换掉 / 拿掉气泡。文字按 clipBubbleText 截到 12 个全角字符。
 *                                     title（M4）：气泡第一行的小字（规格 3.2 的"名字"），同样截到 12 个全角字符；不给就只有一行。
 *   place(avatarId, where, dx)        每帧（和截图冻结之后）由应用层调：把气泡的尖角摆到 placeBubble 算出的页面坐标上，或隐藏。
 *                                     dx（M5 批次 B，去重叠的水平推回）：气泡本身相对尖角往右挪多少像素，尖角留在原处（CSS 变量 --tail-dx 让小尖角在气泡里偏开）。
 *   state(avatarId)                   现在显示着什么、在哪（测试用）。
 * 文字由 Preact 渲染；位置直接写元素的 style（每帧都变，不走虚拟 DOM）。新挂上的气泡在第一次 place 之前是隐藏的。
 */
export type BubbleLayer = {
  /** max：这一个气泡一行最多多宽（全角字符数；不给 = BUBBLE.maxChars；状态行用 bubbleMax(lang)：英文 16，其余四种语言 12）。 */
  setBubble(avatarId: string, text: string | null, title?: string | null, max?: number): void;
  place(avatarId: string, where: BubblePlace, dx?: number): void;
  ids(): string[];
  /** x / y 是尖角的位置；dx 是气泡本身相对尖角水平挪了多少。 */
  state(avatarId: string): { text: string; title: string | null; visible: boolean; x: number; y: number; dx: number } | null;
  /** 气泡本身的宽、高（CSS 像素，不含尖角；M4 批次 D 的去重叠用）。文字变了才重新量一次（setBubble 里），每帧读的是缓存的同一个对象。没有气泡 = null。 */
  size(avatarId: string): { w: number; h: number } | null;
  dispose(): void;
};

type Item = { text: string; title: string | null };

function Bubbles({ items }: { items: ReadonlyArray<readonly [string, Item]> }) {
  return (
    <div class="bubbles">
      {items.map(([id, it]) => (
        <div class="bubble" key={id} data-bubble={id} data-testid={`bubble-${id}`}>
          {it.title && <span class="bubble-name">{it.title}</span>}
          {it.text}
        </div>
      ))}
    </div>
  );
}

export function mountBubbles(root: HTMLElement): BubbleLayer {
  const texts = new Map<string, Item>();
  const places = new Map<string, BubblePlace & { dx: number }>();
  const draw = () => render(<Bubbles items={[...texts]} />, root);
  // 元素按 id 缓存（每帧摆位置时不再查 DOM）；每次重画后清空
  const els = new Map<string, HTMLElement | null>();
  const element = (id: string) => {
    let el = els.get(id);
    if (el === undefined || (el && !el.isConnected)) {
      el = root.querySelector<HTMLElement>(`[data-bubble="${CSS.escape(id)}"]`);
      els.set(id, el);
    }
    return el;
  };
  /** 上一次写进 DOM 的位置（没变就不再写：NPC 的气泡每帧都摆，坐着不动的人不必每帧改 style）。 */
  const written = new Map<string, BubblePlace & { dx: number }>();
  const apply = (id: string) => {
    const el = element(id);
    const p = places.get(id);
    if (!el) return;
    let w = written.get(id);
    if (!w) {
      w = { visible: false, x: NaN, y: NaN, dx: NaN };
      written.set(id, w);
      el.style.visibility = "hidden";
    }
    if (!p || !p.visible) {
      if (w.visible) el.style.visibility = "hidden";
      w.visible = false;
      return;
    }
    if (w.visible && w.x === p.x && w.y === p.y && w.dx === p.dx) return;
    w.visible = true;
    w.x = p.x;
    w.y = p.y;
    if (w.dx !== p.dx) el.style.setProperty("--tail-dx", `${-p.dx}px`);
    w.dx = p.dx;
    el.style.visibility = "visible";
    // 元素的左上角在 (0, 0)；平移到锚点，再让"底边中点下面的尖角"对准它（--bubble-tail 是尖角伸出底边的长度，见 style.css）；
    // 推回画面里时气泡再挪 dx，尖角在气泡里反着偏 dx（--tail-dx），还是指着锚点
    el.style.transform = `translate(${p.x + p.dx}px, ${p.y}px) translate(-50%, calc(-100% - var(--bubble-tail)))`;
  };
  const sizes = new Map<string, { w: number; h: number }>();
  draw();
  return {
    setBubble(id, text, title = null, max = BUBBLE.maxChars) {
      const shown = text === null ? "" : clipBubbleText(text, max);
      written.delete(id); // 重画之后元素可能是新的
      els.clear();
      if (shown === "") {
        texts.delete(id);
        places.delete(id);
        sizes.delete(id);
      } else {
        texts.set(id, { text: shown, title: title ? clipBubbleText(title, max) || null : null });
      }
      draw();
      apply(id);
      const el = shown === "" ? null : element(id);
      if (el) {
        const s = sizes.get(id) ?? { w: 0, h: 0 };
        s.w = el.offsetWidth;
        s.h = el.offsetHeight;
        sizes.set(id, s);
      }
    },
    size: (id) => sizes.get(id) ?? null,
    place(id, where, dx = 0) {
      if (!texts.has(id)) return;
      // 拷值存下（调用方每帧复用同一个对象）
      const p = places.get(id);
      if (p) {
        p.visible = where.visible;
        p.x = where.x;
        p.y = where.y;
        p.dx = dx;
      } else places.set(id, { visible: where.visible, x: where.x, y: where.y, dx });
      apply(id);
    },
    ids: () => [...texts.keys()],
    state(id) {
      const it = texts.get(id);
      if (it === undefined) return null;
      const p = places.get(id);
      return { text: it.text, title: it.title, visible: !!p?.visible, x: p?.x ?? 0, y: p?.y ?? 0, dx: p?.dx ?? 0 };
    },
    dispose() {
      render(null, root);
    },
  };
}
