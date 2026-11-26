import { describe, expect, test } from "vitest";
import { BAR_DECOR_MAX, BOARDS, DIMS, LAYOUT, LOUNGE_DECOR, OUTDOOR_DECOR, PALM, SHELF, SHORE, TERRACE, TERRACE_DECOR, TRIM, WALL_SHELF, forward, seatById, type Rect } from "./layout";
import { sunlit } from "./env/sun";
import { buildNav, isFree } from "./nav/nav";

const inside = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

describe("layout", () => {
  test("has 24 study seats and 12 rest seats", () => {
    expect(LAYOUT.seats.filter((s) => s.kind === "study")).toHaveLength(24);
    expect(LAYOUT.seats.filter((s) => s.kind === "rest")).toHaveLength(12);
  });

  test("seat ids are unique and resolvable", () => {
    const ids = LAYOUT.seats.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(seatById(id).id).toBe(id);
    expect(() => seatById("nope")).toThrow();
  });

  test("every seat and approach point lies inside a room", () => {
    for (const s of LAYOUT.seats) {
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.pos.x, s.pos.z)), s.id).toBe(true);
      expect(LAYOUT.rooms.some((r) => inside(r.rect, s.approach.x, s.approach.z)), s.id).toBe(true);
    }
  });

  test("seats are at least 0.8 m apart", () => {
    const seats = LAYOUT.seats;
    for (let i = 0; i < seats.length; i++)
      for (let j = i + 1; j < seats.length; j++) {
        const d = Math.hypot(seats[i]!.pos.x - seats[j]!.pos.x, seats[i]!.pos.z - seats[j]!.pos.z);
        expect(d, `${seats[i]!.id} vs ${seats[j]!.id}`).toBeGreaterThanOrEqual(0.8);
      }
  });

  test("wall openings are sorted, disjoint and inside their wall", () => {
    for (const w of LAYOUT.walls) {
      let cursor = w.from;
      for (const o of w.openings) {
        expect(o.from, w.id).toBeGreaterThanOrEqual(cursor);
        expect(o.to, w.id).toBeGreaterThan(o.from);
        expect(o.to, w.id).toBeLessThanOrEqual(w.to);
        expect(o.head, w.id).toBeLessThanOrEqual(w.height);
        expect(o.sill, w.id).toBeLessThan(o.head);
        cursor = o.to;
      }
    }
  });

  test("obstacles sit inside a room and do not overlap each other", () => {
    const obs = LAYOUT.obstacles;
    for (const o of obs)
      expect(LAYOUT.rooms.some((r) => inside(r.rect, o.rect.x0, o.rect.z0) && inside(r.rect, o.rect.x1, o.rect.z1)), o.id).toBe(true);
    for (let i = 0; i < obs.length; i++)
      for (let j = i + 1; j < obs.length; j++) expect(overlap(obs[i]!.rect, obs[j]!.rect), `${obs[i]!.id} vs ${obs[j]!.id}`).toBe(false);
  });

  test("spawn is inside the library", () => {
    const lib = LAYOUT.rooms.find((r) => r.id === "library")!;
    expect(inside(lib.rect, LAYOUT.spawn.pos.x, LAYOUT.spawn.pos.z)).toBe(true);
  });

  test("forward convention: yaw 0 faces +z, yaw PI/2 faces +x", () => {
    expect(forward(0).x).toBeCloseTo(0);
    expect(forward(0).z).toBeCloseTo(1);
    expect(forward(Math.PI / 2).x).toBeCloseTo(1);
    expect(forward(Math.PI / 2).z).toBeCloseTo(0);
  });

  test("chairs and stools face their table", () => {
    const tables = LAYOUT.obstacles.filter((o) => o.kind === "table" || o.kind === "counter");
    for (const s of LAYOUT.seats.filter((s) => ["win", "tblA", "tblB", "read", "stool"].includes(s.group))) {
      const f = forward(s.yaw);
      let hit = false;
      for (let k = 1; k <= 20 && !hit; k++) {
        const d = k * 0.05;
        const x = s.pos.x + f.x * d;
        const z = s.pos.z + f.z * d;
        hit = tables.some((o) => inside(o.rect, x, z));
      }
      expect(hit, s.id).toBe(true);
    }
  });

  const walls = LAYOUT.walls;
  const distToWall = (w: (typeof walls)[number], p: { x: number; z: number }) => {
    const along = w.axis === "x" ? p.x : p.z;
    const across = w.axis === "x" ? p.z : p.x;
    const out = Math.max(w.from - along, along - w.to, 0);
    return Math.hypot(out, Math.abs(across - w.at));
  };
  const distToRect = (r: Rect, p: { x: number; z: number }) =>
    Math.hypot(Math.max(r.x0 - p.x, p.x - r.x1, 0), Math.max(r.z0 - p.z, p.z - r.z1, 0));

  test("seats, approaches, spots and spawn keep clear of walls", () => {
    const pts: [string, { x: number; z: number }][] = [
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`seat ${s.id}`, s.pos]),
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`approach ${s.id}`, s.approach]),
      ...LAYOUT.spots.map((s): [string, { x: number; z: number }] => [`spot ${s.id}`, s.stand]),
      ["spawn", LAYOUT.spawn.pos],
    ];
    for (const w of walls)
      for (const [label, p] of pts)
        expect(distToWall(w, p), `${w.id} vs ${label}`).toBeGreaterThanOrEqual(DIMS.wallThickness / 2 + DIMS.playerRadius);
  });

  test("obstacles do not poke into walls", () => {
    const h = DIMS.wallThickness / 2;
    for (const w of walls) {
      const box: Rect = w.axis === "x" ? rectOf(w.from, w.at - h, w.to, w.at + h) : rectOf(w.at - h, w.from, w.at + h, w.to);
      for (const o of LAYOUT.obstacles) expect(overlap(o.rect, box), `${o.id} vs ${w.id}`).toBe(false);
    }
  });

  test("approaches, spots and spawn keep clear of obstacles", () => {
    const pts: [string, { x: number; z: number }][] = [
      ...LAYOUT.seats.map((s): [string, { x: number; z: number }] => [`approach ${s.id}`, s.approach]),
      ...LAYOUT.spots.map((s): [string, { x: number; z: number }] => [`spot ${s.id}`, s.stand]),
      ["spawn", LAYOUT.spawn.pos],
    ];
    for (const o of LAYOUT.obstacles)
      for (const [label, p] of pts)
        expect(distToRect(o.rect, p), `${o.id} vs ${label}`).toBeGreaterThanOrEqual(DIMS.playerRadius + 0.1 - 1e-9);
  });

  test("spots are tea and wall", () => {
    expect(LAYOUT.spots.map((s) => s.id).sort()).toEqual(["tea", "wall"]);
  });
});

