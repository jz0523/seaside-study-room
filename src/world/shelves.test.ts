// 书架分跨和层板上的东西：位置读 LAYOUT / SHELF，资产的真实包围盒读磁盘上的 manifest。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LAYOUT, SHELF } from "../layout";
import { SHELF_CLEAR, shelfBays, shelfPlacements } from "./shelves";
import { type Placement } from "./placements";

type Box = { min: [number, number, number]; max: [number, number, number] };
const MANIFEST = JSON.parse(readFileSync(new URL("../../public/assets/models/furniture.manifest.json", import.meta.url), "utf8")) as Record<string, Box>;

/** 摆放的世界包围盒（rotateY：x' = x cos + z sin，z' = −x sin + z cos）。 */
function worldBox(p: Placement): Box {
  const b = MANIFEST[p.asset]!;
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const x of [b.min[0], b.max[0]])
    for (const z of [b.min[2], b.max[2]]) {
      xs.push(p.x + x * c + z * s);
      zs.push(p.z - x * s + z * c);
    }
  return { min: [Math.min(...xs), p.y + b.min[1], Math.min(...zs)], max: [Math.max(...xs), p.y + b.max[1], Math.max(...zs)] };
}

describe("shelfPlacements", () => {
  const ps = shelfPlacements(LAYOUT);
  const bays = shelfBays(LAYOUT);
  const bayPs = ps.filter((p) => p.asset === "bookshelf_bay");
  const content = ps.filter((p) => p.asset !== "bookshelf_bay");
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;

  it("10 bays on the north wall and 1 on the west wall, each replacing its obstacle", () => {
    expect(bayPs.filter((p) => p.replaces === "bookshelf")).toHaveLength(10);
    expect(bayPs.filter((p) => p.replaces === "bookshelf-west")).toHaveLength(1);
    expect(bayPs).toHaveLength(11);
    expect(bays).toHaveLength(11);
    for (const p of bayPs.filter((q) => q.replaces === "bookshelf")) expect(p.yaw).toBe(0);
    expect(bayPs.find((q) => q.replaces === "bookshelf-west")!.yaw).toBeCloseTo(Math.PI / 2, 12); // 正面朝 +x
  });

  it("every bay's footprint lies inside its obstacle rectangle (1 mm), and the bays of one obstacle tile it without overlapping", () => {
    for (const p of bayPs) {
      const r = ob(p.replaces!).rect;
      const b = worldBox(p);
      expect(b.min[0], "x0").toBeGreaterThanOrEqual(r.x0 - 1e-3);
      expect(b.max[0], "x1").toBeLessThanOrEqual(r.x1 + 1e-3);
      expect(b.min[2], "z0").toBeGreaterThanOrEqual(r.z0 - 1e-3);
      expect(b.max[2], "z1").toBeLessThanOrEqual(r.z1 + 1e-3);
      expect(p.y).toBe(0);
    }
    const xs = bayPs.filter((p) => p.replaces === "bookshelf").map((p) => p.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(SHELF.bay, 9);
  });

  it("everything on a shelf sits on a level, between the bay's two sides, in front of the back panel, and below the board above", () => {
    expect(content.length).toBeGreaterThanOrEqual(55);
    for (const p of content) {
      const k = (SHELF.levels as readonly number[]).indexOf(p.y);
      expect(k, `${p.asset} y=${p.y}`).toBeGreaterThanOrEqual(0);
      // 所属的跨：同朝向、沿正面方向离跨中心不到半跨
      const bay = bays.find((b) => b.yaw === p.yaw && Math.abs(b.yaw === 0 ? p.x - b.x : p.z - b.z) < SHELF.bay / 2)!;
      expect(bay, `${p.asset} at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`).toBeDefined();
      const b = worldBox(p);
      const north = bay.yaw === 0;
      // 沿正面方向的范围、垂直正面方向（朝房间为正）离正面平面的距离
      const along: [number, number] = north ? [b.min[0] - bay.x, b.max[0] - bay.x] : [b.min[2] - bay.z, b.max[2] - bay.z];
      const front = north ? bay.z + SHELF.depth / 2 : bay.x + SHELF.depth / 2;
      const deepest = north ? b.min[2] : b.min[0];
      const where = `${p.asset} in ${bay.obstacle}[${bay.index}] level ${k}`;
      expect(along[0], where).toBeGreaterThanOrEqual(-SHELF_CLEAR / 2 - 1e-6);
      expect(along[1], where).toBeLessThanOrEqual(SHELF_CLEAR / 2 + 1e-6);
      expect(front - deepest, `${where}: in front of the back panel`).toBeLessThanOrEqual(SHELF.depth - SHELF.back - 1e-6);
      const ceiling = k + 1 < SHELF.levels.length ? SHELF.levels[k + 1]! - SHELF.board : SHELF.height - SHELF.cornice;
      expect(b.max[1], `${where}: below the board above`).toBeLessThanOrEqual(ceiling);
      // 书排和画框整个在层板上（不伸出层板前沿）；垂叶绿植的藤从层板外面垂下去
      if (p.asset !== "plant_trailing") {
        expect(b.min[1], where).toBeGreaterThanOrEqual(p.y);
        expect(front - (north ? b.max[2] : b.max[0]), `${where}: behind the board's front edge`).toBeGreaterThanOrEqual(0.035);
      }
    }
  });

  it("every bay has five shelves of content; rows a-f are each used at least once; no two neighbours (left / below) share a full row", () => {
    const used = new Set(content.map((p) => p.asset));
    for (const r of ["a", "b", "c", "d", "e", "f"]) expect(used.has(`book_row_${r}` as Placement["asset"]), r).toBe(true);
    const rows = content.filter((p) => p.asset.startsWith("book_row_"));
    expect(rows).toHaveLength(bays.length * SHELF.levels.length);
    const north = rows.filter((p) => p.yaw === 0);
    const at = (bx: number, y: number) => north.find((p) => Math.abs(p.x - bx) < SHELF.bay / 2 && p.y === y)?.asset;
    const nb = bays.filter((b) => b.yaw === 0);
    for (const [i, b] of nb.entries())
      for (const [k, y] of SHELF.levels.entries()) {
        const me = at(b.x, y)!;
        if (!/_[a-d]$/.test(me)) continue;
        if (i > 0) expect(at(nb[i - 1]!.x, y), `bay ${i} level ${k} vs left`).not.toBe(me);
        if (k > 0) expect(at(b.x, SHELF.levels[k - 1]!), `bay ${i} level ${k} vs below`).not.toBe(me);
      }
  });

  it("4-8 decor pieces (picture frames and trailing plants, both present); trailing plants only on levels 2 and 3; none in the bays the ladder leans on, none behind the west bay, none overlapping a sconce", () => {
    const decor = content.filter((p) => p.asset === "picture_frame" || p.asset === "plant_trailing");
    expect(decor.length).toBeGreaterThanOrEqual(4);
    expect(decor.length).toBeLessThanOrEqual(8);
    const plants = decor.filter((p) => p.asset === "plant_trailing");
    expect(plants.length).toBeGreaterThanOrEqual(1);
    expect(decor.length - plants.length).toBeGreaterThanOrEqual(1);
    for (const p of plants) expect([SHELF.levels[2], SHELF.levels[3]]).toContain(p.y);
    const ladder = ob("ladder").rect;
    const west = ob("bookshelf-west").rect;
    const sconces = LAYOUT.decor.filter((d) => d.asset === "sconce_wall").map((d) => worldBox({ asset: "sconce_wall", x: d.pos.x, y: d.y, z: d.pos.z, yaw: d.yaw, replaces: null }));
    expect(sconces).toHaveLength(4);
    for (const p of decor) {
      expect(p.yaw, "north wall only").toBe(0);
      const b = worldBox(p);
      const bay = bays.find((q) => q.yaw === 0 && Math.abs(p.x - q.x) < SHELF.bay / 2)!;
      expect(bay.x + SHELF.bay / 2 <= ladder.x0 || bay.x - SHELF.bay / 2 >= ladder.x1, `${p.asset} at x=${p.x.toFixed(2)} is in a ladder bay`).toBe(true);
      expect(b.min[0], `${p.asset} clear of the west bay`).toBeGreaterThan(west.x1 + 0.5);
      for (const s of sconces) {
        const apart = b.max[0] < s.min[0] - 0.02 || b.min[0] > s.max[0] + 0.02 || b.max[1] < s.min[1] || b.min[1] > s.max[1];
        expect(apart, `${p.asset} at x=${p.x.toFixed(2)}, y=${p.y} vs a sconce`).toBe(true);
      }
    }
  });

  it("is deterministic: two calls give deeply equal lists", () => {
    expect(shelfPlacements(LAYOUT)).toEqual(ps);
  });
});
