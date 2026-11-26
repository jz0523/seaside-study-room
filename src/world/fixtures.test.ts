import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LAYOUT, type Seat } from "../layout";
import { FIXTURES } from "./fixtures";
import { furniturePlacements } from "./placements";

const MANIFEST = JSON.parse(readFileSync(new URL("../../public/assets/models/furniture.manifest.json", import.meta.url), "utf8")) as Record<string, { min: number[]; max: number[] }>;

describe("fixtures", () => {
  it("pins the documented pick radii", () => {
    expect(FIXTURES.chair.pickRadius).toBe(0.35);
    expect(FIXTURES.chairLow.pickRadius).toBe(0.35);
    expect(FIXTURES.armchair.pickRadius).toBe(0.52); // 盖住真模型的半对角 0.507（椅背、扶手外侧也点得中）
    expect(FIXTURES.stool.pickRadius).toBe(0.35);
    expect(FIXTURES.bean.pickRadius).toBe(0.65); // 盖住真模型（0.9 × 0.9）的半对角 0.636
    expect(FIXTURES.sofa.pickRadius).toBe(0.75);
    expect(FIXTURES.lounger.pickRadius).toBe(1.15);
  });
  it("fixtures whose seat is part of a larger piece put the hover ring at the approach point", () => {
    for (const f of ["sofa", "bean", "lounger"] as const) expect(FIXTURES[f].ringAt).toBe("approach");
    for (const f of ["chair", "chairLow", "armchair", "stool"] as const) expect(FIXTURES[f].ringAt).toBe("seat");
  });
  it("every seat model can be picked anywhere on it: the four corners of its bounding box (turned by its yaw) are within the pick radius of the nearest seat, and that seat is one of its own (a sofa has two)", () => {
    // 拾取 = 射线打到家具表面的落点 → 最近的座位 → 距离 ≤ 那个座位的 pickRadius（world/picking.ts）。家具表面上离座位最远的点不会超出包围盒的角，
    // 所以四个角过了，整件就都点得中（M2b 的扶手椅漏了这一步：椅背和扶手外侧点不中）。相邻的座位不会误选：取的是最近的座位，这里顺带断言最近的就是自己的。
    const bySeat = new Map(LAYOUT.seats.map((s) => [s.id, s]));
    const sofas = new Map(LAYOUT.obstacles.filter((o) => o.kind === "sofa").map((o) => [o.id, o.rect]));
    let models = 0;
    let worst = 0;
    for (const p of furniturePlacements(LAYOUT)) {
      if (!p.replaces) continue;
      const rect = sofas.get(p.replaces);
      const own: Seat[] = bySeat.has(p.replaces)
        ? [bySeat.get(p.replaces)!]
        : rect
          ? LAYOUT.seats.filter((s) => s.fixture === "sofa" && s.pos.x > rect.x0 && s.pos.x < rect.x1 && s.pos.z > rect.z0 && s.pos.z < rect.z1)
          : [];
      if (!own.length) continue; // 桌子、台面、书架……不是座位家具
      if (rect) expect(own, p.replaces).toHaveLength(2);
      models++;
      const b = MANIFEST[p.asset]!;
      const [c, s] = [Math.cos(p.yaw), Math.sin(p.yaw)];
      for (const lx of [b.min[0]!, b.max[0]!])
        for (const lz of [b.min[2]!, b.max[2]!]) {
          const corner = { x: p.x + lx * c + lz * s, z: p.z - lx * s + lz * c }; // 与 BufferGeometry.rotateY(yaw) 同一个公式
          const near = LAYOUT.seats.reduce((best, q) => (Math.hypot(q.pos.x - corner.x, q.pos.z - corner.z) < Math.hypot(best.pos.x - corner.x, best.pos.z - corner.z) ? q : best));
          const d = Math.hypot(near.pos.x - corner.x, near.pos.z - corner.z);
          expect(own.map((q) => q.id), `${p.replaces}: the seat nearest to a corner of the ${p.asset}`).toContain(near.id);
          expect(d, `${p.replaces}: a corner of the ${p.asset} is ${d.toFixed(3)} m from ${near.id}`).toBeLessThanOrEqual(FIXTURES[near.fixture].pickRadius);
          worst = Math.max(worst, d / FIXTURES[near.fixture].pickRadius);
        }
    }
    expect(models).toBe(8 + 12 + 4 + 3 + 2 + 2 + 3); // 窗边椅、长桌椅、扶手椅、吧台凳、懒人沙发、沙发、躺椅（躺椅的障碍物和它的座位同名：own = 那一个座位）
    expect(worst).toBeGreaterThan(0.9); // 半径没有放得过大：最紧的一件用掉了九成以上
  });

  it("every seat in the layout uses a known fixture and groups never mix fixtures", () => {
    const byGroup = new Map<string, string>();
    for (const s of LAYOUT.seats) {
      expect(FIXTURES[s.fixture]).toBeDefined();
      expect(byGroup.get(s.group) ?? s.fixture).toBe(s.fixture);
      byGroup.set(s.group, s.fixture);
    }
  });
});