describe("critic round 1 decisions", () => {
  const libS = LAYOUT.walls.find((w) => w.id === "lib-s")!;
  const wallById = (id: string) => LAYOUT.walls.find((w) => w.id === id)!;

  test("window seats: exactly two per south window, at least 0.5 m from the opening edges", () => {
    const winSeats = LAYOUT.seats.filter((s) => s.group === "win");
    expect(winSeats).toHaveLength(8);
    for (const s of winSeats) {
      const o = libS.openings.find((o) => s.pos.x >= o.from && s.pos.x <= o.to);
      expect(o, s.id).toBeDefined();
      expect(s.pos.x - o!.from, s.id).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(o!.to - s.pos.x, s.id).toBeGreaterThanOrEqual(0.5 - 1e-9);
    }
    for (const o of libS.openings)
      expect(winSeats.filter((s) => s.pos.x >= o.from && s.pos.x <= o.to), `${o.from}-${o.to}`).toHaveLength(2);
    expect(winSeats.map((s) => s.pos.x)).toEqual([1.47, 2.57, 4.79, 5.89, 8.11, 9.21, 11.43, 12.53]);
  });

  test("library south sills sit just above the window counter and well below the seated eye", () => {
    const counter = LAYOUT.obstacles.find((o) => o.id === "counter-window")!;
    const eye = DIMS.seatHeight + DIMS.eyeSeatOffset;
    for (const o of libS.openings) {
      expect(o.sill).toBeGreaterThanOrEqual(counter.height);
      expect(o.sill - counter.height).toBeLessThanOrEqual(0.06 + 1e-9);
      expect(eye - o.sill).toBeGreaterThanOrEqual(0.25);
    }
    expect(counter.rect.z1).toBe(libS.at - DIMS.wallThickness / 2);
  });

  test("terrace rails are well below the lounger's seated eye", () => {
    const lounger = seatById("lounger-1");
    const eye = lounger.seatHeight + DIMS.eyeSeatOffset;
    for (const id of ["rail-s", "rail-e"]) expect(eye - wallById(id).height, id).toBeGreaterThanOrEqual(0.25);
  });

  test("the spawn has at least 3 m of free wall-only floor behind it for the camera", () => {
    const wallNav = buildNav(LAYOUT, { radius: 0.2, wallsOnly: true });
    const f = forward(LAYOUT.spawn.yaw);
    let free = 0;
    for (let d = 0; d <= 6; d += 0.05) {
      if (!isFree(wallNav, LAYOUT.spawn.pos.x - f.x * d, LAYOUT.spawn.pos.z - f.z * d)) break;
      free = d;
    }
    expect(free).toBeGreaterThanOrEqual(3.0);
  });

  test("the bookshelf backs the reading corner wall to wall and is tall", () => {
    const shelf = LAYOUT.obstacles.find((o) => o.id === "bookshelf")!;
    const west = wallById("lib-w");
    expect(shelf.rect.x0).toBeCloseTo(west.at + DIMS.wallThickness / 2);
    expect(shelf.rect.x1).toBeGreaterThanOrEqual(13);
    expect(shelf.height).toBeGreaterThanOrEqual(3.4);
  });
});

