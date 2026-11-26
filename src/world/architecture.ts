import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, TRIM, type Layout, type Opening, type Wall } from "../layout";
import { celDeferredFor } from "../env/cel";
import { deferToTier } from "../env/renderOrder";
import type { SlotName } from "../env/palette";

/**
 * 建筑细部：木窗框（带竖梃和横档）、木墙裙、踢脚线、窗帘杆、门套、天花梁、软木板。
 * 墙裙的底板是蜂蜜色，竖向板条用 woodDark：同一个法线、同一种材质的两块面在水彩着色器里颜色完全一样，只靠 1 cm 的凸出看不出板条，换成深一档才读得出护墙板。
 * 所有尺寸在 layout.ts 的 TRIM；这里只有"由布局生成盒子"的逻辑（纯函数）和合并网格。
 *
 * 阴影规则（env/lights.ts）：贴墙 / 贴天花板的盒子插进宿主 ≥ TRIM.embed 或离宿主 ≥ TRIM.embed；
 * 盒子彼此之间要么恰好相接（背靠背），要么互相插入 ≥ TRIM.embed。architecture.test.ts 逐条核对。
 * 坐标约定：墙中心线在 wall.at，n 是垂直墙面的方向，s = ±1 是室内一侧（朝向有天花板的房间）。
 */
export type V3t = [number, number, number];
/** 竖向板的信息（着色器的 aBoard 属性）：沿墙轴是 x 还是 z、板条序列的起点（世界坐标）和间距。 */
export type ArchBoard = { axisX: boolean; origin: number; pitch: number };
export type ArchBox = { slot: SlotName; min: V3t; max: V3t; part: string; cast: boolean; board?: ArchBoard };

const HALF = DIMS.wallThickness / 2;
const E = TRIM.embed;
type Side = 1 | -1;

const roofedRooms = (layout: Layout) => layout.rooms.filter((r) => r.ceiling !== null);

/** 墙某一侧、沿墙走向 u 的区间里，面向有天花板的房间的那几段（房间矩形由墙中心线围成，所以两端各缩进半个墙厚）。 */
export type Run = { s: Side; a: number; b: number; room: string };
export function wallRuns(layout: Layout, wall: Wall): Run[] {
  const out: Run[] = [];
  for (const s of [-1, 1] as const) {
    const probe = wall.at + s * (HALF + 0.3);
    for (const r of roofedRooms(layout)) {
      const [p0, p1, u0, u1] = wall.axis === "x" ? [r.rect.z0, r.rect.z1, r.rect.x0, r.rect.x1] : [r.rect.x0, r.rect.x1, r.rect.z0, r.rect.z1];
      if (!(probe > p0 && probe < p1)) continue;
      const a = Math.max(u0, wall.from) + HALF;
      const b = Math.min(u1, wall.to) - HALF;
      if (b - a > 1e-6) out.push({ s, a, b, room: r.id });
    }
  }
  return out;
}

/** 点 (沿墙 u) 处墙的 s 侧是否面向有天花板的房间。 */
function roofedSide(layout: Layout, wall: Wall, s: Side, u: number): boolean {
  return wallRuns(layout, wall).some((r) => r.s === s && u > r.a && u < r.b);
}

/** 区间 [a, b] 去掉若干段后剩下的区间。 */
function subtract(a: number, b: number, cuts: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let cursor = a;
  for (const [c0, c1] of [...cuts].sort((p, q) => p[0] - q[0])) {
    if (c1 <= cursor) continue;
    if (c0 > cursor) out.push([cursor, Math.min(c0, b)]);
    cursor = Math.max(cursor, c1);
  }
  if (cursor < b) out.push([cursor, b]);
  return out.filter(([x, y]) => y - x > 1e-6);
}

/**
 * 拐角处的处理：沿 x 的墙贯通，端部插进垂直墙的实体里 embed；沿 z 的墙在拐角处缩短 proud，
 * 正好顶在贯通墙的细部正面上。只在区间端点是拐角（等于 run 的 a / b）时调整。
 */
function atCorners(wall: Wall, run: Run, seg: [number, number], proud: number): [number, number] {
  const [u0, u1] = seg;
  const through = wall.axis === "x";
  return [
    Math.abs(u0 - run.a) < 1e-9 ? (through ? u0 - E : u0 + proud) : u0,
    Math.abs(u1 - run.b) < 1e-9 ? (through ? u1 + E : u1 - proud) : u1,
  ];
}

/** 门两侧都面向有天花板的房间时才有门套（自习室 ↔ 休息室的门）。 */
function hasCasing(layout: Layout, wall: Wall, o: Opening): boolean {
  const c = (o.from + o.to) / 2;
  return o.kind === "door" && roofedSide(layout, wall, 1, c) && roofedSide(layout, wall, -1, c);
}

