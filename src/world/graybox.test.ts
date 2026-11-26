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
    // 8 window chairs + 12 long-table chairs + 4 armchairs: slab + back + base = 3 boxes each;
    // 8 obstacles (the counter, two tables, the side table, two bookshelves, the ladder, the monstera) are 1 box each; a box is 12 triangles
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe((24 * 3 + 8) * 12);
    expect(tris(g.outline.geometry)).toBeLessThan(tris(full.outline.geometry));
  });

  it("reports the ids it drew a box for: everything with its own box when nothing is skipped, and never a skipped id", () => {
    // 沙发 / 躺椅上的座位没有自己的盒子（它们坐在障碍物的盒子上），不在 ids 里
    const own = [...LAYOUT.obstacles.map((o) => o.id), ...LAYOUT.seats.filter((s) => !["sofa", "lounger"].includes(s.fixture)).map((s) => s.id)];
    expect([...full.ids].sort()).toEqual([...own].sort());
    expect(new Set(full.ids).size).toBe(full.ids.length);
    const skip = new Set(furniturePlacements(LAYOUT).map((p) => p.replaces!).filter(Boolean));
    expect(skip.size).toBe(32); // 24 个图书馆座位 + 8 个图书馆障碍物（窗边台面、两张长桌、边桌、两处书架、梯子、龟背竹）
    const g = buildGraybox(LAYOUT, { skip });
    expect(g.ids.filter((id) => skip.has(id))).toEqual([]);
    expect([...g.ids].sort()).toEqual(own.filter((id) => !skip.has(id)).sort());
    // 图书馆里不再有占位盒：剩下的都是休息室和露台的东西
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!.rect;
    const inLib = (p: { x: number; z: number }) => p.x > lib.x0 && p.x < lib.x1 && p.z > lib.z0 && p.z < lib.z1;
    expect(g.ids.length).toBeGreaterThan(0);
    for (const id of g.ids) {
      const o = LAYOUT.obstacles.find((q) => q.id === id);
      const s = LAYOUT.seats.find((q) => q.id === id);
      const at = o ? { x: (o.rect.x0 + o.rect.x1) / 2, z: (o.rect.z0 + o.rect.z1) / 2 } : s!.pos;
      expect(inLib(at), `${id} still drawn as a graybox inside the library`).toBe(false);
    }
  });

  it("skipping one seat only removes that seat", () => {
    const g = buildGraybox(LAYOUT, { skip: new Set(["win-1"]) });
    expect(tris(full.mesh.geometry) - tris(g.mesh.geometry)).toBe(3 * 12);
  });
});
