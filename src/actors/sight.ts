/**
 * 头顶气泡的遮挡粗判（M4 批次 C；规格 3.2 / 计划 C4"被墙挡住的不显示"）。纯函数，不依赖 three.js。
 *
 * 做法：在平面图上从镜头到角色连一条线段，和每一面全高的墙（高 ≥ FULL_WALL）求交；交点落在墙的实心段上 = 被挡住。
 * 墙上的门洞和窗洞都算"看得穿"（图书馆和休息室之间的门洞、中墙上朝露台的窗、休息室南面整面落地玻璃）。矮栏杆不挡。
 * 不看高度（气泡在头顶，窗台以上都看得到）、不看家具（书架、柜台不挡气泡）：只回答"中间有没有一堵墙"。
 * 比"按房间判断"更省事也更准：同一个房间里永远看得到，隔着门洞 / 窗看得到的那部分照样显示，其余隐藏。
 */
import { type Vec2, type Wall } from "../layout";

/** 高于这个的墙才挡视线（栏杆 0.6 m 不挡）。 */
export const FULL_WALL = 2;

/** 线段 a → b 是不是穿过了某面墙的实心部分。 */
export function wallBetween(walls: readonly Wall[], a: Vec2, b: Vec2): boolean {
  for (const w of walls) {
    if (w.height < FULL_WALL) continue;
    // 沿墙方向的坐标 u、垂直于墙的坐标 v
    const va = w.axis === "x" ? a.z : a.x;
    const vb = w.axis === "x" ? b.z : b.x;
    if ((va - w.at) * (vb - w.at) >= 0) continue; // 没有跨过这面墙所在的线
    const ua = w.axis === "x" ? a.x : a.z;
    const ub = w.axis === "x" ? b.x : b.z;
    const u = ua + ((w.at - va) / (vb - va)) * (ub - ua);
    if (u < w.from || u > w.to) continue;
    let open = false;
    for (const o of w.openings) {
      if (u >= o.from && u <= o.to) {
        open = true;
        break;
      }
    }
    if (!open) return true;
  }
  return false;
}
