import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, SHORE, TRIM, seatById } from "../layout";
import { shellSolidAt } from "../env/sun";
import { buildGraybox, chairGeometries } from "./graybox";
import { hoverRingAnchor } from "./hover";
import { type AssetLibrary } from "./assets";
import { buildPickIndex } from "./pick";
import { Picker, seatFurnitureIds } from "./picking";
import { type Placement } from "./placements";
import { buildShell, wallBoxes, wallSurface } from "./shell";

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
  const graybox = buildGraybox(LAYOUT).mesh;
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
  const picker = new Picker(camera, { floors: shell.floors, walls: [...shell.walls, shell.ceilings], furniture: [graybox], seats: LAYOUT.seats });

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

  test("picks a seat when the furniture is a group of child meshes", () => {
    const seatA = LAYOUT.seats.find((s) => s.id === "tblA-n-2")!;
    const child = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.44));
    child.position.set(seatA.pos.x, seatA.seatHeight, seatA.pos.z);
    const group = new THREE.Group();
    group.add(child);
    group.updateMatrixWorld(true);
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
    cam.position.set(seatA.pos.x, 3, seatA.pos.z + 0.01);
    cam.lookAt(seatA.pos.x, seatA.seatHeight, seatA.pos.z);
    cam.updateMatrixWorld(true);
    const groupPicker = new Picker(cam, { floors: [], walls: [], furniture: [group], seats: LAYOUT.seats });
    expect(groupPicker.pick(0, 0)).toEqual({ kind: "seat", seatId: "tblA-n-2" });
  });

  test("a wall or a table top picks nothing", () => {
    expect(look([3, 1.5, 6.8], [0, 1.5, 6.8])).toBeNull();
    expect(look([4.6, 3, 5.0], [4.6, 0, 5.0], [0, 0, -1])).toBeNull();
  });

  // 真模型（家具批次）不走 Raycaster：Picker 用批次的拾取索引（world/pick.ts）求最近命中，再和 Raycaster 对外壳 / 灰盒的第一个命中比远近。
  describe("furniture batch through the pick index", () => {
    const chair = (): AssetLibrary => new Map([["chair_spindle_low", [{ slot: "woodHoney", geometry: new THREE.BoxGeometry(0.42, 0.42, 0.42).toNonIndexed().translate(0, 0.21, 0), cast: true }]]]);
    const at = (x: number, z: number): Placement => ({ asset: "chair_spindle_low", x, y: 0, z, yaw: 0.4, replaces: null });
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
    const pickWith = (placements: Placement[], from: [number, number, number], to: [number, number, number], up: [number, number, number] = [0, 1, 0]) => {
      const p = new Picker(cam, { floors: shell.floors, walls: [...shell.walls, shell.ceilings], furniture: [], batch: buildPickIndex(chair(), placements), seats: LAYOUT.seats });
      cam.up.set(...up);
      cam.position.set(...from);
      cam.lookAt(...to);
      cam.updateMatrixWorld(true);
      return p.pick(0, 0);
    };
    const win1 = seatById("win-1");

    test("a batch chair in front of the floor picks its seat (the batch hit is nearer than the floor behind it)", () => {
      expect(pickWith([at(win1.pos.x, win1.pos.z)], [win1.pos.x, 3, win1.pos.z], [win1.pos.x, 0, win1.pos.z], [0, 0, -1])).toEqual({ kind: "seat", seatId: "win-1" });
      // 同一条视线、没有那把椅子：打到的是地面
      expect(pickWith([], [win1.pos.x, 3, win1.pos.z], [win1.pos.x, 0, win1.pos.z], [0, 0, -1])?.kind).toBe("floor");
    });

    test("with seatFurniture given, only furniture that replaces a seat (or a sofa / lounger) maps to a seat: a table inside a lounger's 1.15 m pick radius picks nothing", () => {
      // 小圆桌靠 lounger-2 的那一侧：离它的座位约 0.6 m，在躺椅的拾取半径（1.15）之内。M2c 合并前审查：点小圆桌会坐到躺椅上。
      const l2 = seatById("lounger-2");
      const x = l2.pos.x - 0.5;
      const z = l2.pos.z - 0.3;
      const ids = seatFurnitureIds(LAYOUT);
      expect(ids.has("lounger-2") && ids.has("sofa-a") && ids.has("win-1")).toBe(true);
      expect(ids.has("patio-table") || ids.has("tea-counter") || ids.has("table-a")).toBe(false);
      const pickAs = (replaces: string | null, seatFurniture?: ReadonlySet<string>) => {
        const index = buildPickIndex(chair(), [{ asset: "chair_spindle_low", x, y: 0, z, yaw: 0, replaces }]);
        const p = new Picker(cam, { floors: shell.floors, walls: [...shell.walls, shell.ceilings], furniture: [], batch: index, seatFurniture, seats: LAYOUT.seats });
        cam.up.set(0, 0, -1);
        cam.position.set(x, 3, z);
        cam.lookAt(x, 0, z);
        cam.updateMatrixWorld(true);
        return p.pick(0, 0);
      };
      expect(pickAs("patio-table", ids)).toBeNull();
      expect(pickAs(null, ids)).toBeNull(); // 摆件（桌上的茶杯）同理
      expect(pickAs("lounger-2", ids)).toEqual({ kind: "seat", seatId: "lounger-2" });
      expect(pickAs("patio-table")).toEqual({ kind: "seat", seatId: "lounger-2" }); // 不给集合 = 不筛（旧行为）
    });

    test("batch furniture that is not within a seat's pick radius picks nothing, not the floor under it", () => {
      expect(pickWith([], [1.2, 3, 6.5], [1.2, 0, 6.5], [0, 0, -1])?.kind).toBe("floor");
      expect(pickWith([at(1.2, 6.5)], [1.2, 3, 6.5], [1.2, 0, 6.5], [0, 0, -1])).toBeNull();
    });

    test("a batch chair behind a wall is not picked (the wall is the first hit); from inside the room the same chair is", () => {
      // 长桌 B 上离 (10.6, 5.95) 最近的座位：从休息室隔着中墙的实心段看过去，和从自习室里看过去
      const seat = LAYOUT.seats.reduce((a, b) => (Math.hypot(b.pos.x - 10.6, b.pos.z - 5.95) < Math.hypot(a.pos.x - 10.6, a.pos.z - 5.95) ? b : a));
      const target: [number, number, number] = [seat.pos.x, 0.3, seat.pos.z];
      expect(pickWith([at(seat.pos.x, seat.pos.z)], [15.5, 1.0, seat.pos.z + 0.05], target)).toBeNull();
      expect(pickWith([at(seat.pos.x, seat.pos.z)], [seat.pos.x + 1.5, 1.0, seat.pos.z + 0.05], target)).toEqual({ kind: "seat", seatId: seat.id });
    });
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
    // 每把桌边的椅子：取离它最近的那条桌沿内侧 1 cm 的点（最容易落进拾取半径的地方），从正上方拾取必须是空
    const tables = LAYOUT.obstacles.filter((o) => o.kind === "table" && o.id.startsWith("table-"));
    const chairs = LAYOUT.seats.filter((q) => q.group === "tblA" || q.group === "tblB");
    expect(chairs.length).toBeGreaterThan(0);
    for (const c of chairs) {
      const t = tables.find((o) => c.pos.x > o.rect.x0 && c.pos.x < o.rect.x1)!;
      const x = Math.min(Math.max(c.pos.x, t.rect.x0 + 0.01), t.rect.x1 - 0.01);
      const z = Math.min(Math.max(c.pos.z, t.rect.z0 + 0.01), t.rect.z1 - 0.01);
      expect(down(x, z), `${c.id} vs ${t.id} edge at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBeNull();
    }
  });

  test("floor beside a chair is a floor pick", () => {
    const s = seatById("win-1");
    const p = down(s.pos.x + 0.45, s.pos.z);
    expect(p?.kind).toBe("floor");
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

describe("wallSurface (exterior faces only)", () => {
  type B = { min: number[]; max: number[] };
  const inBox = (b: B, p: number[]) => p.every((v, i) => v > b.min[i]! && v < b.max[i]!);
  const mulberry = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const tris = (g: THREE.BufferGeometry) => {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const out: Array<{ a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; stored: THREE.Vector3 }> = [];
    for (let i = 0; i < p.count; i += 3)
      out.push({
        a: new THREE.Vector3().fromBufferAttribute(p, i),
        b: new THREE.Vector3().fromBufferAttribute(p, i + 1),
        c: new THREE.Vector3().fromBufferAttribute(p, i + 2),
        stored: new THREE.Vector3().fromBufferAttribute(n, i),
      });
    return out;
  };

  test("every triangle separates solid from air, with the normal pointing into the air", () => {
    for (const w of LAYOUT.walls) {
      const boxes = wallBoxes(w);
      for (const t of tris(wallSurface(w))) {
        const n = new THREE.Vector3().subVectors(t.b, t.a).cross(new THREE.Vector3().subVectors(t.c, t.a)).normalize();
        expect(n.dot(t.stored), `${w.id} winding vs stored normal`).toBeGreaterThan(0.999);
        const c = new THREE.Vector3().add(t.a).add(t.b).add(t.c).divideScalar(3);
        const out = c.clone().addScaledVector(n, 0.002).toArray();
        const inn = c.clone().addScaledVector(n, -0.002).toArray();
        expect(boxes.some((b) => inBox(b, out)), `${w.id} air side at ${c.toArray()}`).toBe(false);
        expect(boxes.some((b) => inBox(b, inn)), `${w.id} solid side at ${c.toArray()}`).toBe(true);
      }
    }
  });

  const dir = new THREE.Vector3(0.5377, 0.6113, 0.5806).normalize();
  const crossings = (o: THREE.Vector3, ts: ReturnType<typeof tris>) => {
      let n = 0;
      const e1 = new THREE.Vector3();
      const e2 = new THREE.Vector3();
      const pv = new THREE.Vector3();
      const tv = new THREE.Vector3();
      const qv = new THREE.Vector3();
      for (const t of ts) {
        e1.subVectors(t.b, t.a);
        e2.subVectors(t.c, t.a);
        pv.crossVectors(dir, e2);
        const det = e1.dot(pv);
        if (Math.abs(det) < 1e-12) continue;
        tv.subVectors(o, t.a);
        const u = tv.dot(pv) / det;
        if (u < 0 || u > 1) continue;
        qv.crossVectors(tv, e1);
        const v = dir.dot(qv) / det;
        if (v < 0 || u + v > 1) continue;
        if (e2.dot(qv) / det > 0) n++;
      }
      return n;
  };
  test("ray parity equals the box model (the surface is closed and encloses the same solid)", () => {
    const rnd = mulberry(777);
    let checked = 0;
    for (const w of LAYOUT.walls) {
      const boxes = wallBoxes(w);
      const ts = tris(wallSurface(w));
      const lo = [Math.min(...boxes.map((b) => b.min[0]!)) - 0.3, -0.3, Math.min(...boxes.map((b) => b.min[2]!)) - 0.3];
      const hi = [Math.max(...boxes.map((b) => b.max[0]!)) + 0.3, w.height + 0.3, Math.max(...boxes.map((b) => b.max[2]!)) + 0.3];
      for (let i = 0; i < 3000; i++) {
        const p = lo.map((l, k) => l + rnd() * (hi[k]! - l));
        const nearFace = boxes.some((b) => p.every((v, k) => v > b.min[k]! - 0.001 && v < b.max[k]! + 0.001) && !p.every((v, k) => v > b.min[k]! + 0.001 && v < b.max[k]! - 0.001));
        if (nearFace) continue;
        const odd = crossings(new THREE.Vector3(...(p as [number, number, number])), ts) % 2 === 1;
        expect(odd, `${w.id} point ${p.join(", ")}`).toBe(boxes.some((b) => inBox(b, p)));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(LAYOUT.walls.length * 2000);
  });

  // 白漆木栏杆（railTop）：实体 = 盒子并集减去扶手两条长边的 45° 倒角楔，再加上立柱帽
  describe("rail walls with the chamfered handrail and post caps (railTop)", () => {
    const R = TRIM.railTop;
    const half = DIMS.wallThickness / 2;
    const railWalls = LAYOUT.walls.filter((w) => w.finish === "rail");
    // 局部坐标 (u 沿墙, y, n 垂直墙面) 里的实体判定
    const local = (w: (typeof railWalls)[number], p: number[]): [number, number, number] => (w.axis === "x" ? [p[0]!, p[1]!, p[2]! - w.at] : [p[2]!, p[1]!, p[0]! - w.at]);
    const capsOf = (w: (typeof railWalls)[number]) => {
      const bounds = [w.from, ...w.openings.flatMap((o) => [o.from, o.to]), w.to];
      const out: Array<[number, number]> = [];
      for (let i = 0; i < bounds.length; i += 2) if (bounds[i + 1]! - bounds[i]! > 1e-6) out.push([Math.max(w.from, bounds[i]! - R.capMargin), Math.min(w.to, bounds[i + 1]! + R.capMargin)]);
      return out;
    };
    const solidRail = (w: (typeof railWalls)[number], p: number[]) => {
      const [u, y, n] = local(w, p);
      const inBoxes = wallBoxes(w).some((b) => inBox(b, p));
      if (inBoxes && Math.abs(n) + y > half - R.chamfer + w.height) return false; // 倒角楔
      if (inBoxes) return true;
      return y > w.height && y < w.height + R.capHeight && Math.abs(n) < R.capHalfDepth && capsOf(w).some(([a, b]) => u > a && u < b);
    };
    test("there are rail walls, and every one gets one cap per post (the posts between and beside the openings)", () => {
      expect(railWalls.map((w) => w.id)).toEqual(["rail-s", "rail-e"]);
      for (const w of railWalls) expect(capsOf(w)).toHaveLength(w.openings.length + 1);
    });
    test("every triangle separates solid from air with the normal pointing into the air", () => {
      for (const w of railWalls)
        for (const t of tris(wallSurface(w, { railTop: true }))) {
          const n = new THREE.Vector3().subVectors(t.b, t.a).cross(new THREE.Vector3().subVectors(t.c, t.a)).normalize();
          expect(n.dot(t.stored), `${w.id} winding vs stored normal`).toBeGreaterThan(0.999);
          const c = new THREE.Vector3().add(t.a).add(t.b).add(t.c).divideScalar(3);
          expect(solidRail(w, c.clone().addScaledVector(n, 0.002).toArray()), `${w.id} air side at ${c.toArray()}`).toBe(false);
          expect(solidRail(w, c.clone().addScaledVector(n, -0.002).toArray()), `${w.id} solid side at ${c.toArray()}`).toBe(true);
        }
    });
    test("ray parity equals the chamfered solid (closed surface, no internal faces)", () => {
      const rnd = mulberry(4242);
      let checked = 0;
      for (const w of railWalls) {
        const ts = tris(wallSurface(w, { railTop: true }));
        const lo = w.axis === "x" ? [w.from - 0.3, -0.3, w.at - 0.4] : [w.at - 0.4, -0.3, w.from - 0.3];
        const hi = w.axis === "x" ? [w.to + 0.3, w.height + 0.3, w.at + 0.4] : [w.at + 0.4, w.height + 0.3, w.to + 0.3];
        for (let i = 0; i < 6000; i++) {
          const p = lo.map((l, k) => l + rnd() * (hi[k]! - l));
          // 离任何面 1 mm 以内的点不判（浮点）：用一圈 ±1 mm 的探点要求结论一致
          const probes = [[0.001, 0, 0], [-0.001, 0, 0], [0, 0.001, 0], [0, -0.001, 0], [0, 0, 0.001], [0, 0, -0.001]].map((d) => solidRail(w, p.map((v, k) => v + d[k]!)));
          if (probes.some((q) => q !== solidRail(w, p))) continue;
          expect(crossings(new THREE.Vector3(...(p as [number, number, number])), ts) % 2 === 1, `${w.id} point ${p.join(", ")}`).toBe(solidRail(w, p));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(8000);
    });
    test("the handrail's top is narrower than the wall by the chamfer on each side, and the caps rise capHeight above it", () => {
      const geo = wallSurface(railWalls[0]!, { railTop: true });
      const pos = geo.getAttribute("position");
      let maxY = -1;
      let flatTopMaxHalf = 0;
      for (let i = 0; i < pos.count; i++) {
        maxY = Math.max(maxY, pos.getY(i));
        if (Math.abs(pos.getY(i) - railWalls[0]!.height) < 1e-6) flatTopMaxHalf = Math.max(flatTopMaxHalf, Math.abs(pos.getZ(i) - railWalls[0]!.at));
      }
      expect(maxY).toBeCloseTo(railWalls[0]!.height + R.capHeight, 6);
      expect(flatTopMaxHalf).toBeCloseTo(half - R.chamfer, 6);
    });
    test("every vertical face of a cap is at least 2 cm tall (it casts: the shadow pass renders back faces)", () => {
      expect(R.capHeight).toBeGreaterThanOrEqual(0.02);
      expect(R.chamfer).toBeGreaterThanOrEqual(0.015);
    });
  });

  test("the wall mesh has fewer triangles than the old merged boxes (468)", () => {
    // 面算法本身的三角面数（栏杆的倒角和立柱帽是渲染时另加的装饰，单独核对）
    const triCount = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    const count = LAYOUT.walls.reduce((a, w) => a + triCount(wallSurface(w)), 0);
    console.log("wall mesh triangles:", count);
    expect(count).toBeLessThan(468);
    const trimmed = LAYOUT.walls.filter((w) => w.finish === "rail").reduce((a, w) => a + triCount(wallSurface(w, { railTop: true })) - triCount(wallSurface(w)), 0);
    console.log("rail chamfer + caps extra triangles:", trimmed);
    expect(trimmed).toBeLessThan(200);
  });
});

describe("budget guard", () => {
  test("shell is 6 meshes (two wall finishes, ceilings, three floors), graybox 1 plus its outline hull, under 5000 triangles", () => {
    const shell = buildShell(LAYOUT);
    const { mesh: gray, outline } = buildGraybox(LAYOUT);
    expect(shell.group.children).toHaveLength(6);
    const meshes = [...(shell.group.children as THREE.Mesh[]), gray, outline];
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

  test("the graybox comes with an outline hull with the same triangle count, and the hull is not the solid mesh", () => {
    const { mesh, outline } = buildGraybox(LAYOUT);
    expect(outline).not.toBe(mesh);
    expect(outline.name).toBe("outline");
    // 实体是带索引的，外壳是展开的：比三角形数
    expect(outline.geometry.getAttribute("position").count / 3).toBe(mesh.geometry.index!.count / 3);
    expect(outline.castShadow).toBe(false);
  });

  test("the graybox mesh has no window-chair vertex above the counter top", () => {
    const pos = buildGraybox(LAYOUT).mesh.geometry.getAttribute("position");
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
    expect(SHORE.shorelineZ - south).toBeGreaterThanOrEqual(3);
    expect(SHORE.shorelineZ - south).toBeLessThanOrEqual(6);
  });
});