describe("critic acceptance", () => {
  const rails = () => ["rail-s", "rail-e"].map((id) => LAYOUT.walls.find((w) => w.id === id)!);

  test("terrace rails stay 0.6 m high but are see-through: window openings over a kerb, under a handrail", () => {
    for (const w of rails()) {
      expect(w.height, w.id).toBe(0.6);
      expect(w.openings.length, w.id).toBeGreaterThanOrEqual(1);
      for (const o of w.openings) {
        expect(o.kind, w.id).toBe("window");
        expect(o.sill, w.id).toBeLessThanOrEqual(0.06);
        expect(o.head, w.id).toBeGreaterThanOrEqual(0.5);
        expect(o.head, w.id).toBeLessThanOrEqual(0.56);
      }
      const open = w.openings.reduce((s, o) => s + (o.to - o.from), 0);
      expect(open / (w.to - w.from), w.id).toBeGreaterThanOrEqual(0.85);
    }
  });

  test("no rail-s post (or end post) stands within 0.6 m of a lounger seat in x", () => {
    const w = rails()[0];
    const posts: [number, number][] = [[w.from, w.openings[0].from]];
    for (let i = 1; i < w.openings.length; i++) posts.push([w.openings[i - 1].to, w.openings[i].from]);
    posts.push([w.openings[w.openings.length - 1].to, w.to]);
    for (const s of LAYOUT.seats.filter((q) => q.group === "lounger"))
      for (const [a, b] of posts) {
        const d = s.pos.x < a ? a - s.pos.x : s.pos.x > b ? s.pos.x - b : 0;
        expect(d, `${s.id} vs post ${a}-${b}`).toBeGreaterThanOrEqual(0.6);
      }
  });

  test("posts between openings are at most 0.08 m wide", () => {
    for (const w of rails())
      for (let i = 1; i < w.openings.length; i++) expect(w.openings[i].from - w.openings[i - 1].to, w.id).toBeLessThanOrEqual(0.08 + 1e-9);
  });
});

