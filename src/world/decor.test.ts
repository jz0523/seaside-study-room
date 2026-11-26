// 窗边这面墙的装饰（台灯、花瓶、书、窗帘）的约束：全部写成断言，保证海景不被挡、东西不叠在一起。
// 尺寸读磁盘上的 manifest（资产的真实包围盒），位置读 LAYOUT；不写死任何 x 坐标。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BAR_DECOR_MAX, CHAIR_WINDSOR_TOP, DIMS, LAYOUT, LIB_DECOR_M2B, LOUNGE_DECOR, OUTDOOR_DECOR, PALM, SHELF, TERRACE, TERRACE_DECOR, TRIM, VASE_SEAT_MIN, WALL_SHELF, forward, type Decor, type Opening, type Rect, type Seat } from "../layout";
import { projectToFrame, rayThroughFrame, sceneProbes } from "../app/probes";
import { shotPose } from "../app/shots";
import { buildNav } from "../nav/nav";
import { ASSET_SPECS } from "./assetSpecs";
import { furniturePlacements, type Placement } from "./placements";

type Box = { min: [number, number, number]; max: [number, number, number] };
const MANIFEST = JSON.parse(readFileSync(new URL("../../public/assets/models/furniture.manifest.json", import.meta.url), "utf8")) as Record<string, Box>;

const counter = LAYOUT.obstacles.find((o) => o.id === "counter-window")!.rect;
const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
const windows: Opening[] = south.openings.filter((o) => o.kind === "window");
const winSeats: Seat[] = LAYOUT.seats.filter((s) => s.group === "win");
const isCurtain = (d: Decor) => d.asset.startsWith("curtain_");
const onCounter = (d: Decor) => !isCurtain(d);
const height = (d: Decor) => MANIFEST[d.asset]!.max[1] - MANIFEST[d.asset]!.min[1];

/** 装饰物在世界里的 x–z 包围矩形（资产包围盒的四个角按 yaw 转一下再取外框；three 的 rotation.y：x' = x cos + z sin，z' = −x sin + z cos）。 */
function footprint(d: Decor): Rect {
  const b = MANIFEST[d.asset]!;
  const c = Math.cos(d.yaw);
  const s = Math.sin(d.yaw);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const x of [b.min[0], b.max[0]])
    for (const z of [b.min[2], b.max[2]]) {
      xs.push(d.pos.x + x * c + z * s);
      zs.push(d.pos.z - x * s + z * c);
    }
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}
const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

/**
 * M2c 批次 B：两件"下面是一根杆、上面是一大片"的东西，在平面规则里只算它们落地的那一部分——
 *   阳伞：只算杆（直径 TERRACE.parasol.pole）；伞面在 TERRACE.parasol.clear 以上，是头顶的东西（资产门核对伞面的下沿）；
 *   椰子树：只算树干（PALM：原点周围 trunkRadius、沿本地 +X 到 lean + trunkRadius，按 yaw 转过）；叶子在 PALM.frondMin 以上（资产门核对）。
 * 别的资产返回 null（用整件的包围盒）。
 */
function standingPart(d: { asset: string; pos: { x: number; z: number }; yaw: number }): Rect | null {
  if (d.asset === "parasol") {
    const r = TERRACE.parasol.pole / 2;
    return { x0: d.pos.x - r, x1: d.pos.x + r, z0: d.pos.z - r, z1: d.pos.z + r };
  }
  if (d.asset === "palm_tree") {
    const R = PALM.trunkRadius;
    const c = Math.cos(d.yaw);
    const s = Math.sin(d.yaw);
    const xs: number[] = [];
    const zs: number[] = [];
    for (const x of [-R, PALM.lean + R])
      for (const z of [-R, R]) {
        xs.push(d.pos.x + x * c + z * s);
        zs.push(d.pos.z - x * s + z * c);
      }
    return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }
  return null;
}

