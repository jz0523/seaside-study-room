import { describe, expect, it } from "vitest";
import { LAYOUT } from "../layout";
import { furniturePlacements, FIXTURE_ASSET, OBSTACLE_ASSET } from "./placements";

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

  it("没有模型的座位家具不产生摆放", () => {
    const withModel = new Set(Object.keys(FIXTURE_ASSET));
    const n = LAYOUT.seats.filter((s) => withModel.has(s.fixture)).length;
    expect(ps.filter((p) => p.asset === "chair_spindle_low")).toHaveLength(n);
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

  it("replaces 的 id 都真实存在且不重复", () => {
    const ids = new Set([...LAYOUT.seats.map((s) => s.id), ...LAYOUT.obstacles.map((o) => o.id)]);
    const rep = ps.map((p) => p.replaces).filter((r): r is string => r !== null);
    expect(rep.length).toBe(9);
    for (const r of rep) expect(ids.has(r), r).toBe(true);
    expect(new Set(rep).size).toBe(rep.length);
  });

  it("decor 原样进入清单，未知资产名抛错", () => {
    const decor = [{ id: "d1", asset: "lamp_brass", pos: { x: 1, z: 2 }, y: 0.66, yaw: 0.5 }];
    const out = furniturePlacements({ ...LAYOUT, decor });
    const d = out.at(-1)!;
    expect(d).toEqual({ asset: "lamp_brass", x: 1, y: 0.66, z: 2, yaw: 0.5, replaces: null });
    expect(() => furniturePlacements({ ...LAYOUT, decor: [{ ...decor[0]!, asset: "sofa_giant" }] })).toThrow(/sofa_giant/);
  });

  it("layout.decor 的每一项原样变成一个无 replaces 的摆放：8 把窗边椅 + 窗边台面 + 全部摆件", () => {
    expect(LAYOUT.decor).toHaveLength(18);
    expect(ps).toHaveLength(9 + LAYOUT.decor.length);
    const decorPs = ps.filter((p) => p.replaces === null);
    expect(decorPs).toHaveLength(LAYOUT.decor.length);
    LAYOUT.decor.forEach((d, i) => expect(decorPs[i], d.id).toMatchObject({ asset: d.asset, x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw }));
  });

  it("座位朝向的椅背在座位身后：yaw 0 的座位面朝 +z，椅子本地 +Z 正面不用旋转", () => {
    for (const p of ps.filter((q) => q.asset === "chair_spindle_low")) expect(p.yaw).toBe(0);
  });
});