describe("M2c batch A: the lounge", () => {
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const distToRect = (r: Rect, p: { x: number; z: number }) => Math.hypot(Math.max(r.x0 - p.x, p.x - r.x1, 0), Math.max(r.z0 - p.z, p.z - r.z1, 0));

  test("the coffee table stands 0.45 m in front of sofa A's approach points; the floor lamp and the second monstera keep 0.6 m from every seat; all three are low or tucked against a wall", () => {
    const table = ob("coffee-table");
    expect(table.rect).toEqual({ x0: 18.6, z0: 2.0, x1: 19.6, z1: 2.55 });
    expect(table.height).toBe(0.4);
    for (const s of LAYOUT.seats.filter((q) => q.group === "sofaA")) expect(table.rect.z0 - s.approach.z, s.id).toBeCloseTo(0.45, 6);
    for (const id of ["floor-lamp", "plant-lounge"]) for (const s of LAYOUT.seats) expect(distToRect(ob(id).rect, s.pos), `${id} vs ${s.id}`).toBeGreaterThanOrEqual(0.6);
    expect(ob("floor-lamp").height).toBe(1.6);
    // 两件高的东西都靠着北墙（离墙面不到 0.5 m），不在任何朝海座位的前方
    for (const id of ["floor-lamp", "plant-lounge"]) expect(ob(id).rect.z0 - DIMS.wallThickness / 2, id).toBeLessThan(0.5);
  });

  test("sofa B is sofa A turned a quarter: its rectangle is the same size with x and z swapped", () => {
    const [a, b] = [ob("sofa-a").rect, ob("sofa-b").rect];
    expect(b.x1 - b.x0).toBeCloseTo(a.z1 - a.z0, 9);
    expect(b.z1 - b.z0).toBeCloseTo(a.x1 - a.x0, 9);
    expect(ob("sofa-b").height).toBe(ob("sofa-a").height);
  });

  test("the wall shelf hangs on the north wall above the tea counter, clear of the tallest thing under it; the lounge decor is part of LAYOUT.decor with unique ids", () => {
    const tea = ob("tea-counter");
    const shelf = LOUNGE_DECOR.find((d) => d.asset === "shelf_wall")!;
    expect(shelf.pos.z).toBe(DIMS.wallThickness / 2);
    expect(shelf.y).toBe(WALL_SHELF.y);
    expect(shelf.pos.x).toBeGreaterThan(tea.rect.x0 + 0.8);
    expect(shelf.pos.x).toBeLessThan(tea.rect.x1 - 0.8);
    expect(WALL_SHELF.y - WALL_SHELF.rise - tea.height).toBeGreaterThanOrEqual(0.5); // 板下净高：茶壶（0.19）放得进、够得着
    expect(WALL_SHELF.depth).toBeLessThan(tea.rect.z1 - tea.rect.z0);
    for (const d of LOUNGE_DECOR) expect(LAYOUT.decor, d.id).toContain(d);
    expect(new Set(LAYOUT.decor.map((d) => d.id)).size).toBe(LAYOUT.decor.length);
    expect(BAR_DECOR_MAX).toBeLessThanOrEqual(seatById("stool-1").seatHeight + DIMS.eyeSeatOffset - 0.15 - ob("bar-counter").height);
  });
});

