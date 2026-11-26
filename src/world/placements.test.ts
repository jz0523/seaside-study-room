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

  it("没有模型的座位家具不产生摆放；有模型的五种（窗边椅 8、长桌椅 12、扶手椅 4、吧台凳 3、懒人沙发 2）每个座位一件", () => {
    const withModel = new Set(Object.keys(FIXTURE_ASSET));
    const seatAssets = new Set<string>(Object.values(FIXTURE_ASSET));
    const n = LAYOUT.seats.filter((s) => withModel.has(s.fixture)).length;
    expect(n).toBe(29);
    expect(ps.filter((p) => seatAssets.has(p.asset))).toHaveLength(n);
    expect(ps.filter((p) => p.asset === "chair_spindle_low")).toHaveLength(8);
    expect(ps.filter((p) => p.asset === "chair_windsor")).toHaveLength(12);
    expect(ps.filter((p) => p.asset === "armchair_reading")).toHaveLength(4);
    expect(ps.filter((p) => p.asset === "stool_bar")).toHaveLength(3);
    expect(ps.filter((p) => p.asset === "beanbag")).toHaveLength(2);
    // 吧台凳和懒人沙发：位置 / yaw = 座位的，站在地上
    for (const s of LAYOUT.seats.filter((q) => q.fixture === "stool" || q.fixture === "bean")) expect(ps.find((q) => q.replaces === s.id), s.id).toMatchObject({ x: s.pos.x, y: 0, z: s.pos.z, yaw: s.yaw });
    // 沙发和躺椅的座位在家具本体上：不另摆东西。沙发座位的 id 没有任何摆放；躺椅的座位和它的障碍物同名（lounger-1…3），
    // 那个 id 的摆放是障碍物的那一件 lounger_deck（在矩形中心，不在座位上），恰好一件
    expect(FIXTURE_ASSET.sofa).toBeUndefined();
    expect(FIXTURE_ASSET.lounger).toBeUndefined();
    const obstacleIds = new Set(LAYOUT.obstacles.map((o) => o.id));
    for (const s of LAYOUT.seats.filter((q) => !withModel.has(q.fixture))) {
      const mine = ps.filter((p) => p.replaces === s.id);
      if (!obstacleIds.has(s.id)) expect(mine, s.id).toEqual([]);
      else {
        const o = LAYOUT.obstacles.find((q) => q.id === s.id)!;
        expect(mine, s.id).toEqual([{ asset: "lounger_deck", x: (o.rect.x0 + o.rect.x1) / 2, y: 0, z: (o.rect.z0 + o.rect.z1) / 2, yaw: 0, replaces: s.id }]);
        expect(s.fixture, s.id).toBe("lounger");
      }
    }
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

  it("休息室（M2c）：茶水台、吧台、茶几、落地灯、两张沙发、东北角的龟背竹各一件，在各自障碍物矩形的中心；沙发 B 转 90°（朝东），龟背竹转 180°，其余 yaw 0", () => {
    const want: [string, string, number][] = [
      ["tea-counter", "tea_counter", 0],
      ["bar-counter", "bar_counter", 0],
      ["coffee-table", "coffee_table", 0],
      ["floor-lamp", "lamp_floor", 0],
      ["sofa-a", "sofa_two", 0],
      ["sofa-b", "sofa_two", Math.PI / 2],
      ["plant-lounge", "plant_monstera", Math.PI],
    ];
    for (const [id, asset, yaw] of want) {
      const o = LAYOUT.obstacles.find((q) => q.id === id)!;
      const hits = ps.filter((p) => p.replaces === id);
      expect(hits, id).toHaveLength(1);
      expect(hits[0]!.asset, id).toBe(asset);
      expect(hits[0]!.x, id).toBeCloseTo((o.rect.x0 + o.rect.x1) / 2, 9);
      expect(hits[0]!.z, id).toBeCloseTo((o.rect.z0 + o.rect.z1) / 2, 9);
      expect([hits[0]!.y, hits[0]!.yaw], id).toEqual([0, yaw]);
    }
    // 沙发的正面（资产 +Z）转过之后朝着它的两个座位面对的方向
    for (const [id, group] of [["sofa-a", "sofaA"], ["sofa-b", "sofaB"]] as const) {
      const p = ps.find((q) => q.replaces === id)!;
      for (const s of LAYOUT.seats.filter((q) => q.group === group)) expect(forward(p.yaw).x * forward(s.yaw).x + forward(p.yaw).z * forward(s.yaw).z, s.id).toBeCloseTo(1, 9);
    }
  });

  it("replaces 的 id 都真实存在；除了一跨一件的书架（bookshelf 10 件、bookshelf-west 1 件）之外不重复；图书馆、休息室和露台的座位家具和障碍物全部被取代（M2c 批次 B）", () => {
    const ids = new Set([...LAYOUT.seats.map((s) => s.id), ...LAYOUT.obstacles.map((o) => o.id)]);
    const rep = ps.map((p) => p.replaces).filter((r): r is string => r !== null);
    for (const r of rep) expect(ids.has(r), r).toBe(true);
    const count = (id: string) => rep.filter((r) => r === id).length;
    expect(count("bookshelf")).toBe(10);
    expect(count("bookshelf-west")).toBe(1);
    const rest = rep.filter((r) => r !== "bookshelf");
    expect(new Set(rest).size).toBe(rest.length);
    // 图书馆：24 个座位 + 窗边台面、两张长桌、边桌、梯子、龟背竹 + 两处书架；休息室（M2c 批次 A）：3 只吧台凳、2 只懒人沙发 + 7 个障碍物；
    // 露台（批次 B）：三张躺椅、花箱、小圆桌
    expect(new Set(rep).size).toBe(24 + 6 + 2 + 5 + 7 + 5);
    const want = [
      // 沙发和躺椅的座位没有自己的家具（它们在家具本体上），其余座位每个一件；障碍物全部
      ...LAYOUT.seats.filter((s) => s.fixture !== "sofa" && s.fixture !== "lounger").map((s) => s.id),
      ...LAYOUT.obstacles.map((o) => o.id),
    ];
    expect([...new Set(rep)].sort()).toEqual(want.sort());
    // 没有剩下的障碍物：灰盒不再画任何家具
    expect(LAYOUT.obstacles.map((o) => o.id).filter((id) => !rep.includes(id))).toEqual([]);
    for (const id of ["lounger-1", "lounger-2", "lounger-3"]) expect(ps.find((p) => p.replaces === id), id).toMatchObject({ asset: "lounger_deck", yaw: 0, y: 0 });
    expect(ps.find((p) => p.replaces === "planter")!.asset).toBe("planter_hydrangea");
    expect(ps.find((p) => p.replaces === "patio-table")!.asset).toBe("table_patio");
    // 小帆船不在摆放清单里：它不进静态批次（env/boat.ts 单独画）
    expect(ps.filter((p) => p.asset === "sailboat")).toEqual([]);
  });

  it("decor 原样进入清单，未知资产名抛错", () => {
    const decor = [{ id: "d1", asset: "lamp_brass", pos: { x: 1, z: 2 }, y: 0.66, yaw: 0.5 }];
    const out = furniturePlacements({ ...LAYOUT, decor });
    const d = out.filter((q) => q.asset === "lamp_brass").at(-1)!;
    expect(out.filter((q) => q.asset === "lamp_brass")).toHaveLength(1);
    expect(d).toEqual({ asset: "lamp_brass", x: 1, y: 0.66, z: 2, yaw: 0.5, replaces: null });
    expect(() => furniturePlacements({ ...LAYOUT, decor: [{ ...decor[0]!, asset: "sofa_giant" }] })).toThrow(/sofa_giant/);
  });

  it("清单 = 29 个座位 + 18 个障碍物 + layout.decor 的每一项（原样、无 replaces）+ 书架和层板上的东西（排在最后）", () => {
    expect(LAYOUT.decor).toHaveLength(29 + 11 + 4); // 窗边 18 + 图书馆 M2b 11 + 休息室 11 + 露台 2（阳伞、茶杯）+ 室外 2（椰子树）
    const shelves = shelfPlacements(LAYOUT);
    expect(ps).toHaveLength(29 + 18 + LAYOUT.decor.length + shelves.length);
    expect(ps.slice(-shelves.length)).toEqual(shelves);
    const decorPs = ps.slice(29 + 18, 29 + 18 + LAYOUT.decor.length);
    LAYOUT.decor.forEach((d, i) => expect(decorPs[i], d.id).toEqual({ asset: d.asset, x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw, replaces: null }));
  });

  it("座位朝向的椅背在座位身后：yaw 0 的座位面朝 +z，椅子本地 +Z 正面不用旋转", () => {
    for (const p of ps.filter((q) => q.asset === "chair_spindle_low")) expect(p.yaw).toBe(0);
  });
});
