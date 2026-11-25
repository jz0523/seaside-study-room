import { DIMS } from "../layout";
import type { Layout } from "../layout";
import type { V3 } from "../camera/math";

/** 方位角从 +z（南，朝海）向 +x（东）量；晴朗上午，太阳在东南偏南。 */
export const SUN = { azimuthDeg: 25, elevationDeg: 32 } as const;

/** 从场景指向太阳的单位向量。 */
export function sunDir(): V3 {
  const az = (SUN.azimuthDeg * Math.PI) / 180;
  const el = (SUN.elevationDeg * Math.PI) / 180;
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: Math.cos(az) * Math.cos(el) };
}

/** 建筑外壳（墙体含门窗洞、天花板板）在 p 点是否为实体。 */
export function shellSolidAt(layout: Layout, p: V3): boolean {
  const half = DIMS.wallThickness / 2;
  for (const w of layout.walls) {
    const along = w.axis === "x" ? p.x : p.z;
    const across = w.axis === "x" ? p.z : p.x;
    if (Math.abs(across - w.at) > half || along < w.from || along > w.to || p.y > w.height) continue;
    const inOpening = w.openings.some((o) => along > o.from && along < o.to && p.y > o.sill && p.y < o.head);
    if (!inOpening) return true;
  }
  for (const r of layout.rooms) {
    if (r.ceiling === null) continue;
    if (p.y >= r.ceiling && p.y <= r.ceiling + DIMS.ceilingSlab && p.x >= r.rect.x0 && p.x <= r.rect.x1 && p.z >= r.rect.z0 && p.z <= r.rect.z1) return true;
  }
  return false;
}

/** 只考虑建筑外壳（墙、门窗、天花板）时，p 点是否被阳光直射。沿射线每 1 cm 采样一次，阴影边缘处精确到约 1 cm。用于摆探针和测试，不用于渲染。 */
export function sunlit(layout: Layout, p: V3): boolean {
  const d = sunDir();
  for (let s = 0.08; ; s += 0.01) {
    const q = { x: p.x + d.x * s, y: p.y + d.y * s, z: p.z + d.z * s };
    if (q.y > 4.2) return true;
    if (shellSolidAt(layout, q)) return false;
  }
}
