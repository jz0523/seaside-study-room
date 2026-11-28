/**
 * 虚拟摇杆的画（2026-11-28 手机与平板适配）：一个底盘（奶油色半透明、暖棕细边）和一个拇指（海青色）。自己的一层 #stick，
 * 在气泡上面、界面（#ui）下面，不拦截指针（触摸落在画布上，由 input/touch.ts 判断归不归摇杆）。
 * 不经过 Preact 和 store：手指每动一下就要挪一次，直接写 transform（没变就不写）。
 * 不在用时底盘停在摇杆区的左下角（stickRest），淡一点；按下时底盘浮到按下的位置，拇指跟着手指、离中心最多一个半径。
 */
import { type StickState } from "../input/touch";

export type JoystickView = {
  /** shown：现在有没有摇杆（坐着、专注、面板打开、截图隐藏界面时没有）；rest：不在用时底盘中心停在哪；active：手指按着时的状态。 */
  update(shown: boolean, rest: { x: number; y: number }, active: StickState | null): void;
  /** 测试用：底盘和拇指现在在页面上的位置。 */
  info(): { shown: boolean; active: boolean; base: { x: number; y: number }; thumb: { x: number; y: number } };
  dispose(): void;
};

export function createJoystick(root: HTMLElement): JoystickView {
  const base = document.createElement("div");
  base.className = "stick-base";
  base.dataset.testid = "stick";
  const thumb = document.createElement("div");
  thumb.className = "stick-thumb";
  base.append(thumb);
  root.append(base);
  let last = "";
  const st = { shown: false, active: false, base: { x: 0, y: 0 }, thumb: { x: 0, y: 0 } };
  return {
    update(shown, rest, active) {
      const bx = active ? active.cx : rest.x;
      const by = active ? active.cy : rest.y;
      const tx = active ? active.tx - active.cx : 0;
      const ty = active ? active.ty - active.cy : 0;
      const key = shown ? `${bx.toFixed(1)},${by.toFixed(1)},${tx.toFixed(1)},${ty.toFixed(1)},${active ? 1 : 0}` : "";
      st.shown = shown;
      st.active = shown && active !== null;
      st.base = { x: bx, y: by };
      st.thumb = { x: bx + tx, y: by + ty };
      if (key === last) return;
      last = key;
      base.classList.toggle("on", shown);
      base.classList.toggle("active", st.active);
      if (!shown) return;
      base.style.transform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px)`;
      thumb.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
    },
    info: () => ({ shown: st.shown, active: st.active, base: { ...st.base }, thumb: { ...st.thumb } }),
    dispose() {
      base.remove();
    },
  };
}