export function architectureBoxes(layout: Layout): ArchBox[] {
  const out: ArchBox[] = [];
  const add = (slot: SlotName, part: string, min: V3t, max: V3t, cast = true) => out.push({ slot, part, min, max, cast });
  /** 墙局部坐标的盒子：u 沿墙，y 向上，n 垂直墙面（相对中心线，任意顺序）。 */
  const wbox = (wall: Wall, slot: SlotName, part: string, u0: number, u1: number, y0: number, y1: number, n0: number, n1: number, cast = true) => {
    const nl = wall.at + Math.min(n0, n1);
    const nh = wall.at + Math.max(n0, n1);
    if (wall.axis === "x") add(slot, part, [u0, y0, nl], [u1, y1, nh], cast);
    else add(slot, part, [nl, y0, u0], [nh, y1, u1], cast);
  };
  /** s 侧：从墙面向外 from 到 to（负数是埋进墙里）对应的 n 范围。 */
  const nr = (s: Side, from: number, to: number): [number, number] => [s * (HALF + from), s * (HALF + to)];

  const W = TRIM.wainscot;
  const plateTop = W.top - W.capHeight;
  const bb = TRIM.baseboard;

  for (const wall of layout.walls) {
    if (wall.finish === "rail") continue;
    const ops = [...wall.openings].sort((p, q) => p.from - q.from);

    for (const run of wallRuns(layout, wall)) {
      const { s } = run;
      // 门洞处断开：有门套的门，细部止于门套外缘；没有门套的洞口留 embed 的间隙（紧贴洞口侧壁会与侧壁共面）
      const span = (o: Opening, c: boolean): [number, number] => {
        const g = c ? TRIM.casing.width : E;
        return [o.from - g, o.to + g];
      };

      if (run.room === "library") {
        // ── 木墙裙：底板 + 竖向板条 + 压条 ──
        const plateCuts = ops.filter((o) => o.sill < plateTop - 1e-6).map((o) => span(o, hasCasing(layout, wall, o)));
        for (const seg of subtract(run.a, run.b, plateCuts)) {
          const [u0, u1] = atCorners(wall, run, seg, W.plateProud);
          const [n0, n1] = nr(s, -E, W.plateProud);
          const count = Math.max(1, Math.round((seg[1] - seg[0]) / W.battenPitch));
          const pitch = (seg[1] - seg[0]) / count;
          // 底板自己的槽位（woodWainscot）和竖向板信息：板条在 seg[0] + pitch × (k + 0.5)，着色器据此给板条之间的每块板编号（env/cel.ts 的 wainscot 变体）
          wbox(wall, "woodWainscot", "wainscot-plate", u0, u1, 0, plateTop, n0, n1);
          out[out.length - 1]!.board = { axisX: wall.axis === "x", origin: seg[0], pitch };
          const [b0, b1] = nr(s, W.plateProud - E, W.battenProud);
          for (let k = 0; k < count; k++) {
            const c = seg[0] + pitch * (k + 0.5);
            // 台面端头之外的这根板条会从台面端头上方探出 2 cm（它比台面顶 0.66 高到 0.68，中段被台面挡住）：台面两端各 counterEndClear 以内不放
            const nearCounterEnd =
              wall.axis === "x" &&
              layout.obstacles.some(
                (o) =>
                  o.kind === "counter" &&
                  Math.abs((s < 0 ? o.rect.z1 : o.rect.z0) - (wall.at + s * HALF)) < 0.15 &&
                  ((c > o.rect.x1 && c < o.rect.x1 + W.counterEndClear) || (c < o.rect.x0 && c > o.rect.x0 - W.counterEndClear)),
              );
            if (nearCounterEnd) continue;
            // 贴着窗边台面背缘的板条：台面比压条低，板条顶若高过台面，就会从台面与窗台板之间露出 5 cm 的深色方块，所以止于台面顶以下 behindCounterDrop（不与长台背板的顶共面，见 layout.ts）
            const behindCounter =
              wall.axis === "x" &&
              layout.obstacles.some(
                (o) =>
                  o.kind === "counter" &&
                  o.rect.x0 <= c - W.battenWidth / 2 &&
                  o.rect.x1 >= c + W.battenWidth / 2 &&
                  Math.abs((s < 0 ? o.rect.z1 : o.rect.z0) - (wall.at + s * HALF)) < 0.15,
              );
            wbox(wall, "woodDark", "wainscot-batten", c - W.battenWidth / 2, c + W.battenWidth / 2, 0, behindCounter ? DIMS.tableHeight - W.behindCounterDrop : plateTop, b0, b1);
          }
        }
        // 压条：窗台不高于压条顶的窗洞处断开（那里是窗台板，与压条同高同出挑，读成一条线）
        const capCuts = ops
          .filter((o) => o.sill <= W.top + 1e-6)
          .map((o) => (o.kind === "door" ? span(o, hasCasing(layout, wall, o)) : ([o.from - E, o.to + E] as [number, number])));
        for (const seg of subtract(run.a, run.b, capCuts)) {
          const [u0, u1] = atCorners(wall, run, seg, W.capProud);
          const [n0, n1] = nr(s, -E, W.capProud);
          wbox(wall, "woodHoney", "wainscot-cap", u0, u1, plateTop, W.top, n0, n1);
        }
      } else {
        // ── 踢脚线 ──
        const cuts = ops.filter((o) => o.sill < bb.height - 1e-6).map((o) => span(o, hasCasing(layout, wall, o)));
        for (const seg of subtract(run.a, run.b, cuts)) {
          if (seg[1] - seg[0] < bb.minRun) continue;
          const [u0, u1] = atCorners(wall, run, seg, bb.proud);
          const [n0, n1] = nr(s, -E, bb.proud);
          wbox(wall, "woodHoney", "baseboard", u0, u1, 0, bb.height, n0, n1);
        }
      }
    }

    // ── 窗框、窗台板、竖梃、横档 ──
    const F = TRIM.frame;
    const sb = TRIM.sillBoard;
    const M = TRIM.mullion;
    for (const o of ops) {
      if (o.kind !== "window") continue;
      const c = (o.from + o.to) / 2;
      const s = ([-1, 1] as const).find((q) => roofedSide(layout, wall, q, c));
      if (s === undefined) continue;
      const d = F.depth / 2;
      const boardTop = o.sill - E + sb.thick;
      const headBottom = o.head - F.reveal;
      wbox(wall, "woodHoney", "jamb", o.from - E, o.from + F.reveal, boardTop, o.head + E, -d, d);
      wbox(wall, "woodHoney", "jamb", o.to - F.reveal, o.to + E, boardTop, o.head + E, -d, d);
      wbox(wall, "woodHoney", "head", o.from + F.reveal, o.to - F.reveal, headBottom, o.head + E, -d, d);
      const [bn0, bn1] = [-s * (HALF - sb.setback), s * (HALF + sb.proud)];
      wbox(wall, "woodHoney", "sill-board", o.from - E, o.to + E, o.sill - E, boardTop, bn0, bn1);

      const md = M.width / 2;
      const mull = (u: number, y0: number, y1: number) => wbox(wall, "woodHoney", "mullion", u - md, u + md, y0, y1, -md, md);
      if (wall.id === "lib-s") {
        // 自习室南窗：正中一根竖梃 + y = 2.45 的横档（上面一排小窗，像参考图）
        const T = TRIM.transom;
        const tb = T.y - T.section / 2;
        const tt = T.y + T.section / 2;
        wbox(wall, "woodHoney", "transom", o.from + F.reveal, o.to - F.reveal, tb, tt, -T.section / 2, T.section / 2);
        mull(c, boardTop, tb);
        mull(c, tt, headBottom);
      } else if (o.sill < 0.1) {
        // 落地玻璃：等分竖梃
        const panes = Math.max(1, Math.round((o.to - o.from) / M.spacing));
        for (let k = 1; k < panes; k++) mull(o.from + ((o.to - o.from) * k) / panes, boardTop, headBottom);
      }
    }

    // ── 门套（两侧各一圈） ──
    for (const o of ops) {
      if (!hasCasing(layout, wall, o)) continue;
      const cs = TRIM.casing;
      for (const s of [-1, 1] as const) {
        const [n0, n1] = nr(s, -E, cs.proud);
        wbox(wall, "woodHoney", "casing", o.from - cs.width, o.from + E, 0, o.head - E, n0, n1);
        wbox(wall, "woodHoney", "casing", o.to - E, o.to + cs.width, 0, o.head - E, n0, n1);
        wbox(wall, "woodHoney", "casing", o.from - cs.width, o.to + cs.width, o.head - E, o.head + cs.width, n0, n1);
      }
    }
  }

  // ── 窗帘杆：自习室南墙室内一侧，贯通整面墙，每隔 bracketStep 一个托座 ──
  const south = layout.walls.find((w) => w.id === "lib-s");
  if (!south) throw new Error('architecture: the layout has no wall "lib-s"');
  const rodRun = wallRuns(layout, south).find((r) => r.room === "library");
  if (!rodRun) throw new Error("architecture: lib-s has no library-facing side");
  {
    const R = TRIM.rod;
    const { s } = rodRun;
    const [r0, r1] = nr(s, R.standoff - R.diameter / 2, R.standoff + R.diameter / 2);
    wbox(south, "brass", "rod", rodRun.a - E, rodRun.b + E, R.y - R.diameter / 2, R.y + R.diameter / 2, r0, r1, false);
    const [k0, k1] = nr(s, -E, R.standoff + R.diameter / 2);
    const count = Math.floor((rodRun.b - rodRun.a) / R.bracketStep);
    for (let k = 0; k < count; k++) {
      const u = rodRun.a + R.bracketStep * (k + 0.5);
      wbox(south, "brass", "bracket", u - R.bracket / 2, u + R.bracket / 2, R.y - R.bracket / 2, R.y + R.bracket / 2, k0, k1, false);
    }
  }

  // ── 天花梁：沿 z，顶部埋入天花板，两端埋入墙 ──
  const B = TRIM.beam;
  for (const room of roofedRooms(layout)) {
    for (const x of B.xs[room.id] ?? []) {
      const top = room.ceiling! + E;
      add("woodHoney", "beam", [x - B.width / 2, top - B.height, room.rect.z0 + HALF - E], [x + B.width / 2, top, room.rect.z1 - HALF + E]);
    }
  }

  // ── 软木板（分享墙）和它的木框 ──
  const east = layout.walls.find((w) => w.id === "lounge-e");
  const spot = layout.spots.find((p) => p.id === "wall");
  if (!east || !spot) throw new Error('architecture: the layout needs wall "lounge-e" and spot "wall"');
  {
    const K = TRIM.cork;
    const s: Side = -1; // 休息室在东墙的西侧
    const z0 = spot.stand.z - K.width / 2;
    const z1 = spot.stand.z + K.width / 2;
    const y1 = K.y0 + K.height;
    const [n0, n1] = nr(s, -E, K.proud);
    wbox(east, "cork", "cork", z0, z1, K.y0, y1, n0, n1);
    const [f0, f1] = nr(s, -E, K.frameProud);
    const fw = K.frameWidth;
    wbox(east, "woodHoney", "cork-frame", z0 - fw, z1 + fw, K.y0 - fw, K.y0, f0, f1);
    wbox(east, "woodHoney", "cork-frame", z0 - fw, z1 + fw, y1, y1 + fw, f0, f1);
    wbox(east, "woodHoney", "cork-frame", z0 - fw, z0, K.y0, y1, f0, f1);
    wbox(east, "woodHoney", "cork-frame", z1, z1 + fw, K.y0, y1, f0, f1);
  }

  return out;
}

