import * as THREE from "three";
import { type Decor, type Layout, type Rect, type Seat } from "../layout";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type AssetLibrary } from "./assets";
import { buildStaticBatch, type StaticBatch } from "./batch";
import { type Placement } from "./placements";

/**
 * 占座道具（规格 3.1 第 6 条）：离开学习座位后，那个座位面前的桌面 / 窗台面上摆一本摊开的本子（book_open）和一只杯子（tea_cup）。
 *
 * 位置全部由座位（位置、朝向）和它面前那张桌子（布局里的障碍物矩形）推出，不写死坐标（seatPropsFor）：
 *   - 桌子 = 从座位沿朝向射出的射线在 REACH 以内最先进入的那张 table / counter（圆桌按内切圆算）；
 *   - 本子摆在桌沿往里 BOOK_IN 处，书脊朝着座位（yaw = 座位 yaw + π，和茶几上那本书的约定一样），杯子在本子旁边；
 *   - 候选位置按固定顺序试（本子居中 → 稍偏 → 更偏；杯子在右手边 → 左手边），取第一组"整个占地在桌面以内、
 *     不碰桌上已有的摆件（布局里 y 等于桌面高度、中心在桌面里的那些）、两件之间也不碰"的。
 *   - 阅读角的四把扶手椅围着一张 0.6 m 的小圆桌，中间还有一摞书：一本 0.34 m 宽的本子放不下（每把椅子面前只有约 0.18 m 的空当）。
 *     这时只把杯子放在桌上，本子摊在扶手椅的坐垫上（BOOK_ON_SEAT_LIFT 高出座面），表示"人走开了、书还在"。
 * 道具在屏幕上是一个单独的小批次（createSeatProps）：只有被保留着的座位才摆，集合变了就重建这一个小批次，不碰整个家具批次。
 */

/** 桌子离座位最远多少（沿朝向，m）。 */
export const PROP_REACH = 1.0;
/** 占地离桌沿至少多远（m）。 */
export const PROP_MARGIN = 0.02;
/** 占地离已有摆件、离另一件道具至少多远（m）。 */
export const PROP_GAP = 0.02;
const BOOK_IN = 0.17; // 本子中心离桌沿（沿朝向）
const CUP_IN = 0.1; // 杯子中心离桌沿
const BOOK_TILT = 0.08; // 本子相对"正对座位"略转一点，不那么死板
const BOOK_LATS = [0, 0.06, -0.06, 0.12, -0.12];
const CUP_FROM_BOOK = [0.27, -0.27, 0.31, -0.31];
const BOOK_ON_SEAT_LIFT = 0.015;
const SURFACE_KINDS = new Set(["table", "counter"]);
/** 圆桌（按内切圆算桌面）：阅读角的边桌。 */
const ROUND_TABLES = new Set(["side-table", "patio-table"]);

export type Surface = { id: string; rect: Rect; height: number; round: boolean };
export type SeatProps = { seatId: string; surface: Surface; book: Placement; cup: Placement; bookOnSeat: boolean };
type Box = { x0: number; z0: number; x1: number; z1: number };

const right = (yaw: number) => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });
const fwd = (yaw: number) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

/** 资产在 x–z 平面上的占地（宽 × 深），来自 ASSET_SPECS。 */
export function assetFootprint(asset: AssetId): [number, number] {
  const s = ASSET_SPECS[asset].size;
  return [s[0] ?? 0, s[2] ?? 0];
}

/** 摆好之后占地矩形的四个角（世界坐标）。 */
export function corners(asset: AssetId, x: number, z: number, yaw: number): Array<{ x: number; z: number }> {
  const [w, d] = assetFootprint(asset);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // 资产的局部 +X 转到世界 (cos, −sin)，局部 +Z 转到 (sin, cos)（three 的绕 Y 旋转）
  return [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([lx, lz]) => ({ x: x + lx! * c + lz! * s, z: z - lx! * s + lz! * c }));
}

