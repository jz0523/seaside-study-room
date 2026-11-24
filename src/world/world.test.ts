import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, seatById } from "../layout";
import { SHORELINE_Z } from "../env/backdrop";
import { shellSolidAt } from "../env/sun";
import { buildGraybox, chairGeometries, hoverRingAnchor } from "./graybox";
import { Picker, seatPickRadius } from "./picking";
import { buildShell, wallBoxes } from "./shell";

const wall = (id: string) => LAYOUT.walls.find((w) => w.id === id)!;

describe("wallBoxes", () => {
  test("a solid wall is one box of full height and thickness", () => {
    expect(wallBoxes(wall("lib-n"))).toEqual([{ min: [0, 0, -0.1], max: [14, 3.6, 0.1] }]);
  });

  test("a wall along z swaps the axes", () => {
    // rail-e now has openings (see-through rail), so the solid z-axis wall under test is lounge-e
    expect(wallBoxes(wall("lounge-e"))).toEqual([{ min: [22.9, 0, 0], max: [23.1, wall("lounge-e").height, 6.5] }]);
  });

  const noBoxEntersOpening = (w: ReturnType<typeof wall>, boxes: ReturnType<typeof wallBoxes>) => {
    for (const o of w.openings)
      for (const b of boxes) {
        const overlapsAlong = b.min[0] < o.to - 1e-6 && b.max[0] > o.from + 1e-6;
        const overlapsHeight = b.min[1] < o.head - 1e-6 && b.max[1] > o.sill + 1e-6;
        expect(overlapsAlong && overlapsHeight).toBe(false);
      }
  };

  test("the see-through terrace rail is one kerb band, one handrail band and posts between sill and head", () => {
    const w = wall("rail-s");
    const boxes = wallBoxes(w);
    const o0 = w.openings[0];
    expect(boxes.filter((b) => b.min[1] === 0 && b.max[1] === o0.sill && b.min[0] === w.from && b.max[0] === w.to)).toHaveLength(1);
    expect(boxes.filter((b) => b.min[1] === o0.head && b.max[1] === w.height && b.min[0] === w.from && b.max[0] === w.to)).toHaveLength(1);
    const posts = boxes.filter((b) => b.min[1] === o0.sill && b.max[1] === o0.head);
    expect(posts).toHaveLength(w.openings.length + 1);
    expect(boxes).toHaveLength(2 + w.openings.length + 1);
    noBoxEntersOpening(w, boxes);
  });

  test("a banded wall's top face at height belongs to exactly one box", () => {
    for (const id of ["rail-s", "rail-e", "lib-s"]) {
      const w = wall(id);
      const boxes = wallBoxes(w);
      expect(boxes.filter((b) => b.max[1] === w.height), id).toHaveLength(1);
    }
  });

  test("uniform windows give continuous sill and lintel bands; no box enters an opening", () => {
    const w = wall("lib-s");
    const boxes = wallBoxes(w);
    expect(boxes).toHaveLength(1 + 1 + 5); // 窗台带 + 窗楣带 + 5 段立柱
    noBoxEntersOpening(w, boxes);
  });

  test("a door has a lintel but no sill", () => {
    const boxes = wallBoxes(wall("mid"));
    const overDoor = boxes.filter((b) => b.min[2] === 3.5 && b.max[2] === 5.9);
    expect(overDoor).toEqual([{ min: [13.9, 2.4, 3.5], max: [14.1, 3.6, 5.9] }]);
  });
});

describe("buildShell", () => {
  test("every floor faces up", () => {
    const shell = buildShell(LAYOUT);
    expect(shell.floors).toHaveLength(3);
    for (const f of shell.floors) {
      const n = f.geometry.getAttribute("normal");
      for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.9);
    }
  });
});

