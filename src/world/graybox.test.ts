import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { buildGraybox } from "./graybox";
import { furniturePlacements } from "./placements";

const tris = (g: { index: { count: number } | null; getAttribute(n: string): { count: number } }) => (g.index ? g.index.count : g.getAttribute("position").count) / 3;

describe("buildGraybox skip", () => {
  const full = buildGraybox(LAYOUT);

  it("an empty skip set draws everything, same as before", () => {
    expect(tris(buildGraybox(LAYOUT, { skip: new Set() }).mesh.geometry)).toBe(tris(full.mesh.geometry));
  });

  it("skipping the replaced seats and obstacles removes exactly their boxes", () => {
    const skip = new Set(furniturePlacements(LAYOUT).map((p) => p.replaces!));
    const g = buildGraybox(LAYOUT, { skip });
    // 8 window chairs + 12 long-table chairs + 4 armchairs + 3 bar stools: slab + back + base = 3 boxes each; 2 beanbags are 1 box each;
    // 20 obstacles (library: the counter, two tables, the side table, two bookshelves, the ladder, the monstera; lounge: tea counter, bar counter,
    // coffee table, floor lamp, two sofas, the second monstera; terrace: three loungers, the planter, the patio table) are 1 box each; a box is 12 triangles
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe((27 * 3 + 2 + 20) * 12);
    expect(tris(g.outline.geometry)).toBeLessThan(tris(full.outline.geometry));
    // M2c 批次 B：那就是全部——跳过之后一个三角面都不剩
    expect(tris(full.mesh.geometry)).toBe((27 * 3 + 2 + 20) * 12);
    expect(tris(g.mesh.geometry)).toBe(0);
    expect(tris(g.outline.geometry)).toBe(0);
  });

  it("reports the ids it drew a box for: everything with its own box when nothing is skipped, and never a skipped id", () => {
    // 沙发 / 躺椅上的座位没有自己的盒子（它们坐在障碍物的盒子上），不在 ids 里
    const own = [...LAYOUT.obstacles.map((o) => o.id), ...LAYOUT.seats.filter((s) => !["sofa", "lounger"].includes(s.fixture)).map((s) => s.id)];
    expect([...full.ids].sort()).toEqual([...own].sort());
    expect(new Set(full.ids).size).toBe(full.ids.length);
    const skip = new Set(furniturePlacements(LAYOUT).map((p) => p.replaces!).filter(Boolean));
    expect(skip.size).toBe(49); // 图书馆：24 个座位 + 8 个障碍物（窗边台面、两张长桌、边桌、两处书架、梯子、龟背竹）；休息室：3 只吧台凳、2 只懒人沙发 + 7 个障碍物；露台：三张躺椅、花箱、小圆桌
    const g = buildGraybox(LAYOUT, { skip });
    expect(g.ids.filter((id) => skip.has(id))).toEqual([]);
    expect([...g.ids].sort()).toEqual(own.filter((id) => !skip.has(id)).sort());
    // 三个房间里都不再有占位盒（M2c 批次 B）：灰盒不画任何家具
    expect(g.ids).toEqual([]);
  });

  it("M2c batch B: every obstacle and every seat with a chair of its own is replaced by an asset, so with the furniture loaded the graybox draws nothing; an empty graybox is two vertex-less meshes the scene does not add", () => {
    const ps = furniturePlacements(LAYOUT);
    const replaced = new Set(ps.map((p) => p.replaces).filter((r): r is string => r !== null));
    for (const o of LAYOUT.obstacles) expect(replaced.has(o.id), `obstacle ${o.id} has no asset`).toBe(true);
    // 有自己的盒子的座位 = 完整灰盒的 ids 里不是障碍物的那些（椅子、凳子、懒人沙发）
    const obstacleIds = new Set(LAYOUT.obstacles.map((o) => o.id));
    const boxedSeats = full.ids.filter((id) => !obstacleIds.has(id));
    expect(boxedSeats).toHaveLength(8 + 12 + 4 + 3 + 2);
    for (const id of boxedSeats) expect(replaced.has(id), `seat ${id} has no asset`).toBe(true);
    const g = buildGraybox(LAYOUT, { skip: replaced });
    expect(g.ids).toEqual([]);
    expect(g.mesh.geometry.getAttribute("position").count).toBe(0);
    expect(g.outline.geometry.getAttribute("position").count).toBe(0);
    expect(g.mesh.name).toBe("graybox");
    // 一件没加载出来（库里缺）就只画那一件：逐件降级还在
    const one = buildGraybox(LAYOUT, { skip: new Set([...replaced].filter((id) => id !== "planter")) });
    expect(one.ids).toEqual(["planter"]);
    expect(tris(one.mesh.geometry)).toBe(12);
  });

  it("skipping one seat only removes that seat", () => {
    const g = buildGraybox(LAYOUT, { skip: new Set(["win-1"]) });
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe(3 * 12);
  });
});
