import { render } from "preact";
import { clipBubbleText, type BubblePlace } from "./bubble";

/**
 * 头顶气泡的那一层（M3 批次 C）。DOM，和 HUD 一样盖在画布上（自己的根元素 #bubbles，在 #ui 下面一层：截图冻结时 HUD 隐藏、气泡留着）。
 *   setBubble(avatarId, text | null)  给一个角色挂上 / 换掉 / 拿掉气泡。文字按 clipBubbleText 截到 12 个全角字符。
 *   place(avatarId, where)            每帧（和截图冻结之后）由应用层调：把气泡的尖角摆到 placeBubble 算出的页面坐标上，或隐藏。
 *   state(avatarId)                   现在显示着什么、在哪（测试用）。
 * 文字由 Preact 渲染；位置直接写元素的 style（每帧都变，不走虚拟 DOM）。新挂上的气泡在第一次 place 之前是隐藏的。
 */
export type BubbleLayer = {
  setBubble(avatarId: string, text: string | null): void;
  place(avatarId: string, where: BubblePlace): void;
  ids(): string[];
  state(avatarId: string): { text: string; visible: boolean; x: number; y: number } | null;
  dispose(): void;
};

function Bubbles({ items }: { items: ReadonlyArray<readonly [string, string]> }) {
  return (
    <div class="bubbles">
      {items.map(([id, text]) => (
        <div class="bubble" key={id} data-bubble={id} data-testid={`bubble-${id}`}>
          {text}
        </div>
      ))}
    </div>
  );
}

export function mountBubbles(root: HTMLElement): BubbleLayer {
  const texts = new Map<string, string>();
  const places = new Map<string, BubblePlace>();
  const draw = () => render(<Bubbles items={[...texts]} />, root);
  const element = (id: string) => root.querySelector<HTMLElement>(`[data-bubble="${CSS.escape(id)}"]`);
  const apply = (id: string) => {
    const el = element(id);
    const p = places.get(id);
    if (!el) return;
    if (!p || !p.visible) {
      el.style.visibility = "hidden";
      return;
    }
    el.style.visibility = "visible";
    // 元素的左上角在 (0, 0)；平移到锚点，再让"底边中点下面的尖角"对准它（--bubble-tail 是尖角伸出底边的长度，见 style.css）
    el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, calc(-100% - var(--bubble-tail)))`;
  };
  draw();
  return {
    setBubble(id, text) {
      const shown = text === null ? "" : clipBubbleText(text);
      if (shown === "") {
        texts.delete(id);
        places.delete(id);
      } else {
        texts.set(id, shown);
      }
      draw();
      apply(id);
    },
    place(id, where) {
      if (!texts.has(id)) return;
      places.set(id, where);
      apply(id);
    },
    ids: () => [...texts.keys()],
    state(id) {
      const text = texts.get(id);
      if (text === undefined) return null;
      const p = places.get(id);
      return { text, visible: !!p?.visible, x: p?.x ?? 0, y: p?.y ?? 0 };
    },
    dispose() {
      render(null, root);
    },
  };
}