describe("decor (window wall)", () => {
  // LAYOUT.decor = 窗边摆件 + M2b 的图书馆摆件（长桌、边桌、壁灯）+ M2c 的休息室摆件 + 露台的阳伞和茶杯 + 室外的两棵椰子树（后面几个列表各有单独的一组测）。
  // 这一组的数量、"站在台面上"、规则 2 / 3、"每道窗间墙一瓶"只对窗边摆件说话；"高的东西离座位 ≥ 1 m"和"占地互不重叠"仍然遍历全部。
  const m2b = new Set([...LIB_DECOR_M2B, ...LOUNGE_DECOR, ...TERRACE_DECOR, ...OUTDOOR_DECOR].map((d) => d.id));
  const WIN_DECOR = LAYOUT.decor.filter((d) => !m2b.has(d.id));
  const lamps = WIN_DECOR.filter((d) => d.asset === "lamp_brass");
  const vases = WIN_DECOR.filter((d) => d.asset === "vase_hydrangea");
  const books = WIN_DECOR.filter((d) => d.asset === "book_stack");
  const curtains = WIN_DECOR.filter(isCurtain);

  it("counts: 3 lamps, 3 vases, 4 book stacks, 4 + 4 curtains, unique ids", () => {
    expect(lamps).toHaveLength(3);
    expect(vases).toHaveLength(3);
    expect(books).toHaveLength(4);
    expect(curtains.filter((d) => d.asset === "curtain_l")).toHaveLength(4);
    expect(curtains.filter((d) => d.asset === "curtain_r")).toHaveLength(4);
    expect(WIN_DECOR).toHaveLength(18);
    expect(LAYOUT.decor).toHaveLength(18 + LIB_DECOR_M2B.length + LOUNGE_DECOR.length + TERRACE_DECOR.length + OUTDOOR_DECOR.length);
    expect(new Set(LAYOUT.decor.map((d) => d.id)).size).toBe(LAYOUT.decor.length);
  });

  it("1. every asset is known; everything on the counter stands inside the counter-window rectangle on its top", () => {
    for (const d of LAYOUT.decor) expect(ASSET_SPECS, d.id).toHaveProperty(d.asset);
    for (const d of WIN_DECOR.filter(onCounter)) {
      const f = footprint(d);
      expect(d.y, d.id).toBe(DIMS.tableHeight);
      expect(f.x0, d.id).toBeGreaterThanOrEqual(counter.x0);
      expect(f.x1, d.id).toBeLessThanOrEqual(counter.x1);
      expect(f.z0, d.id).toBeGreaterThanOrEqual(counter.z0);
      expect(f.z1, d.id).toBeLessThanOrEqual(counter.z1);
    }
  });

  it("2. tall things (> 0.19 m) keep 0.45 m from every window seat and stand at a pier or within 0.5 m of a counter end", () => {
    const piers: [number, number][] = [[south.from, windows[0]!.from], ...windows.slice(1).map((o, i): [number, number] => [windows[i]!.to, o.from]), [windows[windows.length - 1]!.to, south.to]];
    const tall = WIN_DECOR.filter((d) => onCounter(d) && height(d) > 0.19);
    expect(tall.length).toBeGreaterThanOrEqual(5);
    for (const d of tall) {
      for (const s of winSeats) expect(Math.abs(d.pos.x - s.pos.x), `${d.id} vs ${s.id}`).toBeGreaterThanOrEqual(0.45);
      const atPier = piers.some(([a, b]) => d.pos.x >= a && d.pos.x <= b);
      const atEnd = d.pos.x - counter.x0 <= 0.5 || counter.x1 - d.pos.x <= 0.5;
      expect(atPier || atEnd, `${d.id} at x=${d.pos.x}`).toBe(true);
    }
  });

  it("2b. every decor item taller than 0.25 m (the lamps, the vases, the curtains) is at least 1.0 m (horizontal) from every seat position; exactly one vase per pier, 0.45 m from that pier's lamp (vase on the pier edge, lamp 0.09 m off the pier centre), none at the counter ends", () => {
    const tooClose = (items: Decor[]) =>
      items.flatMap((d) => (height(d) > 0.25 ? LAYOUT.seats.filter((s) => Math.hypot(d.pos.x - s.pos.x, d.pos.z - s.pos.z) < VASE_SEAT_MIN).map((s) => `${d.id} vs ${s.id}`) : []));
    expect(VASE_SEAT_MIN).toBeGreaterThanOrEqual(1.0);
    // M2c 批次 B：阳伞不归这条管。这条说的是"坐着时视野里不该有离脸一米以内的高东西"；阳伞落地的只有一根 5 cm 的杆，立在 1、2 号躺椅之间
    //（离两个座位各 0.85 m）、而且在座位的侧后方（杆的 z 小于座位的 z：朝海坐着时它在视野之外），伞面在头顶 2 m 以上。下面单独断言这两点。
    expect(tooClose(LAYOUT.decor.filter((d) => d.asset !== "parasol"))).toEqual([]);
    const umbrella = LAYOUT.decor.filter((d) => d.asset === "parasol");
    expect(umbrella).toHaveLength(1);
    const near = LAYOUT.seats.filter((s) => Math.hypot(umbrella[0]!.pos.x - s.pos.x, umbrella[0]!.pos.z - s.pos.z) < VASE_SEAT_MIN);
    expect(near.map((s) => s.id).sort()).toEqual(["lounger-1", "lounger-2"]);
    for (const s of near) {
      expect(s.yaw, s.id).toBe(0);
      expect(umbrella[0]!.pos.z, `the pole is not in front of ${s.id}`).toBeLessThan(s.pos.z);
      expect(Math.abs(umbrella[0]!.pos.x - s.pos.x), s.id).toBeGreaterThanOrEqual(0.8);
    }
    // 这条规则会咬人：台面西端那个旧位置（离端头 0.19 m）离最近的座位只有约 0.9 m
    const old: Decor = { id: "old-vase-w", asset: "vase_hydrangea", pos: { x: counter.x0 + 0.19, z: 9.55 }, y: DIMS.tableHeight, yaw: 0 };
    expect(tooClose([old]).length).toBeGreaterThan(0);
    // 每道窗间墙正好一瓶，离那道墙的灯 0.45 m（第 5 轮：灯往远离瓶的一侧挪 0.09 m，瓶不动：墙边 0.36 m 是窗间墙半宽，瓶再往外就站到窗洞前，也违反规则 2；离座位的 1.0 m 规则对瓶的上限是 0.39 m）；台面两端没有花瓶
    const lampXs = lamps.map((d) => d.pos.x);
    expect(vases).toHaveLength(lampXs.length);
    for (const x of lampXs) {
      const mine = vases.filter((v) => Math.abs(v.pos.x - x) < 0.5);
      expect(mine, `pier at ${x}`).toHaveLength(1);
      expect(Math.abs(mine[0]!.pos.x - x), `pier at ${x}`).toBeCloseTo(0.45, 2);
    }
    for (const v of vases) {
      expect(v.pos.x - counter.x0, v.id).toBeGreaterThan(1.5);
      expect(counter.x1 - v.pos.x, v.id).toBeGreaterThan(1.5);
    }
  });

  it("3. low things (books, <= 0.19 m) stay 0.3 m away from the nearest window seat", () => {
    const low = WIN_DECOR.filter((d) => onCounter(d) && height(d) <= 0.19);
    expect(low).toHaveLength(4);
    for (const d of low) for (const s of winSeats) expect(Math.abs(d.pos.x - s.pos.x), `${d.id} vs ${s.id}`).toBeGreaterThanOrEqual(0.3);
  });

  it("4. no two decor footprints overlap in x-z (curtains and the lamps in front of them are staggered in z); two neighbouring curtains may overlap by at most 2 cm; things at different heights (the wall shelf above the tea counter, what stands on the shelf) do not count", () => {
    const shrunk = (r: Rect, d: number): Rect => ({ ...r, x0: r.x0 + d, x1: r.x1 - d });
    const y0 = (d: Decor) => d.y + MANIFEST[d.asset]!.min[1];
    const y1 = (d: Decor) => d.y + MANIFEST[d.asset]!.max[1];
    // M2c：休息室的搁板挂在茶水台上方，搁板上又站着东西——占地在平面上重叠是对的，只要一件整个在另一件之上（顶面 ≤ 另一件的底面）。
    // 站在搁板上的垂叶绿植，藤从板的前沿外面垂到板面以下（它的包围盒因此和板的重叠）：只对"站在搁板顶面上的东西 ↔ 搁板"这一对豁免，藤和别的东西照常要分开。
    const above = (a: Decor, b: Decor) => y1(a) <= y0(b) + 1e-9 || y1(b) <= y0(a) + 1e-9;
    const onShelf = (a: Decor, b: Decor) => a.asset === "shelf_wall" && Math.abs(b.y - (a.y + MANIFEST[a.asset]!.max[1])) < 1e-6;
    let stacked = 0;
    for (let i = 0; i < LAYOUT.decor.length; i++)
      for (let j = i + 1; j < LAYOUT.decor.length; j++) {
        const a = LAYOUT.decor[i]!;
        const b = LAYOUT.decor[j]!;
        if (above(a, b) || onShelf(a, b) || onShelf(b, a)) {
          if (overlap(footprint(a), footprint(b))) stacked++;
          continue;
        }
        // 窗间墙中线处两幅窗帘的包围盒允许相互重叠 <= 2 cm：各缩进 1 cm 再判（缩进 1 cm 后仍重叠 = 重叠超过 2 cm）
        const tol = isCurtain(a) && isCurtain(b) ? 0.01 : 0;
        // 阳伞和椰子树只算落地的那一部分（杆 / 树干）：伞面下的茶杯、两棵树在半空交错的叶子都不算叠在一起
        const plan = (d: Decor) => standingPart(d) ?? footprint(d);
        expect(overlap(shrunk(plan(a), tol), shrunk(plan(b), tol)), `${a.id} / ${b.id}`).toBe(false);
      }
    expect(stacked).toBe(6); // 搁板 ↔ 它下面的茶具、点心盘；搁板 ↔ 它上面的绿植、画框、书；搁板上的书 ↔ 正下方台面上的点心盘。别处没有上下叠着的摆件
  });

  it("4c. all three piers are equal and at each the two curtain panels meet at the centre line: they overlap by 0.5-2 cm (no wall gap) and are staggered 3-10 mm in depth", () => {
    const pierGap: { w: number; gap: number }[] = [];
    for (let i = 0; i + 1 < windows.length; i++) {
      const l = footprint(curtains.find((d) => d.id === `curtain-l-${i + 1}`)!);
      const r = footprint(curtains.find((d) => d.id === `curtain-r-${i + 2}`)!);
      const pierW = windows[i + 1]!.from - windows[i]!.to;
      const centre = (windows[i]!.to + windows[i + 1]!.from) / 2;
      const overlapX = l.x1 - r.x0; // > 0 重叠，< 0 是墙面缝隙
      expect(overlapX, `pier ${i + 1} overlap`).toBeLessThanOrEqual(0.02 + 1e-9);
      expect(l.x1, `pier ${i + 1} left panel reaches the centre line`).toBeGreaterThanOrEqual(centre - 0.05);
      pierGap.push({ w: pierW, gap: -overlapX });
      expect(-overlapX, `pier ${i + 1} (${pierW.toFixed(2)} m) wall gap`).toBeLessThanOrEqual(0.01 + 1e-9);
      // 第 4 轮：不留墙缝（缝里会露出 1 像素宽的虚线），两幅在中线重叠 0.5–2 cm，右幅比左幅向室内多挪 >= 3 mm，重叠的两张布面不共面
      expect(overlapX, `pier ${i + 1} overlaps (no wall gap)`).toBeGreaterThanOrEqual(0.005);
      const lz = curtains.find((d) => d.id === `curtain-l-${i + 1}`)!.pos.z;
      const rz = curtains.find((d) => d.id === `curtain-r-${i + 2}`)!.pos.z;
      expect(lz - rz, `pier ${i + 1} right panel is nearer the room`).toBeGreaterThanOrEqual(0.003);
      expect(lz - rz, `pier ${i + 1} stagger is small`).toBeLessThanOrEqual(0.01);
    }
    expect(pierGap).toHaveLength(3);
    // 三道窗间墙等宽，两端边距也一样（0.72 m）
    expect(new Set(pierGap.map((p) => p.w.toFixed(3))).size).toBe(1);
    expect(windows[0]!.from).toBeCloseTo(0.72, 6);
    expect(14 - windows[3]!.to).toBeCloseTo(0.72, 6);
  });

  it("4b. curtains hang clear of the wall: back face >= 2 cm from the wall, bottom at 0.76, top at the rod", () => {
    const face = south.at - DIMS.wallThickness / 2;
    expect(curtains).toHaveLength(8);
    for (const d of curtains) {
      expect(d.y).toBe(0.76);
      expect(d.yaw).toBe(0);
      expect(face - footprint(d).z1, d.id).toBeGreaterThanOrEqual(0.02);
      expect(d.y + MANIFEST[d.asset]!.max[1], d.id).toBeCloseTo(TRIM.rod.y, 2);
    }
  });

  it("5. curtains reach <= 0.30 m into their window, cover the piers, and never cross the sight line to the sea", () => {
    for (const d of curtains) {
      const f = footprint(d);
      // 所属窗洞：panel 中心离哪个窗洞的对应边（左帘：to，右帘：from）最近
      const edge = (w: Opening) => (d.asset === "curtain_l" ? w.to : w.from);
      const o = [...windows].sort((a, b) => Math.abs(edge(a) - d.pos.x) - Math.abs(edge(b) - d.pos.x))[0]!;
      const into = d.asset === "curtain_l" ? o!.to - f.x0 : f.x1 - o!.from;
      expect(into, d.id).toBeLessThanOrEqual(0.3 + 1e-9);
      expect(into, d.id).toBeGreaterThan(0.2); // 真的伸进洞口，不是缩在窗间墙里
    }
    // 视线：入座眼睛 → 本窗洞中心 ± 0.9 m 范围内、窗洞平面（z = 墙中线）上、眼高的点（海平线方向）；线段不许进任何窗帘的包围盒
    const boxes = curtains.map((d) => ({ id: d.id, ...footprint(d), y0: d.y + MANIFEST[d.asset]!.min[1], y1: d.y + MANIFEST[d.asset]!.max[1] }));
    for (const s of winSeats) {
      const w = windows.find((o) => s.pos.x > o.from && s.pos.x < o.to)!;
      const c = (w.from + w.to) / 2;
      const eye = { x: s.pos.x, y: s.seatHeight + DIMS.eyeSeatOffset, z: s.pos.z };
      for (let k = -4; k <= 4; k++) {
        const tx = c + (k * 0.9) / 4;
        for (const b of boxes) {
          // 线段在 z 区间 [b.z0, b.z1] 内的 x 范围；眼高 y 固定，只检查 y 区间包含眼高
          if (eye.y < b.y0 || eye.y > b.y1) continue;
          const t0 = (b.z0 - eye.z) / (south.at - eye.z);
          const t1 = (b.z1 - eye.z) / (south.at - eye.z);
          const xa = eye.x + (tx - eye.x) * t0;
          const xb = eye.x + (tx - eye.x) * t1;
          const hit = Math.max(Math.min(xa, xb), b.x0) <= Math.min(Math.max(xa, xb), b.x1);
          expect(hit, `${s.id} → x=${tx.toFixed(2)} crosses ${b.id}`).toBe(false);
        }
      }
    }
  });
});