export function boxOf(asset: AssetId, x: number, z: number, yaw: number): Box {
  const cs = corners(asset, x, z, yaw);
  return { x0: Math.min(...cs.map((p) => p.x)), x1: Math.max(...cs.map((p) => p.x)), z0: Math.min(...cs.map((p) => p.z)), z1: Math.max(...cs.map((p) => p.z)) };
}

const overlaps = (a: Box, b: Box, gap: number) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;

/** 一点是否在桌面上（离边 ≥ margin）。 */
export function onSurface(s: Surface, p: { x: number; z: number }, margin: number): boolean {
  const { x0, z0, x1, z1 } = s.rect;
  if (s.round) {
    const r = Math.min(x1 - x0, z1 - z0) / 2;
    return Math.hypot(p.x - (x0 + x1) / 2, p.z - (z0 + z1) / 2) <= r - margin;
  }
  return p.x >= x0 + margin && p.x <= x1 - margin && p.z >= z0 + margin && p.z <= z1 - margin;
}

/** 座位面前的桌子，以及射线进入桌面的距离。 */
export function surfaceInFront(seat: Seat, layout: Layout): { surface: Surface; enter: number } | null {
  const f = fwd(seat.yaw);
  let best: { surface: Surface; enter: number } | null = null;
  for (const o of layout.obstacles) {
    if (!SURFACE_KINDS.has(o.kind)) continue;
    const round = ROUND_TABLES.has(o.id);
    const { x0, z0, x1, z1 } = o.rect;
    let enter: number;
    if (round) {
      const cx = (x0 + x1) / 2 - seat.pos.x;
      const cz = (z0 + z1) / 2 - seat.pos.z;
      const r = Math.min(x1 - x0, z1 - z0) / 2;
      const along = cx * f.x + cz * f.z;
      const off2 = cx * cx + cz * cz - along * along;
      if (along <= 0 || off2 > r * r) continue;
      enter = along - Math.sqrt(r * r - off2);
    } else {
      let lo = -Infinity;
      let hi = Infinity;
      for (const [p, d, a, b] of [
        [seat.pos.x, f.x, x0, x1],
        [seat.pos.z, f.z, z0, z1],
      ] as const) {
        if (Math.abs(d) < 1e-9) {
          if (p < a || p > b) {
            lo = Infinity;
            break;
          }
          continue;
        }
        const t1 = (a - p) / d;
        const t2 = (b - p) / d;
        lo = Math.max(lo, Math.min(t1, t2));
        hi = Math.min(hi, Math.max(t1, t2));
      }
      if (!(hi >= lo) || lo <= 0) continue;
      enter = lo;
    }
    if (enter > PROP_REACH) continue;
    if (!best || enter < best.enter) best = { surface: { id: o.id, rect: o.rect, height: o.height, round }, enter };
  }
  return best;
}

/** 桌上已有的摆件（布局 decor 里 y 等于桌面高度、中心在桌面里的）。 */
export function decorOn(surface: Surface, decor: readonly Decor[]): Decor[] {
  return decor.filter((d) => Math.abs(d.y - surface.height) < 0.005 && onSurface(surface, d.pos, 0));
}

const isAsset = (s: string): s is AssetId => Object.prototype.hasOwnProperty.call(ASSET_SPECS, s);