/** 盒子合并成网格：每个 (槽位, 是否投影) 一个绘制调用。窗帘杆用八棱柱，其余是盒子。不描边。 */
export function buildArchitecture(layout: Layout): THREE.Group {
  const group = new THREE.Group();
  group.name = "architecture";
  const groups = new Map<string, { slot: SlotName; cast: boolean; geos: THREE.BufferGeometry[] }>();
  for (const b of architectureBoxes(layout)) {
    const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] as const;
    const center = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] as const;
    let geo: THREE.BufferGeometry;
    if (b.part === "rod") {
      // 杆沿 x：CylinderGeometry 默认沿 y，转到 x
      geo = new THREE.CylinderGeometry(size[1] / 2, size[1] / 2, size[0], 8).rotateZ(Math.PI / 2);
    } else {
      geo = new THREE.BoxGeometry(size[0], size[1], size[2]);
    }
    geo.deleteAttribute("uv");
    if (b.board) {
      // 每个顶点同一个值：(沿墙轴是否为 x, 段起点, 板条间距, 相位 0.5 = 板缝在 起点 + 间距 × (k + 0.5))
      const n = geo.attributes.position!.count;
      const a = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) a.set([b.board.axisX ? 1 : 0, b.board.origin, b.board.pitch, 0.5], i * 4);
      geo.setAttribute("aBoard", new THREE.BufferAttribute(a, 4));
    }
    geo.translate(center[0], center[1], center[2]);
    const key = `${b.slot}|${b.cast}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { slot: b.slot, cast: b.cast, geos: [] }));
    g.geos.push(geo);
  }
  for (const g of groups.values()) {
    const merged = mergeGeometries(g.geos);
    if (!merged) throw new Error(`architecture: mergeGeometries failed for ${g.slot}`);
    const mesh = new THREE.Mesh(merged, celDeferredFor(g.slot));
    mesh.name = `arch-${g.slot}${g.cast ? "" : "-nocast"}`;
    mesh.castShadow = g.cast;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // 墙裙、窗框下沿这些大半被家具和窗帘挡住：推迟到家具之后画（env/renderOrder.ts；材质因此是推迟档的那一份）
  deferToTier("trim", group.children as THREE.Mesh[]);
  return group;
}
