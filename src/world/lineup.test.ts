import { describe, expect, it } from "vitest";
import { ASSET_SPECS, type AssetId } from "./assetSpecs";
import { type Footprint } from "./assets";
import { AVATAR_STAGE, BEND_NAMES, LINEUP, LINEUP_GROUPS, LINEUP_LIFT, lineupPlacements } from "./lineup";

const box = (w: number, d: number): Footprint => ({ minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2 });
const fp = new Map<AssetId, Footprint>([
  ["chair_spindle_low", { minX: -0.21, maxX: 0.21, minZ: -0.22, maxZ: 0.2 }],
  ["counter_window", { minX: -6.2, maxX: 6.2, minZ: -0.325, maxZ: 0.325 }],
  ["lamp_brass", { minX: -0.14, maxX: 0.14, minZ: -0.14, maxZ: 0.14 }],
  ["vase_hydrangea", { minX: -0.17, maxX: 0.16, minZ: -0.155, maxZ: 0.163 }],
  ["book_stack", { minX: -0.12, maxX: 0.131, minZ: -0.108, maxZ: 0.092 }],
  ["curtain_l", { minX: -0.316, maxX: 0.325, minZ: -0.072, maxZ: 0.072 }],
  ["curtain_r", { minX: -0.325, maxX: 0.316, minZ: -0.072, maxZ: 0.072 }],
  ["chair_windsor", box(0.45, 0.46)],
  ["table_long", box(3.6, 1.1)],
  ["armchair_reading", box(0.72, 0.72)],
  ["side_table_round", box(0.6, 0.6)],
  ["bookshelf_bay", box(1.35, 0.45)],
  ["book_row_a", box(1.2, 0.19)],
  ["book_row_b", box(1.21, 0.19)],
  ["book_row_c", box(1.23, 0.19)],
  ["book_row_d", box(1.22, 0.19)],
  ["book_row_e", box(0.79, 0.19)],
  ["book_row_f", box(0.64, 0.19)],
  ["ladder_library", box(0.5, 0.6)],
  ["sconce_wall", { minX: -0.08, maxX: 0.08, minZ: -0.04, maxZ: 0.195 }],
  ["picture_frame", box(0.3, 0.06)],
  ["book_open", box(0.34, 0.24)],
  ["plant_trailing", { minX: -0.184, maxX: 0.191, minZ: -0.072, maxZ: 0.178 }],
  ["plant_monstera", { minX: -0.285, maxX: 0.423, minZ: -0.375, maxZ: 0.42 }],
  ["sofa_two", box(1.98, 0.883)],
  ["beanbag", box(0.9, 0.9)],
  ["stool_bar", box(0.384, 0.384)],
  ["bar_counter", box(2.7, 0.35)],
  ["tea_counter", box(3.0, 0.6)],
  ["tea_set", box(0.42, 0.3)],
  ["tea_cup", box(0.12, 0.12)],
  ["snack_plate", box(0.26, 0.26)],
  ["shelf_wall", { minX: -0.8, maxX: 0.8, minZ: -0.027, maxZ: 0.2 }],
  ["coffee_table", box(1.0, 0.55)],
  ["rug_lounge", box(3.4, 2.0)],
  ["lamp_floor", box(0.396, 0.396)],
  ["lounger_deck", box(0.688, 1.88)],
  ["table_patio", box(0.5, 0.5)],
  ["parasol", box(2.6, 2.6)],
  ["planter_hydrangea", box(0.5, 0.5)],
  ["palm_tree", { minX: -0.749, maxX: 2.439, minZ: -1.852, maxZ: 1.718 }],
  ["sailboat", box(1.6, 5.0)],
]);

/** Axis-aligned world rectangle of a placement (square of the larger side so any yaw fits). */
const rect = (p: { asset: AssetId; x: number; z: number; yaw: number }) => {
  const f = fp.get(p.asset)!;
  const w = f.maxX - f.minX;
  const d = f.maxZ - f.minZ;
  const quarter = Math.abs(Math.sin(p.yaw)) > 0.5;
  const [hx, hz] = quarter ? [d / 2, w / 2] : [w / 2, d / 2];
  return { x0: p.x - hx, x1: p.x + hx, z0: p.z - hz, z1: p.z + hz };
};
const overlap = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>, margin = 0) => a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.z0 < b.z1 + margin && b.z0 < a.z1 + margin;
const IDS = Object.keys(ASSET_SPECS) as AssetId[];
const FRONT_ROW: readonly AssetId[] = [...LINEUP_GROUPS.small, ...LINEUP_GROUPS.furniture];