/** 一个学习座位的占座道具；座位面前没有桌子时 null。 */
export function seatPropsFor(seat: Seat, layout: Layout): SeatProps | null {
  const hit = surfaceInFront(seat, layout);
  if (!hit) return null;
  const { surface, enter } = hit;
  const f = fwd(seat.yaw);
  const r = right(seat.yaw);
  const at = (along: number, lat: number) => ({ x: seat.pos.x + f.x * along + r.x * lat, z: seat.pos.z + f.z * along + r.z * lat });
  const y = surface.height;
  const taken = decorOn(surface, layout.decor)
    .filter((d) => isAsset(d.asset))
    .map((d) => boxOf(d.asset as AssetId, d.pos.x, d.pos.z, d.yaw));
  const bookYaw = seat.yaw + Math.PI + BOOK_TILT;
  const cupYaw = seat.yaw + Math.PI / 2; // 转整 90°：方形占地的包围盒不变大
  const fits = (asset: AssetId, p: { x: number; z: number }, yaw: number, others: Box[]) =>
    corners(asset, p.x, p.z, yaw).every((c) => onSurface(surface, c, PROP_MARGIN)) && others.every((b) => !overlaps(boxOf(asset, p.x, p.z, yaw), b, PROP_GAP));
  const place = (asset: AssetId, p: { x: number; z: number }, yaw: number, py = y): Placement => ({ asset, x: round3(p.x), y: py, z: round3(p.z), yaw, replaces: null });

  for (const bl of BOOK_LATS) {
    const bp = at(enter + BOOK_IN, bl);
    if (!fits("book_open", bp, bookYaw, taken)) continue;
    const bookBox = boxOf("book_open", bp.x, bp.z, bookYaw);
    for (const dc of CUP_FROM_BOOK) {
      const cp = at(enter + CUP_IN, bl + dc);
      if (fits("tea_cup", cp, cupYaw, [...taken, bookBox])) return { seatId: seat.id, surface, book: place("book_open", bp, bookYaw), cup: place("tea_cup", cp, cupYaw), bookOnSeat: false };
    }
  }
  // 桌上放不下本子（阅读角的小圆桌）：杯子在桌上正前方附近，本子摊在坐垫上
  for (const lat of [0, 0.05, -0.05, 0.1, -0.1]) {
    const cp = at(enter + CUP_IN, lat);
    if (!fits("tea_cup", cp, cupYaw, taken)) continue;
    return { seatId: seat.id, surface, book: place("book_open", seat.pos, seat.yaw + Math.PI, seat.seatHeight + BOOK_ON_SEAT_LIFT), cup: place("tea_cup", cp, cupYaw), bookOnSeat: true };
  }
  return null;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 全部学习座位的占座道具（座位 id → 道具）。 */
export function seatPropTable(layout: Layout): Map<string, SeatProps> {
  const out = new Map<string, SeatProps>();
  for (const s of layout.seats) {
    if (s.kind !== "study") continue;
    const p = seatPropsFor(s, layout);
    if (p) out.set(s.id, p);
  }
  return out;
}

export type SeatPropsLayer = {
  group: THREE.Group;
  /** 只在这些座位上摆道具（其余收起）。集合没变时什么都不做。 */
  show(seatIds: readonly string[]): void;
  /** 现在摆着道具的座位（排序）。 */
  shown(): string[];
  /** 现在摆着的道具（测试用）。 */
  placements(): Placement[];
};

/** 占座道具的那一层。家具库没加载（降级路径）时什么都不摆。 */
export function createSeatProps(lib: AssetLibrary | null, layout: Layout): SeatPropsLayer {
  const group = new THREE.Group();
  group.name = "seat-props";
  const table = seatPropTable(layout);
  let batch: StaticBatch | null = null;
  let ids: string[] = [];
  let current: Placement[] = [];
  const clear = () => {
    if (!batch) return;
    group.remove(batch.group);
    for (const m of batch.meshes) m.geometry.dispose();
    batch.outline?.geometry.dispose();
    batch = null;
  };
  return {
    group,
    show(seatIds) {
      const want = [...new Set(seatIds)].filter((id) => table.has(id)).sort();
      if (want.join(",") === ids.join(",")) return;
      ids = want;
      clear();
      current = lib ? want.flatMap((id) => [table.get(id)!.book, table.get(id)!.cup]).filter((p) => lib.has(p.asset)) : [];
      if (!lib || current.length === 0) return;
      batch = buildStaticBatch(lib, current);
      // 阴影贴图是一次性的：道具不进去（WebGL 上下文恢复后重画阴影时也不该把临时的东西烘进去）
      for (const m of batch.meshes) m.castShadow = false;
      group.add(batch.group);
    },
    shown: () => (lib ? [...ids] : []),
    placements: () => current.map((p) => ({ ...p })),
  };
}