// M2b 的图书馆摆件（LIB_DECOR_M2B：已并在 LAYOUT.decor 里窗边摆件的后面；这里单独测这个列表）和看海规则
describe("M2b library decor and the sea-view rules", () => {
  const items = LIB_DECOR_M2B;
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  /** 还没建模的资产的计划高度（m）；资产进了 manifest 之后以 manifest 为准。 */
  const PLANNED_HEIGHT: Record<string, number> = { book_open: 0.05, sconce_wall: 0.3 };
  const tallness = (d: Decor) => (MANIFEST[d.asset] ? height(d) : PLANNED_HEIGHT[d.asset]!);
  const tableSeats = LAYOUT.seats.filter((s) => s.group === "tblA" || s.group === "tblB");

  it("counts and ids: 2 lamps, 1 vase, 2 book stacks (one on the side table), 2 open books, 4 sconces; every item is in LAYOUT.decor and ids are unique there", () => {
    const n = (asset: string) => items.filter((d) => d.asset === asset).length;
    expect([n("lamp_brass"), n("vase_hydrangea"), n("book_stack"), n("book_open"), n("sconce_wall")]).toEqual([2, 1, 2, 2, 4]);
    expect(items).toHaveLength(11);
    const ids = LAYOUT.decor.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of items) expect(LAYOUT.decor, d.id).toContain(d);
    for (const d of items) expect(tallness(d), d.asset).toBeGreaterThan(0);
  });

  it("table items stand on their table (inside its rectangle with 0.1 m to spare, at its height); lamp and vase / books on the centre line; the side-table books at its centre; sconces on the north shelf's face at bay seams 2 / 4 / 6 / 8", () => {
    for (const id of ["table-a", "table-b"]) {
      const t = ob(id);
      const mine = items.filter((d) => d.id.startsWith(id + "-"));
      expect(mine, id).toHaveLength(3);
      for (const d of mine) {
        expect(d.y, d.id).toBe(t.height);
        expect(d.pos.x - t.rect.x0, d.id).toBeGreaterThanOrEqual(0.1);
        expect(t.rect.x1 - d.pos.x, d.id).toBeGreaterThanOrEqual(0.1);
        expect(d.pos.z - t.rect.z0, d.id).toBeGreaterThanOrEqual(0.1);
        expect(t.rect.z1 - d.pos.z, d.id).toBeGreaterThanOrEqual(0.1);
      }
      for (const d of mine.filter((q) => q.asset !== "book_open")) expect(d.pos.z, d.id).toBeCloseTo((t.rect.z0 + t.rect.z1) / 2, 6);
    }
    const st = ob("side-table");
    const sb = items.find((d) => d.id === "side-table-books")!;
    expect(sb.y).toBe(st.height);
    expect(sb.pos).toEqual({ x: (st.rect.x0 + st.rect.x1) / 2, z: (st.rect.z0 + st.rect.z1) / 2 });
    const shelf = ob("bookshelf");
    const sconces = items.filter((d) => d.asset === "sconce_wall");
    expect(sconces.map((d) => d.pos.x)).toEqual([2, 4, 6, 8].map((k) => Math.round((shelf.rect.x0 + SHELF.bay * k) * 100) / 100));
    for (const d of sconces) {
      expect(d.pos.z, d.id).toBe(shelf.rect.z1);
      expect(d.yaw, d.id).toBe(0);
      expect(d.y, d.id).toBeGreaterThan(SHELF.levels[2]!);
      expect(d.y, d.id).toBeLessThan(shelf.height);
    }
  });

  it("sea view 1: from every north-side long-table seat, the sight line to the top of the south window sill board clears the back of every south-side chair by at least 3 cm", () => {
    const north = tableSeats.filter((s) => forward(s.yaw).z > 0.5);
    const southSide = tableSeats.filter((s) => forward(s.yaw).z < -0.5);
    expect(north).toHaveLength(6);
    expect(southSide).toHaveLength(6);
    const wallFace = south.at - DIMS.wallThickness / 2;
    const sillTop = TRIM.wainscot.top; // 窗台板顶面 = 墙裙压条顶
    let least = Infinity;
    for (const e of north) {
      const eye = e.seatHeight + DIMS.eyeSeatOffset;
      for (const s of southSide) {
        const f = forward(s.yaw);
        const back = { x: s.pos.x - f.x * 0.21, z: s.pos.z - f.z * 0.21 }; // 椅背在座位身后 0.21 m
        // 水平方向上，眼睛 → 椅背 → 南墙室内面是一条直线；视线从眼高匀降到窗台板顶面
        const t = (back.z - e.pos.z) / (wallFace - e.pos.z);
        expect(t, `${e.id} / ${s.id}`).toBeGreaterThan(0);
        const sight = eye - (eye - sillTop) * t;
        least = Math.min(least, sight - CHAIR_WINDSOR_TOP);
        expect(sight - CHAIR_WINDSOR_TOP, `${e.id} over ${s.id}`).toBeGreaterThanOrEqual(0.03);
      }
    }
    expect(least).toBeCloseTo(0.052, 2);
    // 窗边椅整把低于台面，本来就不在这条视线上
    expect(CHAIR_WINDSOR_TOP).toBeGreaterThan(DIMS.tableHeight);
  });

  it("sea view 2: every M2b decor item taller than 0.25 m (table lamps, the vase, the sconces) is at least VASE_SEAT_MIN from every seat; the rule bites for a lamp at the table centre", () => {
    const tooClose = (list: Decor[]) =>
      list.flatMap((d) => (tallness(d) > 0.25 ? LAYOUT.seats.filter((s) => Math.hypot(d.pos.x - s.pos.x, d.pos.z - s.pos.z) < VASE_SEAT_MIN).map((s) => `${d.id} vs ${s.id}`) : []));
    expect(items.filter((d) => tallness(d) > 0.25).length).toBeGreaterThanOrEqual(7);
    expect(tooClose(items)).toEqual([]);
    const t = ob("table-a").rect;
    const centred: Decor = { id: "lamp-centred", asset: "lamp_brass", pos: { x: (t.x0 + t.x1) / 2, z: (t.z0 + t.z1) / 2 }, y: DIMS.tableHeight, yaw: 0 };
    expect(tooClose([centred]).length).toBeGreaterThan(0);
  });

  it("sea view 3: on the long tables anything taller than 0.25 m sits at a table end (|x - table centre| >= 1.5), out of the middle seats' view of the sea", () => {
    // 灯放在中段（中心 ∓ 0.6）时离座位 1.12 m，过得了上一条，却在朝海座位正前方 32° 处挡掉约五分之一宽的海平线（547df3d 修的就是这个）
    for (const id of ["table-a", "table-b"]) {
      const t = ob(id).rect;
      const cx = (t.x0 + t.x1) / 2;
      const tall = items.filter((d) => tallness(d) > 0.25 && d.pos.x > t.x0 && d.pos.x < t.x1 && d.pos.z > t.z0 && d.pos.z < t.z1);
      expect(tall.length, id).toBeGreaterThanOrEqual(1);
      for (const d of tall) expect(Math.abs(d.pos.x - cx), d.id).toBeGreaterThanOrEqual(1.5);
    }
  });
});