describe("lineupPlacements", () => {
  const { placements, small, groups } = lineupPlacements(fp);

  it("every asset is in exactly one group, and the test footprints cover all of them", () => {
    const grouped = Object.values(LINEUP_GROUPS).flat() as AssetId[];
    expect([...grouped].sort()).toEqual([...IDS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...fp.keys()].sort()).toEqual([...IDS].sort());
  });

  it("all assets appear at four yaws each", () => {
    expect(placements).toHaveLength(4 * IDS.length);
    for (const id of IDS) {
      const yaws = placements.filter((p) => p.asset === id).map((p) => +p.yaw.toFixed(4)).sort((a, b) => a - b);
      expect(yaws, id).toEqual(LINEUP.yaws.map((y) => +y.toFixed(4)).sort((a, b) => a - b));
    }
  });

  it("nothing stands within the gap of anything else (rotated copies included)", () => {
    for (let i = 0; i < placements.length; i++)
      for (let j = i + 1; j < placements.length; j++) expect(overlap(rect(placements[i]!), rect(placements[j]!), 0.15), `${placements[i]!.asset} #${i} vs ${placements[j]!.asset} #${j}`).toBe(false);
  });

  it("the first row (yaw 0, front facing +Z toward the camera) is the nearest one", () => {
    const row = placements.filter((p) => FRONT_ROW.includes(p.asset));
    const front = row.filter((p) => p.yaw === 0);
    expect(front).toHaveLength(FRONT_ROW.length);
    const zMax = Math.max(...placements.map((p) => p.z));
    for (const p of front) expect(p.z).toBe(zMax);
  });

  it("left to right the front row starts chair, lamp, vase, books, curtain_l, curtain_r (the lineup-detail shot), then the M2b pieces", () => {
    const front = placements.filter((p) => p.yaw === 0 && FRONT_ROW.includes(p.asset)).sort((a, b) => a.x - b.x);
    expect(front.map((p) => p.asset)).toEqual(FRONT_ROW);
    expect(front.slice(0, 6).map((p) => p.asset)).toEqual(["chair_spindle_low", "lamp_brass", "vase_hydrangea", "book_stack", "curtain_l", "curtain_r"]);
    // 细节图的取景框只包住前六件
    for (const p of front.slice(0, 6)) expect(p.x).toBeLessThan(small.maxX);
    for (const p of front.slice(6)) expect(p.x).toBeGreaterThan(small.maxX);
    expect(groups.furniture.minX).toBeGreaterThan(small.maxX);
  });

  it("the lounge bands (M2c) stand to the right of everything else, their front row on the same line as the small assets, the long pieces behind the seating", () => {
    const later = [...LINEUP_GROUPS.lounge, ...LINEUP_GROUPS.loungeLong, ...LINEUP_GROUPS.terrace, ...LINEUP_GROUPS.outdoor] as AssetId[];
    const others = placements.filter((p) => !later.includes(p.asset));
    const right = Math.max(...others.map((p) => rect(p).x1));
    expect(groups.lounge.minX).toBeGreaterThan(right + 0.5);
    expect(groups.loungeLong.minX).toBe(groups.lounge.minX);
    for (const p of placements.filter((q) => q.yaw === 0 && (LINEUP_GROUPS.lounge as readonly AssetId[]).includes(q.asset))) expect(p.z, p.asset).toBe(0);
    expect(groups.loungeLong.maxZ).toBeLessThan(groups.lounge.minZ);
  });

  it("the terrace and outdoor bands (M2c batch B) stand to the right of the lounge bands, the terrace front row on the same line, the palm and the boat behind the terrace pieces", () => {
    const lounge = placements.filter((p) => ([...LINEUP_GROUPS.lounge, ...LINEUP_GROUPS.loungeLong] as AssetId[]).includes(p.asset));
    const right = Math.max(...lounge.map((p) => rect(p).x1));
    expect(groups.terrace.minX).toBeGreaterThan(right + 0.5);
    expect(groups.outdoor.minX).toBe(groups.terrace.minX);
    for (const p of placements.filter((q) => q.yaw === 0 && (LINEUP_GROUPS.terrace as readonly AssetId[]).includes(q.asset))) expect(p.z, p.asset).toBe(0);
    expect(groups.outdoor.maxZ).toBeLessThan(groups.terrace.minZ);
    // 椰子树的原点在树脚，树冠偏向一侧：真实的占地（按 yaw 转过的包围盒）也不碰别的摆放
    const f = fp.get("palm_tree")!;
    for (const p of placements.filter((q) => q.asset === "palm_tree")) {
      const [c, s] = [Math.cos(p.yaw), Math.sin(p.yaw)];
      const xs = [f.minX, f.maxX].flatMap((x) => [f.minZ, f.maxZ].map((z) => p.x + x * c + z * s));
      const zs = [f.minX, f.maxX].flatMap((x) => [f.minZ, f.maxZ].map((z) => p.z - x * s + z * c));
      const real = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
      for (const q of placements.filter((o) => o.asset !== "palm_tree")) expect(overlap(real, rect(q)), `palm at yaw ${p.yaw.toFixed(2)} vs ${q.asset}`).toBe(false);
    }
  });

  it("adjacent columns keep at least the gap between their footprints", () => {
    const front = placements.filter((p) => p.yaw === 0 && FRONT_ROW.includes(p.asset)).sort((a, b) => a.x - b.x);
    for (let i = 1; i < front.length; i++) {
      const a = rect(front[i - 1]!);
      const b = rect(front[i]!);
      expect(b.x0 - a.x1).toBeGreaterThanOrEqual(LINEUP.gap - 0.2);
    }
  });

  it("assets whose origin is not on the floor are lifted; everything else stands at y = 0", () => {
    for (const p of placements) expect(p.y, p.asset).toBe(LINEUP_LIFT[p.asset] ?? 0);
  });

  it("the avatar rows (M3) stand right of everything on the front line: the bind pose turned front / three-quarter / pure side / back with a scale chair, then the five bend poses three-quarter, then the same five in pure side view; figures do not touch, the seated one sits on a chair of its own", () => {
    const { avatar } = lineupPlacements(fp);
    const right = Math.max(...placements.map((p) => rect(p).x1));
    const { turnaround, bends, bendsSide } = avatar;
    expect(turnaround.figures.map((f) => [f.pose, +f.yaw.toFixed(2)])).toEqual([[null, 0], [null, AVATAR_STAGE.threeQuarter], [null, 1.57], [null, 3.14]]);
    expect([...BEND_NAMES]).toEqual(["sit", "bow", "drink", "armsDown", "stride"]);
    expect(bends.figures.map((f) => f.pose)).toEqual([...BEND_NAMES]);
    expect(bendsSide.figures.map((f) => f.pose)).toEqual([...BEND_NAMES]);
    for (const f of bends.figures) expect(f.yaw).toBe(AVATAR_STAGE.threeQuarter);
    for (const f of bendsSide.figures) expect(f.yaw).toBe(Math.PI / 2); // 正交相机下就是纯侧面
    const rows = [turnaround, bends, bendsSide];
    for (const row of rows) {
      for (let i = 1; i < row.figures.length; i++) expect(row.figures[i]!.x - row.figures[i - 1]!.x).toBeCloseTo(AVATAR_STAGE.pitch, 9); // A-pose 的臂展约 0.9 m
      for (const f of row.figures) {
        expect(f.z).toBe(0);
        expect(f.x - AVATAR_STAGE.pitch / 2).toBeGreaterThan(right + 0.5);
        expect(f.x > row.frame.minX + 0.4 && f.x < row.frame.maxX - 0.4, "figure inside its row's frame").toBe(true);
      }
    }
    expect(AVATAR_STAGE.pitch).toBeGreaterThanOrEqual(1.0);
    // 三排互不重叠（各自一张图）
    expect(bends.frame.minX).toBeGreaterThan(turnaround.frame.maxX + 1);
    expect(bendsSide.frame.minX).toBeGreaterThan(bends.frame.maxX + 1);
    // 转身那一排：一把椅子当比例尺，在画面里、离最后一个小人够远
    expect(turnaround.chairs.map((c) => c.asset)).toEqual(["chair_windsor"]);
    const chair = turnaround.chairs[0]!;
    expect(chair.x - turnaround.figures[3]!.x).toBeGreaterThan(0.8);
    expect(chair.x > turnaround.frame.minX && chair.x < turnaround.frame.maxX - 0.2).toBe(true);
    // 换装的一排（批次 C）：8 个，站在同一条线上、在弯曲姿势的右边，互不相碰（手臂垂着，肩宽约 0.42），都在自己的取景框里
    const { looks } = avatar;
    expect(looks.spots.length).toBe(AVATAR_STAGE.looks);
    expect(AVATAR_STAGE.looks).toBe(8);
    expect(AVATAR_STAGE.looksPitch).toBeGreaterThanOrEqual(0.7);
    expect(looks.frame.minX).toBeGreaterThan(bendsSide.frame.maxX + 1);
    looks.spots.forEach((s, i) => {
      expect(s.z).toBe(0);
      if (i > 0) expect(s.x - looks.spots[i - 1]!.x).toBeCloseTo(AVATAR_STAGE.looksPitch, 9);
      expect(s.x > looks.frame.minX + 0.3 && s.x < looks.frame.maxX - 0.3).toBe(true);
    });
    // 坐姿：一把同朝向的椅子，原点在小人身后 sitForward
    for (const row of [bends, bendsSide]) {
      expect(row.chairs.length).toBe(1);
      const sit = row.figures.find((f) => f.pose === "sit")!;
      const c = row.chairs[0]!;
      expect(c.yaw).toBe(sit.yaw);
      const back = { x: sit.x - c.x, z: sit.z - c.z };
      expect(back.x * Math.sin(sit.yaw) + back.z * Math.cos(sit.yaw)).toBeCloseTo(AVATAR_STAGE.sitForward, 9);
    }
  });
});