describe("M2c batch B: the terrace and the outdoors", () => {
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;

  test("the patio table stands between loungers 1 and 2, clear of both; lounger 1 is entered from its west side now (0.75 m between the lounger and the wall), the other two as before", () => {
    const t = ob("patio-table");
    expect(t.rect).toEqual({ x0: 15.8, z0: 7.75, x1: 16.3, z1: 8.25 });
    expect(t.height).toBe(0.45);
    const [a, b] = [ob("lounger-1").rect, ob("lounger-2").rect];
    expect(t.rect.x0 - a.x1).toBeGreaterThanOrEqual(0.2);
    expect(b.x0 - t.rect.x1).toBeGreaterThanOrEqual(0.2);
    expect(t.rect.z0).toBeGreaterThanOrEqual(a.z0);
    expect(t.rect.z1).toBeLessThanOrEqual(a.z1);
    const s1 = seatById("lounger-1");
    expect(s1.approach).toEqual({ x: 14.48, z: 8.3 });
    const wallFace = LAYOUT.walls.find((w) => w.id === "mid")!.at + DIMS.wallThickness / 2;
    expect(s1.approach.x).toBeGreaterThan(wallFace + DIMS.playerRadius);
    expect(a.x0 - s1.approach.x).toBeGreaterThanOrEqual(DIMS.playerRadius + 0.1);
    expect(seatById("lounger-2").approach).toEqual({ x: 17.65, z: 8.3 });
    expect(seatById("lounger-3").approach).toEqual({ x: 20.65, z: 8.3 });
    // 三个入座点都走得到（导航网格上是空的）；全局的"每个入座点从出生点可达"在 nav/nav.test.ts
    const nav = buildNav(LAYOUT);
    for (const id of ["lounger-1", "lounger-2", "lounger-3"]) expect(isFree(nav, seatById(id).approach.x, seatById(id).approach.z), id).toBe(true);
  });

  test("TERRACE: the lounger tops out under the beanbag's sea-view line, the planter under the bar stool's; the parasol is a thin pole under a canopy that clears a standing head and the glass wall", () => {
    const eye = (id: string) => seatById(id).seatHeight + DIMS.eyeSeatOffset;
    expect(TERRACE.loungerTop).toBeLessThanOrEqual(eye("bean-2") - 0.15);
    expect(TERRACE.planterTop).toBeLessThanOrEqual(eye("stool-3") - 0.15);
    expect(ob("planter").height).toBe(TERRACE.planterTop);
    expect(TERRACE.parasol.pole).toBeLessThanOrEqual(0.06);
    expect(TERRACE.parasol.clear).toBeGreaterThanOrEqual(DIMS.avatarHeight + 0.5);
    const umbrella = TERRACE_DECOR.find((d) => d.asset === "parasol")!;
    const glassFace = LAYOUT.walls.find((w) => w.id === "lounge-s")!.at + DIMS.wallThickness / 2;
    expect(umbrella.pos.z - TERRACE.parasol.radius - glassFace).toBeGreaterThanOrEqual(0.1 - 1e-9);
    for (const d of [...TERRACE_DECOR, ...OUTDOOR_DECOR]) expect(LAYOUT.decor, d.id).toContain(d);
    expect(new Set(LAYOUT.decor.map((d) => d.id)).size).toBe(LAYOUT.decor.length);
  });

  test("the two palms stand on the sand east of the terrace (x >= 24, outside the building), their feet 5 cm under the sand surface, turned differently, their trunks at least 2 m apart", () => {
    expect(OUTDOOR_DECOR.map((d) => [d.id, d.asset, d.pos.x, d.pos.z, d.yaw])).toEqual([
      ["palm-a", "palm_tree", 24.9, 11.6, 0.4],
      ["palm-b", "palm_tree", 26.4, 9.3, 2.3],
    ]);
    const east = Math.max(...LAYOUT.rooms.map((r) => r.rect.x1));
    for (const d of OUTDOOR_DECOR) {
      expect(d.pos.x, d.id).toBeGreaterThanOrEqual(24);
      expect(d.pos.x - PALM.trunkRadius, d.id).toBeGreaterThan(east + 0.5);
      const sand = SHORE.apronY - Math.max(0, d.pos.z - SHORE.apronZ) * SHORE.slope;
      expect(d.y, d.id).toBeCloseTo(sand - 0.05, 3);
      expect(d.pos.z, `${d.id} stands above the wet sand`).toBeLessThan(SHORE.shorelineZ - 2);
    }
    const [a, b] = OUTDOOR_DECOR;
    expect(Math.hypot(a!.pos.x - b!.pos.x, a!.pos.z - b!.pos.z)).toBeGreaterThanOrEqual(2);
  });
});

function rectOf(x0: number, z0: number, x1: number, z1: number): Rect {
  return { x0, z0, x1, z1 };
}

describe("critic round 2 decisions", () => {
  test("both sofa A seats look past the bar counter, at least one toward the terrace door", () => {
    const bar = LAYOUT.obstacles.find((o) => o.id === "bar-counter")!;
    const door = LAYOUT.walls.find((w) => w.id === "lounge-s")!.openings.find((o) => o.kind === "door")!;
    const seats = LAYOUT.seats.filter((s) => s.group === "sofaA");
    expect(seats).toHaveLength(2);
    for (const s of seats) expect(s.pos.x, s.id).toBeLessThan(bar.rect.x0);
    expect(seats.some((s) => s.pos.x >= door.from && s.pos.x <= door.to)).toBe(true);
  });

  test("an L-shaped bookshelf runs down the west wall behind the reading corner", () => {
    const sh = LAYOUT.obstacles.find((o) => o.id === "bookshelf-west")!;
    expect(sh.kind).toBe("shelf");
    expect(sh.height).toBeGreaterThanOrEqual(3.4);
    expect(sh.rect).toEqual({ x0: 0.1, z0: 0.55, x1: 0.55, z1: 1.9 });
  });
});