describe("Picker", () => {
  const shell = buildShell(LAYOUT);
  const graybox = buildGraybox(LAYOUT);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
  const picker = new Picker(camera, { floors: shell.floors, walls: [shell.walls, shell.ceilings], furniture: [graybox], seats: LAYOUT.seats });

  const look = (from: [number, number, number], to: [number, number, number], up: [number, number, number] = [0, 1, 0]) => {
    camera.up.set(...up);
    camera.position.set(...from);
    camera.lookAt(...to);
    camera.updateMatrixWorld(true);
    return picker.pick(0, 0);
  };

  test("looking down at a chair picks its seat", () => {
    expect(look([1.6, 3, 8.85], [1.6, 0, 8.85], [0, 0, -1])).toEqual({ kind: "seat", seatId: "win-1" });
  });

  test("looking down at open floor picks the floor point", () => {
    const p = look([1.2, 3, 6.5], [1.2, 0, 6.5], [0, 0, -1]);
    expect(p?.kind).toBe("floor");
    if (p?.kind === "floor") {
      expect(p.point.x).toBeCloseTo(1.2);
      expect(p.point.z).toBeCloseTo(6.5);
    }
  });

  test("a wall or a table top picks nothing", () => {
    expect(look([3, 1.5, 6.8], [0, 1.5, 6.8])).toBeNull();
    expect(look([4.6, 3, 5.0], [4.6, 0, 5.0], [0, 0, -1])).toBeNull();
  });

  test("a seat hidden behind a wall is not picked", () => {
    // 从休息室隔着中墙的实心段（门洞南侧）看向自习室长桌 B 的座位
    expect(look([15.5, 1.0, 6.0], [10.6, 0.6, 5.95])).toBeNull();
  });

  const down = (x: number, z: number, y = 3) => look([x, y, z], [x, 0, z], [0, 0, -1]);
  const slabCentre = (id: string): [number, number, number] => {
    const s = seatById(id);
    return [s.pos.x, s.seatHeight - 0.03, s.pos.z];
  };

  test("an oblique ray through a chair's empty air picks the floor, not the seat", () => {
    const p = look([1.2, 1.5, 8.85], [2.0, 0, 8.85]);
    expect(p?.kind).toBe("floor");
    if (p?.kind === "floor") expect(p.point.x).toBeCloseTo(2.0);
  });

  test("dense seats: each ray at a long-table chair picks that chair, never a neighbour", () => {
    for (const id of ["tblA-n-1", "tblA-n-2", "tblA-n-3"]) {
      expect(look([4.6, 2.2, 1.8], slabCentre(id))).toEqual({ kind: "seat", seatId: id });
    }
  });

  test("every chair-type seat is pickable from straight above", () => {
    const chairs = LAYOUT.seats.filter((s) => ["win", "tblA", "tblB", "read", "stool"].includes(s.group));
    expect(chairs).toHaveLength(27); // 8 win + 6 tblA + 6 tblB + 4 read + 3 stool
    for (const s of chairs) {
      const [x, y, z] = slabCentre(s.id);
      expect(look([x, y + 2, z], [x, y, z], [0, 0, -1])).toEqual({ kind: "seat", seatId: s.id });
    }
  });

  test("sofas, bean bags and loungers pick their seat from above", () => {
    for (const s of LAYOUT.seats.filter((q) => ["sofaA", "sofaB", "bean", "lounger"].includes(q.group))) {
      expect(down(s.pos.x, s.pos.z)).toEqual({ kind: "seat", seatId: s.id });
    }
    for (const id of ["lounger-1", "lounger-2", "lounger-3"]) {
      const s = seatById(id);
      expect(down(s.pos.x, s.pos.z + 0.8)).toEqual({ kind: "seat", seatId: id });
    }
    const a = down(20.0, 0.75);
    expect(a?.kind === "seat" && ["sofaA-1", "sofaA-2"].includes(a.seatId)).toBe(true);
    const b = down(14.65, 2.2);
    expect(b?.kind === "seat" && ["sofaB-1", "sofaB-2"].includes(b.seatId)).toBe(true);
  });

  test("table tops never pick a chair", () => {
    // 长桌 A：x 2.8–6.4，z 4.45–5.55；椅子在 x = 3.4 / 4.6 / 5.8，桌子两侧
    for (const x of [3.4, 4.6, 5.8])
      for (const z of [4.5, 5.5]) expect(down(x, z)).toBeNull();
  });

  test("floor beside a chair is a floor pick", () => {
    const s = seatById("win-1");
    const p = down(s.pos.x + 0.45, s.pos.z);
    expect(p?.kind).toBe("floor");
  });
});

describe("seatPickRadius", () => {
  test("documented values per group", () => {
    expect(seatPickRadius(seatById("win-1"))).toBe(0.35);
    expect(seatPickRadius(seatById("tblA-n-1"))).toBe(0.35);
    expect(seatPickRadius(seatById("tblB-s-2"))).toBe(0.35);
    expect(seatPickRadius(seatById("read-w"))).toBe(0.35);
    expect(seatPickRadius(seatById("stool-1"))).toBe(0.35);
    expect(seatPickRadius(seatById("bean-1"))).toBe(0.5);
    expect(seatPickRadius(seatById("sofaA-1"))).toBe(0.75);
    expect(seatPickRadius(seatById("sofaB-1"))).toBe(0.75);
    expect(seatPickRadius(seatById("lounger-1"))).toBe(1.15);
  });
});

