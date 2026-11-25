// 窗边这面墙的装饰（台灯、花瓶、书、窗帘）的约束：全部写成断言，保证海景不被挡、东西不叠在一起。
// 尺寸读磁盘上的 manifest（资产的真实包围盒），位置读 LAYOUT；不写死任何 x 坐标。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIMS, LAYOUT, TRIM, VASE_SEAT_MIN, type Decor, type Opening, type Rect, type Seat } from "../layout";
import { projectToFrame, rayThroughFrame, sceneProbes } from "../app/probes";
import { shotPose } from "../app/shots";
import { buildNav } from "../nav/nav";
import { ASSET_SPECS } from "./assetSpecs";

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

describe("decor (window wall)", () => {
  const lamps = LAYOUT.decor.filter((d) => d.asset === "lamp_brass");
  const vases = LAYOUT.decor.filter((d) => d.asset === "vase_hydrangea");
  const books = LAYOUT.decor.filter((d) => d.asset === "book_stack");
  const curtains = LAYOUT.decor.filter(isCurtain);

  it("counts: 3 lamps, 3 vases, 4 book stacks, 4 + 4 curtains, unique ids", () => {
    expect(lamps).toHaveLength(3);
    expect(vases).toHaveLength(3);
    expect(books).toHaveLength(4);
    expect(curtains.filter((d) => d.asset === "curtain_l")).toHaveLength(4);
    expect(curtains.filter((d) => d.asset === "curtain_r")).toHaveLength(4);
    expect(new Set(LAYOUT.decor.map((d) => d.id)).size).toBe(LAYOUT.decor.length);
  });

  it("1. every asset is known; everything on the counter stands inside the counter-window rectangle on its top", () => {
    for (const d of LAYOUT.decor) expect(ASSET_SPECS, d.id).toHaveProperty(d.asset);
    for (const d of LAYOUT.decor.filter(onCounter)) {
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
    const tall = LAYOUT.decor.filter((d) => onCounter(d) && height(d) > 0.19);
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
    expect(tooClose(LAYOUT.decor)).toEqual([]);
    // 这条规则会咬人：台面西端那个旧位置（离端头 0.19 m）离最近的座位只有约 0.9 m
    const old: Decor = { id: "old-vase-w", asset: "vase_hydrangea", pos: { x: counter.x0 + 0.19, z: 9.55 }, y: DIMS.tableHeight, yaw: 0 };
    expect(tooClose([old]).length).toBeGreaterThan(0);
    // 每道窗间墙正好一瓶，离那道墙的灯 0.45 m（第 5 轮：灯往远离瓶的一侧挪 0.09 m，瓶不动：墙边 0.36 m 是窗间墙半宽，瓶再往外就站到窗洞前，也违反规则 2；离座位的 1.0 m 规则对瓶的上限是 0.39 m）；台面两端没有花瓶
    const lampXs = LAYOUT.decor.filter((d) => d.asset === "lamp_brass").map((d) => d.pos.x);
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
    const low = LAYOUT.decor.filter((d) => onCounter(d) && height(d) <= 0.19);
    expect(low).toHaveLength(4);
    for (const d of low) for (const s of winSeats) expect(Math.abs(d.pos.x - s.pos.x), `${d.id} vs ${s.id}`).toBeGreaterThanOrEqual(0.3);
  });

  it("4. no two decor footprints overlap in x-z (curtains and the lamps in front of them are staggered in z); two neighbouring curtains may overlap by at most 2 cm", () => {
    const shrunk = (r: Rect, d: number): Rect => ({ ...r, x0: r.x0 + d, x1: r.x1 - d });
    for (let i = 0; i < LAYOUT.decor.length; i++)
      for (let j = i + 1; j < LAYOUT.decor.length; j++) {
        const a = LAYOUT.decor[i]!;
        const b = LAYOUT.decor[j]!;
        // 窗间墙中线处两幅窗帘的包围盒允许相互重叠 <= 2 cm：各缩进 1 cm 再判（缩进 1 cm 后仍重叠 = 重叠超过 2 cm）
        const tol = isCurtain(a) && isCurtain(b) ? 0.01 : 0;
        expect(overlap(shrunk(footprint(a), tol), shrunk(footprint(b), tol)), `${a.id} / ${b.id}`).toBe(false);
      }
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

  it.each(Object.entries(sp))("%s: no decor item in the sight line (centre and the 5 px disc)", (name, p) => {
    const r = blockers(LAYOUT.decor.map(boxOf), p);
    expect(r.pixels).toBeGreaterThan(60);
    expect(r.hits, name).toEqual([]);
  });

  it("the check bites: a curtain hung 0.3 m in front of midWall is reported", () => {
    const fake: Decor = { id: "fake-curtain", asset: "curtain_l", pos: { x: sp.midWall.x - 0.3, z: sp.midWall.z }, y: 0.76, yaw: Math.PI / 2 };
    expect(blockers([boxOf(fake)], sp.midWall).hits).toEqual(["fake-curtain"]);
  });
});
