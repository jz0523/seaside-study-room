import { describe, expect, it } from "vitest";
import { LAYOUT, forward } from "../layout";
import { furniturePlacements, FIXTURE_ASSET, OBSTACLE_ASSET } from "./placements";
import { shelfPlacements } from "./shelves";

describe("furniturePlacements", () => {
  const ps = furniturePlacements(LAYOUT);

  it("每个窗边座位得到一把 chair_spindle_low，朝向等于座位朝向", () => {
    const winSeats = LAYOUT.seats.filter((s) => s.group === "win");
    expect(winSeats).toHaveLength(8);
    for (const s of winSeats) {
      const p = ps.find((q) => q.replaces === s.id);
      expect(p, s.id).toBeDefined();
      expect(p!.asset).toBe("chair_spindle_low");
      expect(p!.yaw).toBe(s.yaw);
      expect(p!.x).toBe(s.pos.x);
      expect(p!.z).toBe(s.pos.z);
      expect(p!.y).toBe(0);
    }
  });

  it("没有模型的座位家具不产生摆放；有模型的三种（窗边椅 8、长桌椅 12、扶手椅 4）每个座位一件", () => {
    const withModel = new Set(Object.keys(FIXTURE_ASSET));
    const seatAssets = new Set<string>(Object.values(FIXTURE_ASSET));
    const n = LAYOUT.seats.filter((s) => withModel.has(s.fixture)).length;
    expect(n).toBe(24);
    expect(ps.filter((p) => seatAssets.has(p.asset))).toHaveLength(n);
    expect(ps.filter((p) => p.asset === "chair_spindle_low")).toHaveLength(8);
    expect(ps.filter((p) => p.asset === "chair_windsor")).toHaveLength(12);
    expect(ps.filter((p) => p.asset === "armchair_reading")).toHaveLength(4);
    for (const s of LAYOUT.seats.filter((q) => !withModel.has(q.fixture))) expect(ps.find((p) => p.replaces === s.id), s.id).toBeUndefined();
  });

  it("长桌椅和扶手椅：位置 / yaw = 座位的；长桌南侧 6 把朝陆地坐（椅背在 +z 一侧）", () => {
    const seats = LAYOUT.seats.filter((s) => s.fixture === "chair" || s.fixture === "armchair");
    expect(seats).toHaveLength(16);
    for (const s of seats) {
      const p = ps.find((q) => q.replaces === s.id)!;
      expect(p, s.id).toBeDefined();
      expect(p.asset, s.id).toBe(s.fixture === "chair" ? "chair_windsor" : "armchair_reading");
      expect([p.x, p.y, p.z, p.yaw], s.id).toEqual([s.pos.x, 0, s.pos.z, s.yaw]);
    }
    const table = LAYOUT.obstacles.find((o) => o.id === "table-a")!.rect;
    const south = seats.filter((s) => s.fixture === "chair" && s.pos.z > table.z1);
    expect(south).toHaveLength(6);
    // 资产的椅背在本地 −Z：摆放后在座位身后 = −forward(yaw)；朝陆地坐（forward.z = −1）→ 椅背在 +z
    for (const s of south) expect(-forward(s.yaw).z, s.id).toBeCloseTo(1, 9);
  });

  it("两张长桌、边桌、梯子、龟背竹各一件，在各自障碍物矩形的中心、yaw 0", () => {
    for (const [id, asset] of [["table-a", "table_long"], ["table-b", "table_long"], ["side-table", "side_table_round"], ["ladder", "ladder_library"], ["plant-monstera", "plant_monstera"]] as const) {
      const o = LAYOUT.obstacles.find((q) => q.id === id)!;
      const hits = ps.filter((p) => p.replaces === id);
      expect(hits, id).toHaveLength(1);
      expect(hits[0]!.asset, id).toBe(asset);
      expect(hits[0]!.x, id).toBeCloseTo((o.rect.x0 + o.rect.x1) / 2, 9);
      expect(hits[0]!.z, id).toBeCloseTo((o.rect.z0 + o.rect.z1) / 2, 9);
      expect([hits[0]!.y, hits[0]!.yaw], id).toEqual([0, 0]);
    }
  });

  it("counter-window 得到一件，位于矩形中心、yaw 0", () => {
    const o = LAYOUT.obstacles.find((q) => q.id === "counter-window")!;
    const hits = ps.filter((p) => p.replaces === "counter-window");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.asset).toBe(OBSTACLE_ASSET["counter-window"]);
    expect(hits[0]!.x).toBeCloseTo((o.rect.x0 + o.rect.x1) / 2, 9);
    expect(hits[0]!.z).toBeCloseTo((o.rect.z0 + o.rect.z1) / 2, 9);
    expect(hits[0]!.yaw).toBe(0);
  });

  it("replaces 的 id 都真实存在；除了一跨一件的书架（bookshelf 10 件、bookshelf-west 1 件）之外不重复；图书馆的座位和障碍物全部被取代", () => {
    const ids = new Set([...LAYOUT.seats.map((s) => s.id), ...LAYOUT.obstacles.map((o) => o.id)]);
    const rep = ps.map((p) => p.replaces).filter((r): r is string => r !== null);
    for (const r of rep) expect(ids.has(r), r).toBe(true);
    const count = (id: string) => rep.filter((r) => r === id).length;
    expect(count("bookshelf")).toBe(10);
    expect(count("bookshelf-west")).toBe(1);
    const rest = rep.filter((r) => r !== "bookshelf");
    expect(new Set(rest).size).toBe(rest.length);
    // 24 个座位 + 窗边台面、两张长桌、边桌、梯子、龟背竹 + 两处书架
    expect(new Set(rep).size).toBe(24 + 6 + 2);
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const inLib = (x: number, z: number) => x > lib.x0 && x < lib.x1 && z > lib.z0 && z < lib.z1;
    const want = [
      ...LAYOUT.seats.filter((s) => inLib(s.pos.x, s.pos.z)).map((s) => s.id),
      ...LAYOUT.obstacles.filter((o) => inLib((o.rect.x0 + o.rect.x1) / 2, (o.rect.z0 + o.rect.z1) / 2)).map((o) => o.id),
    ];
    expect([...new Set(rep)].sort()).toEqual(want.sort());
  });

  it("decor 原样进入清单，未知资产名抛错", () => {
    const decor = [{ id: "d1", asset: "lamp_brass", pos: { x: 1, z: 2 }, y: 0.66, yaw: 0.5 }];
    const out = furniturePlacements({ ...LAYOUT, decor });
    const d = out.filter((q) => q.asset === "lamp_brass").at(-1)!;
    expect(out.filter((q) => q.asset === "lamp_brass")).toHaveLength(1);
    expect(d).toEqual({ asset: "lamp_brass", x: 1, y: 0.66, z: 2, yaw: 0.5, replaces: null });
    expect(() => furniturePlacements({ ...LAYOUT, decor: [{ ...decor[0]!, asset: "sofa_giant" }] })).toThrow(/sofa_giant/);
  });

  it("清单 = 24 个座位 + 6 个障碍物 + layout.decor 的每一项（原样、无 replaces）+ 书架和层板上的东西（排在最后）", () => {
    expect(LAYOUT.decor).toHaveLength(29);
    const shelves = shelfPlacements(LAYOUT);
    expect(ps).toHaveLength(24 + 6 + LAYOUT.decor.length + shelves.length);
    expect(ps.slice(-shelves.length)).toEqual(shelves);
    const decorPs = ps.slice(24 + 6, 24 + 6 + LAYOUT.decor.length);
    LAYOUT.decor.forEach((d, i) => expect(decorPs[i], d.id).toEqual({ asset: d.asset, x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw, replaces: null }));
  });

  it("座位朝向的椅背在座位身后：yaw 0 的座位面朝 +z，椅子本地 +Z 正面不用旋转", () => {
    for (const p of ps.filter((q) => q.asset === "chair_spindle_low")) expect(p.yaw).toBe(0);
  });
});