describe("M2b: shelf module, table boards, the plant and the ladder", () => {
  const ob = (id: string) => LAYOUT.obstacles.find((o) => o.id === id)!;
  const distToRect = (r: Rect, p: { x: number; z: number }) => Math.hypot(Math.max(r.x0 - p.x, p.x - r.x1, 0), Math.max(r.z0 - p.z, p.z - r.z1, 0));

  test("SHELF: the north shelf is 10 bays wide, the west one 1 bay long, both one shelf depth deep and SHELF.height tall, under the ceiling beams", () => {
    const n = ob("bookshelf");
    const w = ob("bookshelf-west");
    expect(n.rect.x1 - n.rect.x0).toBeCloseTo(10 * SHELF.bay, 3);
    expect(n.rect.z1 - n.rect.z0).toBeCloseTo(SHELF.depth, 3);
    expect(w.rect.z1 - w.rect.z0).toBeCloseTo(SHELF.bay, 3);
    expect(w.rect.x1 - w.rect.x0).toBeCloseTo(SHELF.depth, 3);
    expect(n.height).toBe(SHELF.height);
    expect(w.height).toBe(SHELF.height);
    // 梁底 = 天花板 −（梁高 − 埋进天花板的 embed）= 3.44
    const ceiling = LAYOUT.rooms.find((r) => r.id === "library")!.ceiling!;
    const beamBottom = ceiling - (TRIM.beam.height - TRIM.embed);
    expect(beamBottom).toBeCloseTo(3.44, 6);
    expect(SHELF.height).toBeLessThan(beamBottom);
  });

  test("SHELF: every level has at least 0.42 m of clear height (to the board above, the top one to the cornice), the cabinet top sits under the first level, and a book row fits a bay", () => {
    const L = SHELF.levels;
    for (let i = 0; i + 1 < L.length; i++) expect(L[i + 1]! - SHELF.board - L[i]!, `level ${i}`).toBeGreaterThanOrEqual(0.42 - 1e-9);
    expect(SHELF.height - SHELF.cornice - L[L.length - 1]!, "top level").toBeGreaterThanOrEqual(0.42 - 1e-9);
    expect(L[0]! - SHELF.cabinetTop).toBeCloseTo(0.04, 6);
    expect(SHELF.row.width).toBeLessThanOrEqual(SHELF.bay - 2 * SHELF.side);
    expect(SHELF.row.depth + SHELF.row.setback).toBeLessThanOrEqual(SHELF.depth - SHELF.back);
  });

  test("BOARDS.tableTop comes from table-a's rectangle, and table-b spans the same z (one z0 serves both)", () => {
    const a = ob("table-a").rect;
    const b = ob("table-b").rect;
    expect(BOARDS.tableTop.z0).toBe(a.z0);
    expect(BOARDS.tableTop.depth).toBeCloseTo(a.z1 - a.z0, 9);
    expect(BOARDS.tableTop.rows).toBe(5);
    expect(b.z0).toBe(a.z0);
    expect(b.z1).toBe(a.z1);
  });

  test("the monstera and the ladder keep 0.6 m from every seat and clear of every approach; the monstera stands out of the sun over its whole height", () => {
    for (const id of ["plant-monstera", "ladder"]) {
      const o = ob(id);
      expect(o, id).toBeDefined();
      for (const s of LAYOUT.seats) {
        expect(distToRect(o.rect, s.pos), `${id} vs seat ${s.id}`).toBeGreaterThanOrEqual(0.6);
        expect(distToRect(o.rect, s.approach), `${id} vs approach ${s.id}`).toBeGreaterThanOrEqual(DIMS.playerRadius + 0.1);
      }
    }
    const m = ob("plant-monstera");
    const r = m.rect;
    const pts = [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1], [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2]] as const;
    for (const [x, z] of pts) for (let y = 0; y <= m.height + 1e-9; y += 0.1) expect(sunlit(LAYOUT, { x, y, z }), `${x},${y.toFixed(1)},${z}`).toBe(false);
    // 梯子靠着北墙的书架（矩形的北沿 = 书架正面）
    expect(ob("ladder").rect.z0).toBe(ob("bookshelf").rect.z1);
  });
});