describe("shell vs analytic model", () => {
  test("rendered wall boxes and ceiling slabs agree with shellSolidAt", () => {
    const boxes = LAYOUT.walls.flatMap(wallBoxes);
    for (const r of LAYOUT.rooms)
      if (r.ceiling !== null)
        boxes.push({ min: [r.rect.x0, r.ceiling, r.rect.z0], max: [r.rect.x1, r.ceiling + 0.2, r.rect.z1] });
    const EPS = 0.002;
    const inside = (b: { min: number[]; max: number[] }, p: number[], e: number) => p.every((v, i) => v > b.min[i]! - e && v < b.max[i]! + e);
    let seed = 12345;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let checked = 0;
    for (let n = 0; n < 4000; n++) {
      const p = [-0.3 + rnd() * 23.6, 0.05 + rnd() * 3.85, -0.3 + rnd() * 10.6];
      const grown = boxes.some((b) => inside(b, p, EPS));
      const shrunk = boxes.some((b) => inside(b, p, -EPS));
      if (grown !== shrunk) continue; // 离某个面 2 mm 以内
      checked++;
      expect(shellSolidAt(LAYOUT, { x: p[0]!, y: p[1]!, z: p[2]! }), `point ${p.join(", ")}`).toBe(shrunk);
    }
    expect(checked).toBeGreaterThan(3500);
  });
});

describe("budget guard", () => {
  test("shell is 5 meshes, graybox 1, under 5000 triangles", () => {
    const shell = buildShell(LAYOUT);
    const gray = buildGraybox(LAYOUT);
    expect(shell.group.children).toHaveLength(5);
    const meshes = [...(shell.group.children as THREE.Mesh[]), gray];
    const tris = meshes.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3, 0);
    expect(tris).toBeLessThan(5000);
  });
});

describe("hoverRingAnchor", () => {
  test("sofa, bean and lounger seats anchor at the approach point; chairs at the seat", () => {
    for (const group of ["sofaA", "sofaB", "bean", "lounger"]) {
      const s = LAYOUT.seats.find((x) => x.group === group)!;
      expect(s, group).toBeDefined();
      expect(hoverRingAnchor(s), group).toEqual(s.approach);
    }
    for (const group of ["win", "tblA", "read", "stool"]) {
      const s = LAYOUT.seats.find((x) => x.group === group);
      if (s) expect(hoverRingAnchor(s), group).toEqual(s.pos);
    }
    expect(hoverRingAnchor(seatById("win-4"))).toEqual(seatById("win-4").pos);
  });
});

describe("critic round 1: low window chairs and close shoreline", () => {
  test("no vertex of a window chair rises above the counter top", () => {
    for (const s of LAYOUT.seats.filter((s) => s.group === "win")) {
      let top = 0;
      let n = 0;
      for (const g of chairGeometries(s)) {
        const pos = g.getAttribute("position");
        for (let i = 0; i < pos.count; i++) {
          top = Math.max(top, pos.getY(i));
          n++;
          expect(Math.hypot(pos.getX(i) - s.pos.x, pos.getZ(i) - s.pos.z), s.id).toBeLessThanOrEqual(0.35);
        }
      }
      expect(n).toBeGreaterThan(0);
      expect(top, s.id).toBeLessThanOrEqual(DIMS.tableHeight + 1e-9);
    }
  });

  test("the graybox mesh has no window-chair vertex above the counter top", () => {
    const pos = buildGraybox(LAYOUT).geometry.getAttribute("position");
    const counter = LAYOUT.obstacles.find((o) => o.id === "counter-window")!;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const near = LAYOUT.seats.some((s) => s.group === "win" && Math.hypot(x - s.pos.x, z - s.pos.z) <= 0.35);
      const inCounter = x >= counter.rect.x0 - 1e-6 && x <= counter.rect.x1 + 1e-6 && z >= counter.rect.z0 - 1e-6 && z <= counter.rect.z1 + 1e-6;
      if (near && !inCounter && y > 0.05) expect(y).toBeLessThanOrEqual(DIMS.tableHeight + 1e-9);
    }
  });

  test("the shoreline is 3 to 6 m beyond the south wall", () => {
    const south = LAYOUT.walls.find((w) => w.id === "lib-s")!.at;
    expect(SHORELINE_Z - south).toBeGreaterThanOrEqual(3);
    expect(SHORELINE_Z - south).toBeLessThanOrEqual(6);
  });
});