// M2c 批次 A：休息室的摆件（LOUNGE_DECOR：并在 LAYOUT.decor 的最后）和朝海休息位的看海规则
describe("M2c lounge decor and the sea-view rule for the rest seats", () => {
  const items = LOUNGE_DECOR;
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const byId = (id: string) => items.find((d) => d.id === id)!;
  const inside = (f: Rect, r: Rect, slack = 0) => f.x0 >= r.x0 - slack && f.x1 <= r.x1 + slack && f.z0 >= r.z0 - slack && f.z1 <= r.z1 + slack;

  it("counts and ids: the rug, three things on the tea counter, the wall shelf with three things on it, two on the coffee table, one on the bar", () => {
    const n = (asset: string) => items.filter((d) => d.asset === asset).length;
    expect([n("rug_lounge"), n("tea_set"), n("snack_plate"), n("vase_hydrangea"), n("shelf_wall"), n("plant_trailing"), n("picture_frame"), n("book_stack"), n("book_open"), n("tea_cup")]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
    expect(items).toHaveLength(11);
    for (const d of items) expect(ASSET_SPECS, d.id).toHaveProperty(d.asset);
  });

  it("everything stands on its surface: tea counter, coffee table and bar items inside their rectangle at its height; nothing on the bar is taller than BAR_DECOR_MAX", () => {
    for (const [surface, ids] of [["tea-counter", ["tea-set", "tea-snacks", "tea-vase"]], ["coffee-table", ["coffee-book", "coffee-cup"]], ["bar-counter", ["bar-cup"]]] as const) {
      const o = ob(surface);
      for (const id of ids) {
        const d = byId(id);
        expect(d, id).toBeDefined();
        expect(d.y, id).toBe(o.height);
        expect(inside(footprint(d), o.rect), `${id} inside ${surface}`).toBe(true);
      }
    }
    expect(height(byId("bar-cup"))).toBeLessThanOrEqual(BAR_DECOR_MAX);
    // 吧台上只有这一件；以后往吧台上加东西也得守这条
    const bar = ob("bar-counter");
    for (const d of items.filter((q) => q.y === bar.height && overlap(footprint(q), bar.rect))) expect(height(d), d.id).toBeLessThanOrEqual(BAR_DECOR_MAX);
  });

  it("the wall shelf: on the north wall's face over the tea counter, its board top WALL_SHELF.rise above the origin; whatever stands under the board clears it by 5 cm; the three things on it stand on its top, inside its length, the trailing plant's pot within 10 cm of the front edge", () => {
    const shelf = byId("lounge-shelf");
    const tea = ob("tea-counter");
    const face = LAYOUT.walls.find((w) => w.id === "lounge-n")!.at + DIMS.wallThickness / 2;
    const b = MANIFEST.shelf_wall!;
    expect(shelf.pos.z).toBe(face);
    expect(shelf.yaw).toBe(0);
    expect(b.max[1]).toBeCloseTo(WALL_SHELF.rise, 3);
    expect(b.max[2]).toBeCloseTo(WALL_SHELF.depth, 3);
    const board: Rect = { x0: shelf.pos.x + b.min[0], x1: shelf.pos.x + b.max[0], z0: face, z1: face + WALL_SHELF.depth };
    expect(board.x0).toBeGreaterThanOrEqual(tea.rect.x0);
    expect(board.x1).toBeLessThanOrEqual(tea.rect.x1);
    const bottom = shelf.y + b.min[1];
    const top = shelf.y + b.max[1];
    const under = items.filter((d) => d.y === tea.height && overlap(footprint(d), board));
    expect(under.map((d) => d.id).sort()).toEqual(["tea-set", "tea-snacks"]); // 花瓶（顶 1.40）在板的东端之外
    for (const d of under) expect(bottom - (d.y + MANIFEST[d.asset]!.max[1]), d.id).toBeGreaterThanOrEqual(0.05);
    const on = items.filter((d) => d.id.startsWith("lounge-shelf-"));
    expect(on).toHaveLength(3);
    for (const d of on) {
      expect(d.y, d.id).toBeCloseTo(top, 6);
      expect(d.pos.x - board.x0, d.id).toBeGreaterThanOrEqual(0.15);
      expect(board.x1 - d.pos.x, d.id).toBeGreaterThanOrEqual(0.15);
      if (d.asset === "plant_trailing") {
        // 盆的原点离板的前沿 ≤ 10 cm：低于盆底的藤全部在板的前沿之外（blender/README.md 的"坐标"），垂下去不蹭板
        expect(board.z1 - d.pos.z, d.id).toBeLessThanOrEqual(0.1 + 1e-9);
        expect(d.pos.z - board.z0, d.id).toBeGreaterThanOrEqual(0.08); // 盆（半径 7.2 cm）不进墙
      } else {
        const f = footprint(d);
        expect(f.z0, `${d.id} does not poke into the wall`).toBeGreaterThanOrEqual(face);
        expect(f.z1 - board.z1, `${d.id} overhangs the board by at most 1 cm`).toBeLessThanOrEqual(0.01);
      }
    }
    // 垂下来的藤（最低到盆底以下 0.6 m）不碰茶水台上的东西：它的占地和茶具、点心盘、花瓶都不重叠
    const plant = on.find((d) => d.asset === "plant_trailing")!;
    for (const d of items.filter((q) => q.y === tea.height)) expect(overlap(footprint(plant), footprint(d)), d.id).toBe(false);
    expect(plant.y + MANIFEST.plant_trailing!.min[1]).toBeGreaterThan(tea.height); // 藤不垂到台面
  });

  it("the rug lies on the floor under both beanbags, is no obstacle and is marked underfoot (clicks fall through to the floor)", () => {
    const rug = byId("rug-lounge");
    expect(rug.y).toBe(0);
    expect(ASSET_SPECS.rug_lounge.underfoot).toBe(true);
    const f = footprint(rug);
    for (const s of LAYOUT.seats.filter((q) => q.fixture === "bean")) expect(s.pos.x > f.x0 + 0.45 && s.pos.x < f.x1 - 0.45 && s.pos.z > f.z0 + 0.45 && s.pos.z < f.z1 - 0.45, s.id).toBe(true);
    const lounge = LAYOUT.rooms.find((r) => r.id === "lounge")!.rect;
    expect(inside(f, lounge, -0.3), "the rug keeps 0.3 m from the lounge walls").toBe(true);
    for (const o of LAYOUT.obstacles) expect(overlap(f, o.rect), `rug under ${o.id}`).toBe(false);
  });

  // ── 看海规则（产品本身）：朝海的休息位坐下来，正前方不许有东西够到视线 ──
  // 对每个 kind "rest"、yaw 0 的座位：摆放清单里凡是有一部分在它前方（z > 座位 z + 0.3）、且占地进了 |x − 座位 x| ≤ 1.2 这条走廊的东西，
  // 顶面（摆放 y + 资产包围盒的最高点）≤ 入座眼高 − 0.15。两类例外：
  //   1. 这个座位自己的家具。吧台凳面前的吧台按数字本来就过（眼高 1.24 − 0.15 = 1.09 ≥ 0.95），不用豁免；
  //      沙发 A 用得上：它在吧台正西，M1 第 2 轮评审定的是"沙发 A 从吧台西边的门洞看海"（layout.test.ts 的 both sofa A seats look past the bar counter），
  //      吧台的西端（x 19.9）进了 sofaA-2（x 19.6）走廊的东沿，顶面 0.95 比它的限高 0.85 高 10 cm——这是已定的布局，不是新挡上去的东西。
  //   2. 截面 ≤ 6 cm 的杆（和窗梃同理，挡不住景）以及整体在眼高 + 1.0 以上的东西（头顶的伞面）。批次 B 的阳伞用这一条：它的资产 id 在 POLES 里，
  //      下面另有一条断言核对 TERRACE.parasol 的杆径和伞面下沿，资产门（assets.test.ts）核对模型确实是这两个数。
  //   3. 椰子树（批次 B）：只看树干在不在走廊里（standingPart：PALM 的那只盒子）；树冠伸进走廊上空不算——叶子的最低点在 PALM.frondMin 以上，
  //      下面的断言核对它高过每个朝海休息位的眼高 + 1.0，资产门核对模型。
  const OWN: Record<string, string[]> = { sofaA: ["bar-counter"] };
  const POLES = new Set<string>(["parasol"]);
  const CORRIDOR = 1.2;
  const blocked = (placements: Placement[]): string[] => {
    const out: string[] = [];
    for (const s of LAYOUT.seats.filter((q) => q.kind === "rest" && q.yaw === 0)) {
      const eye = s.seatHeight + DIMS.eyeSeatOffset;
      for (const q of placements) {
        const d = { id: "", asset: q.asset, pos: { x: q.x, z: q.z }, y: q.y, yaw: q.yaw };
        const f = (q.asset === "palm_tree" ? standingPart(d) : null) ?? footprint(d);
        if (f.z1 <= s.pos.z + 0.3 || f.x1 < s.pos.x - CORRIDOR || f.x0 > s.pos.x + CORRIDOR) continue;
        if (q.replaces && OWN[s.group]?.includes(q.replaces)) continue;
        if (POLES.has(q.asset) || q.y + MANIFEST[q.asset]!.min[1] >= eye + 1.0) continue;
        const top = q.y + MANIFEST[q.asset]!.max[1];
        if (top > eye - 0.15 + 1e-9) out.push(`${s.id} (eye ${eye.toFixed(2)}): ${q.replaces ?? q.asset} at (${q.x}, ${q.z}) tops out at ${top.toFixed(2)}`);
      }
    }
    return out;
  };

  it("sea view: nothing placed in front of a sea-facing rest seat (within 1.2 m either side) reaches within 15 cm of its seated eye height", () => {
    expect(LAYOUT.seats.filter((q) => q.kind === "rest" && q.yaw === 0).map((q) => q.id).sort()).toEqual(
      ["bean-1", "bean-2", "lounger-1", "lounger-2", "lounger-3", "sofaA-1", "sofaA-2", "stool-1", "stool-2", "stool-3"],
    );
    expect(blocked(furniturePlacements(LAYOUT))).toEqual([]);
  });

  it("sea view, the two exemptions of batch B rest on numbers: the parasol's pole is at most 6 cm thick and its canopy hangs 1.0 m above every sea-facing rest eye; the palm fronds too, and both trunks stand at x >= 24, outside every corridor", () => {
    const eyes = LAYOUT.seats.filter((q) => q.kind === "rest" && q.yaw === 0).map((q) => q.seatHeight + DIMS.eyeSeatOffset);
    const highest = Math.max(...eyes);
    expect(TERRACE.parasol.pole).toBeLessThanOrEqual(0.06);
    const umbrella = LAYOUT.decor.find((d) => d.asset === "parasol")!;
    const under = LAYOUT.seats.filter((q) => q.kind === "rest" && q.yaw === 0 && Math.abs(q.pos.x - umbrella.pos.x) <= CORRIDOR + TERRACE.parasol.radius && umbrella.pos.z + TERRACE.parasol.radius > q.pos.z + 0.3);
    expect(under.map((q) => q.id).sort()).toEqual(["bean-1", "bean-2", "lounger-1", "lounger-2"]); // 伞面进了这几个座位的走廊；吧台凳（眼高 1.24）和沙发不在内
    for (const q of under) expect(TERRACE.parasol.clear, q.id).toBeGreaterThanOrEqual(q.seatHeight + DIMS.eyeSeatOffset + 1.0);
    const palms = LAYOUT.decor.filter((d) => d.asset === "palm_tree");
    expect(palms).toHaveLength(2);
    const east = Math.max(...LAYOUT.seats.filter((q) => q.kind === "rest" && q.yaw === 0).map((q) => q.pos.x)) + CORRIDOR;
    for (const d of palms) {
      expect(d.pos.x, d.id).toBeGreaterThanOrEqual(24);
      expect(standingPart(d)!.x0, `${d.id}: the whole trunk is east of the last corridor`).toBeGreaterThan(east);
      expect(d.y + PALM.frondMin, d.id).toBeGreaterThanOrEqual(highest + 1.0);
    }
  });

  it("the rule bites: a vase on the bar in front of a stool, a floor lamp between the beanbag and the door, and the bar itself for sofa A once the exemption is not applied", () => {
    const bar = ob("bar-counter");
    const vase: Placement = { asset: "vase_hydrangea", x: seatX("stool-2"), y: bar.height, z: (bar.rect.z0 + bar.rect.z1) / 2, yaw: 0, replaces: null };
    expect(blocked([vase]).some((m) => m.startsWith("stool-2"))).toBe(true);
    const lamp: Placement = { asset: "lamp_floor", x: seatX("bean-1"), y: 0, z: 5.9, yaw: 0, replaces: null };
    expect(blocked([lamp]).some((m) => m.startsWith("bean-1"))).toBe(true);
    const barAsDecor: Placement = { asset: "bar_counter", x: (bar.rect.x0 + bar.rect.x1) / 2, y: 0, z: (bar.rect.z0 + bar.rect.z1) / 2, yaw: 0, replaces: null };
    expect(blocked([barAsDecor]).map((m) => m.split(" ")[0])).toEqual(["sofaA-2"]);
    // 批次 B：椰子树的树干挪到 3 号躺椅正前方的沙地上就会被报出来（树冠的豁免不盖树干）
    const palm: Placement = { asset: "palm_tree", x: seatX("lounger-3"), y: -0.1, z: 11.5, yaw: 0, replaces: null };
    expect(blocked([palm]).some((m) => m.startsWith("lounger-3"))).toBe(true);
  });

  function seatX(id: string): number {
    return LAYOUT.seats.find((q) => q.id === id)!.pos.x;
  }
});

// 6. 装饰物不能挡住灯光门的场景探针（否则门会悄悄去量窗帘或台灯：southPier 探针就是这样失效后撤掉的）
describe("lighting probes stay clear of the decor (library-overview)", () => {
  const sp = sceneProbes(LAYOUT);
  const cam = shotPose("library-overview", LAYOUT, buildNav(LAYOUT, { radius: 0.2, wallsOnly: true }));
  const W = 1280;
  const H = 720;
  type P3 = { x: number; y: number; z: number };
  type Box3 = { id: string; min: [number, number, number]; max: [number, number, number] };
  const boxOf = (d: Decor): Box3 => {
    const f = footprint(d);
    const b = MANIFEST[d.asset]!;
    return { id: d.id, min: [f.x0, d.y + b.min[1], f.z0], max: [f.x1, d.y + b.max[1], f.z1] };
  };
  /** 射线进入盒子时的距离；不相交返回 Infinity。 */
  const entry = (o: P3, dir: P3, b: Box3): number => {
    let t0 = 0;
    let t1 = Infinity;
    for (const [k, key] of (["x", "y", "z"] as const).entries()) {
      if (Math.abs(dir[key]) < 1e-12) {
        if (o[key] < b.min[k]! || o[key] > b.max[k]!) return Infinity;
      } else {
        const ta = (b.min[k]! - o[key]) / dir[key];
        const tb = (b.max[k]! - o[key]) / dir[key];
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
    }
    return t0 <= t1 ? t0 : Infinity;
  };
  /** 探针的取样圆盘（半径 5 px）里，每个像素的视线在到达探针之前碰到了哪些盒子。 */
  const blockers = (boxes: Box3[], p: P3): { pixels: number; hits: string[] } => {
    const n = projectToFrame(cam, p);
    const px = ((n.x + 1) / 2) * W;
    const py = ((1 - n.y) / 2) * H;
    const total = Math.hypot(p.x - cam.pos.x, p.y - cam.pos.y, p.z - cam.pos.z);
    const hits = new Set<string>();
    let pixels = 0;
    for (let j = Math.floor(py - 6); j <= Math.ceil(py + 6); j++)
      for (let i = Math.floor(px - 6); i <= Math.ceil(px + 6); i++) {
        if (Math.hypot(i + 0.5 - px, j + 0.5 - py) > 5) continue;
        pixels++;
        const ray = rayThroughFrame(cam, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2);
        for (const b of boxes) if (entry(ray.origin, ray.dir, b) < total - 0.1) hits.add(b.id);
      }
    return { pixels, hits: [...hits] };
  };

  // 全部摆放（椅子、桌子、书架、层板上的东西、摆件）：不只是 LAYOUT.decor。盒子 = manifest 的资产包围盒按 yaw 转过之后的外框。
  const all: Box3[] = furniturePlacements(LAYOUT).map((q, i) => boxOf({ id: `${q.replaces ?? q.asset}#${i}`, asset: q.asset, pos: { x: q.x, z: q.z }, y: q.y, yaw: q.yaw }));

  it.each(Object.entries(sp))("%s: no furniture or decor placement in the sight line (centre and the 5 px disc)", (name, p) => {
    expect(all.length).toBeGreaterThan(100);
    const r = blockers(all, p);
    expect(r.pixels).toBeGreaterThan(60);
    expect(r.hits, name).toEqual([]);
  });

  it("the check bites: a curtain hung 0.3 m in front of midWall is reported", () => {
    const fake: Decor = { id: "fake-curtain", asset: "curtain_l", pos: { x: sp.midWall.x - 0.3, z: sp.midWall.z }, y: 0.76, yaw: Math.PI / 2 };
    expect(blockers([boxOf(fake)], sp.midWall).hits).toEqual(["fake-curtain"]);
  });
});
