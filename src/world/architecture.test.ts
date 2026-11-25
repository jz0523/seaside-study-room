import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DIMS, LAYOUT, TRIM } from "../layout";
import { CEILING_CLEARANCE } from "../camera/math";
import { SLOTS } from "../env/palette";
import { buildNav } from "../nav/nav";
import { projectToFrame, rayThroughFrame, sceneProbes } from "../app/probes";
import { shotPose } from "../app/shots";
import { architectureBoxes, buildArchitecture, wallRuns, type ArchBox } from "./architecture";
import { wallBoxes, type Box } from "./shell";

const HALF = DIMS.wallThickness / 2;
const E = TRIM.embed;
const boxes = architectureBoxes(LAYOUT);
const byPart = (p: string, list: ArchBox[] = boxes) => list.filter((b) => b.part === p);

type AnyBox = { min: readonly number[]; max: readonly number[] };
/** 两个盒子在三个轴上的重叠长度（负数是间隙）。 */
const overlaps = (a: AnyBox, b: AnyBox) => [0, 1, 2].map((k) => Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!));

/**
 * 两个盒子接触关系里对阴影有害的情形（容差 1e-6）。
 * 缝：只在一根轴上分开且间隙 < E，另两根轴上有正的重叠；浅插：三根轴都重叠、最小重叠 < E；
 * 相接（某根轴上重叠为 0、另两根为正）：allowAbut 时允许（细部之间背靠背），对墙不允许（与墙面共面）。
 * 只沿棱或角相邻（两根以上轴分开，或只有一根轴有正重叠）不算。
 */
function contactIssue(a: AnyBox, b: AnyBox, allowAbut: boolean): string | null {
  const o = overlaps(a, b);
  const sep = o.filter((v) => v < -1e-6);
  const pos = o.filter((v) => v > 1e-6).length;
  if (sep.length >= 2) return null;
  if (sep.length === 1) return -sep[0]! < E - 1e-6 && pos === 2 ? `slit of ${(-sep[0]!).toFixed(4)} m` : null;
  const m = Math.min(...o);
  if (m <= 1e-6) return pos < 2 ? null : allowAbut ? null : "touches the host surface";
  return m < E - 1e-6 ? `shallow overlap of ${m.toFixed(4)} m` : null;
}

describe("wainscot boards (the plate has its own slot and carries its real joints)", () => {
  test("every plate box is woodWainscot and carries (axis, origin, pitch) so that the joints sit on its battens", () => {
    const plates = byPart("wainscot-plate");
    expect(plates.length).toBeGreaterThan(4);
    const battens = byPart("wainscot-batten");
    for (const p of plates) {
      expect(p.slot).toBe("woodWainscot");
      expect(p.board, "plate has board info").toBeDefined();
      const { axisX, origin, pitch } = p.board!;
      const k = axisX ? 0 : 2;
      const o = axisX ? 2 : 0;
      expect(pitch).toBeGreaterThan(0.45);
      expect(pitch).toBeLessThan(0.75);
      // 同一面墙上、落在这块底板范围内的板条，中心都在 origin + pitch × (k + 0.5)
      const wallAt = (p.min[o]! + p.max[o]!) / 2;
      const mine = battens.filter((b) => Math.abs((b.min[o]! + b.max[o]!) / 2 - wallAt) < 0.05 && b.min[k]! >= p.min[k]! - 1e-6 && b.max[k]! <= p.max[k]! + 1e-6);
      expect(mine.length, "battens on this plate").toBeGreaterThan(0);
      for (const b of mine) {
        const c = (b.min[k]! + b.max[k]!) / 2;
        const idx = (c - origin) / pitch - 0.5;
        expect(Math.abs(idx - Math.round(idx)), `batten at ${c.toFixed(3)} on the joint grid`).toBeLessThan(1e-4);
      }
    }
  });
  test("the aBoard attribute is written per vertex on the woodWainscot mesh only", () => {
    const g = buildArchitecture(LAYOUT);
    for (const m of g.children as THREE.Mesh[]) {
      const a = m.geometry.getAttribute("aBoard");
      if (m.name === "arch-woodWainscot") {
        expect(a, "aBoard").toBeDefined();
        expect(a!.itemSize).toBe(4);
        expect(a!.count).toBe(m.geometry.getAttribute("position").count);
        for (let i = 0; i < a!.count; i++) expect(a!.getW(i)).toBe(0.5);
      } else expect(a, m.name).toBeUndefined();
    }
  });
});

describe("architectureBoxes", () => {
  test("every box has a positive volume and a known palette slot", () => {
    expect(boxes.length).toBeGreaterThan(100);
    for (const b of boxes) {
      for (let k = 0; k < 3; k++) expect(b.max[k]! - b.min[k]!, `${b.part} axis ${k}`).toBeGreaterThan(1e-6);
      expect(Object.keys(SLOTS), b.part).toContain(b.slot);
    }
  });

  test("is a pure function: the same layout gives the same boxes", () => {
    expect(architectureBoxes(LAYOUT)).toEqual(architectureBoxes(LAYOUT));
  });

  test("shadow casters are at least 2 cm thick; only the brass rod and brackets do not cast", () => {
    for (const b of boxes) {
      if (b.cast) for (let k = 0; k < 3; k++) expect(b.max[k]! - b.min[k]!, `${b.part} axis ${k}`).toBeGreaterThanOrEqual(0.02 - 1e-9);
      else expect(["rod", "bracket"], b.part).toContain(b.part);
    }
    expect(byPart("rod").every((b) => b.slot === "brass" && !b.cast)).toBe(true);
  });

  // 2. 视线净空：洞口里（横档以下）只有两侧的框条和（若有）竖梃
  describe("window sightlines", () => {
    const windows = LAYOUT.walls
      .filter((w) => w.finish !== "rail")
      .flatMap((w) => w.openings.filter((o) => o.kind === "window").map((o) => ({ w, o })));

    test("there are windows to check", () => expect(windows.length).toBe(4 + 1 + 2));

    test.each(windows)("$w.id window $o.from–$o.to: only side jambs and slim mullions stand in the opening below the transom", ({ w, o }) => {
      const mullions: Array<[number, number]> = [];
      for (let y = o.sill + 0.06; y <= 2.4 + 1e-9; y += 0.05) {
        // 这一高度上、落在墙厚范围内、与洞口沿墙方向有交的所有盒子，截到洞口内
        const spans = boxes
          .filter((b) => {
            const [lo, hi, n0, n1] = w.axis === "x" ? [b.min[0], b.max[0], b.min[2], b.max[2]] : [b.min[2], b.max[2], b.min[0], b.max[0]];
            return b.min[1] < y && b.max[1] > y && n0 < w.at + HALF + 0.05 && n1 > w.at - HALF - 0.05 && hi > o.from + 1e-6 && lo < o.to - 1e-6;
          })
          .map((b) => {
            const [lo, hi] = w.axis === "x" ? [b.min[0], b.max[0]] : [b.min[2], b.max[2]];
            return [Math.max(lo, o.from), Math.min(hi, o.to)] as [number, number];
          })
          .sort((p, q) => p[0] - q[0]);
        const merged: Array<[number, number]> = [];
        for (const sp of spans) {
          const last = merged.at(-1);
          if (last && sp[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], sp[1]);
          else merged.push([sp[0], sp[1]]);
        }
        const interior = merged.filter(([a, b]) => a > o.from + 1e-6 && b < o.to - 1e-6);
        for (const [a, b] of merged) {
          const atEdge = a <= o.from + 1e-6 || b >= o.to - 1e-6;
          expect(b - a, `y=${y.toFixed(2)} bar at ${a.toFixed(3)}–${b.toFixed(3)}`).toBeLessThanOrEqual(atEdge ? 0.075 + 1e-9 : 0.05 + 1e-9);
        }
        if (y === o.sill + 0.06) mullions.push(...interior);
        expect(interior.length, `y=${y.toFixed(2)}`).toBe(mullions.length);
      }
      if (w.id === "lib-s") {
        // 自习室南窗：正中一根，两个座位在中心 ± 0.55 m，竖梃正好在两人之间
        expect(mullions).toHaveLength(1);
        const [a, b] = mullions[0]!;
        expect((a + b) / 2, "mullion centre").toBeCloseTo((o.from + o.to) / 2, 2);
        expect(Math.abs((a + b) / 2 - (o.from + o.to) / 2)).toBeLessThanOrEqual(0.01);
        expect(b - a).toBeLessThanOrEqual(TRIM.mullion.width + 1e-9);
      }
    });

    test("the south windows have a transom at y 2.45 spanning the opening and no other bar above the sill board", () => {
      const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
      const transoms = byPart("transom");
      expect(transoms).toHaveLength(south.openings.length);
      for (const t of transoms) {
        expect((t.min[1] + t.max[1]) / 2).toBeCloseTo(TRIM.transom.y, 6);
        expect(t.max[1] - t.min[1]).toBeCloseTo(TRIM.transom.section, 6);
      }
    });
  });

  // 3. 不侵占走道
  test("below 2 m nothing stands more than 5 cm proud of its wall (the wainscot at most 3.5 cm)", () => {
    for (const b of boxes) {
      if (b.min[1] >= 2.0) continue;
      let best = Infinity;
      for (const w of LAYOUT.walls) {
        const [lo, hi, n0, n1] = w.axis === "x" ? [b.min[0], b.max[0], b.min[2], b.max[2]] : [b.min[2], b.max[2], b.min[0], b.max[0]];
        if (hi <= w.from - 0.2 || lo >= w.to + 0.2) continue;
        if (n1 <= w.at - HALF - 0.06 || n0 >= w.at + HALF + 0.06) continue;
        best = Math.min(best, Math.max(n1 - (w.at + HALF), w.at - HALF - n0, 0));
      }
      expect(best, `${b.part} at ${b.min.join(",")}`).toBeLessThanOrEqual(0.05 + 1e-9);
      if (b.part.startsWith("wainscot")) expect(best, b.part).toBeLessThanOrEqual(0.035 + 1e-9);
    }
  });

  // 4. 阴影规则
  describe("shadow rules", () => {
    const hosts: Box[] = [
      ...LAYOUT.walls.flatMap(wallBoxes),
      ...LAYOUT.rooms.flatMap((r) => (r.ceiling === null ? [] : [{ min: [r.rect.x0, r.ceiling, r.rect.z0], max: [r.rect.x1, r.ceiling + DIMS.ceilingSlab, r.rect.z1] } as Box])),
    ];
    const wallIssue = (b: ArchBox): string | null => {
      for (const h of hosts) {
        const issue = contactIssue(b, h, false);
        if (issue) return issue;
      }
      return null;
    };
    const supported = (b: ArchBox): boolean =>
      boxes.some((t) => {
        if (t === b || wallIssue(t)) return false;
        const o = overlaps(b, t);
        return o.every((v) => v > 1e-6) && Math.min(...o) >= E - 1e-6;
      });

    test("every box touching a wall or ceiling is embedded at least 2 cm or clear of it by at least 2 cm", () => {
      for (const b of boxes) {
        const issue = wallIssue(b);
        if (issue) expect(supported(b), `${b.part} at ${b.min.map((v) => v.toFixed(3)).join(",")}: ${issue}`).toBe(true);
      }
    });

    test("boxes touch each other only by abutting or by overlapping at least 2 cm", () => {
      const bad: string[] = [];
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const issue = contactIssue(boxes[i]!, boxes[j]!, true);
          if (issue) bad.push(`${boxes[i]!.part}@${boxes[i]!.min.map((v) => v.toFixed(2))} / ${boxes[j]!.part}@${boxes[j]!.min.map((v) => v.toFixed(2))}: ${issue}`);
        }
      expect(bad).toEqual([]);
    });
  });

  // 5. 踢脚线 / 墙裙不穿门洞，天花梁净空
  test("neither wainscot nor baseboard crosses a door opening; beams hang below the camera ceiling clearance", () => {
    for (const w of LAYOUT.walls)
      for (const o of w.openings.filter((q) => q.kind === "door"))
        for (const b of boxes.filter((q) => q.part.startsWith("wainscot") || q.part === "baseboard")) {
          const [lo, hi, n0, n1] = w.axis === "x" ? [b.min[0], b.max[0], b.min[2], b.max[2]] : [b.min[2], b.max[2], b.min[0], b.max[0]];
          if (n1 <= w.at - HALF - 0.06 || n0 >= w.at + HALF + 0.06) continue;
          expect(hi <= o.from + 1e-9 || lo >= o.to - 1e-9, `${b.part} ${lo.toFixed(2)}–${hi.toFixed(2)} vs door ${o.from}–${o.to} on ${w.id}`).toBe(true);
        }
    const beams = byPart("beam");
    expect(beams).toHaveLength(TRIM.beam.xs.library!.length + TRIM.beam.xs.lounge!.length);
    for (const b of beams) expect(b.min[1]).toBeGreaterThanOrEqual(CEILING_CLEARANCE);
  });

  test("the wainscot sits in the library only, its cap is flush with the south sill board, and the lounge has a baseboard instead", () => {
    const capTops = new Set(byPart("wainscot-cap").map((b) => b.max[1].toFixed(6)));
    expect([...capTops]).toEqual([TRIM.wainscot.top.toFixed(6)]);
    const boards = byPart("sill-board").filter((b) => Math.abs(b.min[1] - (0.7 - E)) < 1e-9);
    expect(boards).toHaveLength(4);
    for (const b of boards) expect(b.max[1]).toBeCloseTo(TRIM.wainscot.top, 9);
    expect(byPart("baseboard").length).toBeGreaterThan(0);
    const lounge = LAYOUT.rooms.find((r) => r.id === "lounge")!.rect;
    for (const b of byPart("baseboard")) expect(b.min[0], "baseboard in the lounge").toBeGreaterThan(lounge.x0);
    for (const b of byPart("wainscot-plate")) expect(b.max[0], "wainscot in the library").toBeLessThan(14.2);
    // 板条每 0.6 m 左右一根
    const run = LAYOUT.walls.find((w) => w.id === "lib-n")!;
    const battens = byPart("wainscot-batten").filter((b) => b.min[2] < 0.2 && b.max[2] > 0 && b.min[0] > run.from);
    const xs = battens.map((b) => (b.min[0] + b.max[0]) / 2).sort((p, q) => p - q);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeLessThan(0.65);
  });

  test("on the south wall the battens behind the window counter stop below the counter top (no dark squares between counter and sill board)", () => {
    const counter = LAYOUT.obstacles.find((o) => o.id === "counter-window")!.rect;
    const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    const near = byPart("wainscot-batten").filter((b) => Math.abs(b.min[2] - south.at) < 0.3 && b.min[0] >= counter.x0 && b.max[0] <= counter.x1);
    expect(near.length).toBeGreaterThan(4);
    for (const b of near) expect(b.max[1]).toBeLessThanOrEqual(DIMS.tableHeight - 0.04 + 1e-9);
    // 台面之外的板条（北墙等）仍然到底板顶
    const north = byPart("wainscot-batten").filter((b) => b.min[2] < 0.2 && b.max[2] > 0);
    expect(north.length).toBeGreaterThan(0);
    for (const b of north) expect(b.max[1]).toBeGreaterThan(DIMS.tableHeight);
  });

  test("no batten stands within counterEndClear beyond either end of the window counter (its top 2 cm would show above the counter end as a dark square), and none that is left pokes above the counter top there", () => {
    const counter = LAYOUT.obstacles.find((o) => o.id === "counter-window")!.rect;
    const south = LAYOUT.walls.find((w) => w.id === "lib-s")!;
    const c = TRIM.wainscot.counterEndClear;
    const onSouth = byPart("wainscot-batten").filter((b) => Math.abs(b.min[2] - south.at) < 0.3);
    expect(onSouth.length).toBeGreaterThan(10);
    for (const b of onSouth) {
      const x = (b.min[0] + b.max[0]) / 2;
      expect(x > counter.x1 && x < counter.x1 + c, `batten at ${x} east of the counter`).toBe(false);
      expect(x < counter.x0 && x > counter.x0 - c, `batten at ${x} west of the counter`).toBe(false);
    }
    // 剩下的板条全在台面背后（止于台面顶以下 4 cm）：南墙上没有任何板条高过台面顶
    for (const b of onSouth) expect(b.max[1]).toBeLessThanOrEqual(DIMS.tableHeight - 0.04 + 1e-9);
  });

  // 6. 休息室竖梃
  test("lounge glass mullions are at most 5 cm wide and about 1.03 m apart", () => {
    const south = LAYOUT.walls.find((w) => w.id === "lounge-s")!;
    const mull = byPart("mullion").filter((b) => Math.abs(b.min[2] - south.at) < 0.2);
    expect(mull).toHaveLength(4); // 两扇玻璃各两根
    for (const b of mull) expect(b.max[0] - b.min[0]).toBeLessThanOrEqual(0.05 + 1e-9);
    const xs = mull.map((b) => (b.min[0] + b.max[0]) / 2).sort((p, q) => p - q);
    expect(xs[1]! - xs[0]!).toBeGreaterThan(0.9);
    expect(xs[1]! - xs[0]!).toBeLessThan(1.15);
  });

  test("the cork board is centred on the wall spot, 2.4 x 1.2 m, on the east lounge wall", () => {
    const cork = byPart("cork");
    expect(cork).toHaveLength(1);
    const c = cork[0]!;
    const spot = LAYOUT.spots.find((p) => p.id === "wall")!;
    expect((c.min[2] + c.max[2]) / 2).toBeCloseTo(spot.stand.z, 6);
    expect(c.max[2] - c.min[2]).toBeCloseTo(2.4, 6);
    expect(c.max[1] - c.min[1]).toBeCloseTo(1.2, 6);
    expect(c.min[0]).toBeCloseTo(23 - HALF - TRIM.cork.proud, 6);
    expect(c.max[0]).toBeCloseTo(23 - HALF + E, 6);
  });

  test("runs: the library wainscot runs on all four library walls, the mid wall's lounge side stops at the lounge corners", () => {
    const mid = LAYOUT.walls.find((w) => w.id === "mid")!;
    const runs = wallRuns(LAYOUT, mid).map((r) => [r.s, r.a, r.b, r.room]);
    expect(runs).toContainEqual([-1, 0.1, 9.9, "library"]);
    expect(runs).toContainEqual([1, 0.1, 6.4, "lounge"]);
    expect(runs).toHaveLength(2);
    for (const id of ["lib-n", "lib-w", "lib-s"]) expect(wallRuns(LAYOUT, LAYOUT.walls.find((w) => w.id === id)!)).toHaveLength(1);
    expect(boxes.some((b) => b.part === "wainscot-plate" && b.min[0] > 14.2)).toBe(false); // 露台一侧没有墙裙
  });
});

describe("buildArchitecture", () => {
  const group = buildArchitecture(LAYOUT);
  const meshes = group.children as THREE.Mesh[];

  test("is one mesh per (slot, cast): honey wood, dark wood (the battens) and cork cast, brass does not", () => {
    expect(meshes.map((m) => m.name).sort()).toEqual(["arch-brass-nocast", "arch-cork", "arch-woodDark", "arch-woodHoney", "arch-woodWainscot"]);
    for (const m of meshes) {
      expect(m.castShadow).toBe(!m.name.endsWith("nocast"));
      expect(m.receiveShadow).toBe(true);
    }
  });

  test("triangle count equals the boxes (12 each, the rod an 8-sided prism)", () => {
    const tris = meshes.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3, 0);
    const rods = byPart("rod").length;
    expect(tris).toBe((boxes.length - rods) * 12 + rods * 32); // 八棱柱：16 个侧面三角 + 2 × 8 个端面三角
  });
});

// 7. 探针点
describe("lighting probes stay clear of the trims (library-overview)", () => {
  const sp = sceneProbes(LAYOUT);
  const cam = shotPose("library-overview", LAYOUT, buildNav(LAYOUT, { radius: 0.2, wallsOnly: true }));
  const W = 1280;
  const H = 720;

  const dist = (p: { x: number; y: number; z: number }, b: AnyBox) => {
    const d = [p.x, p.y, p.z].map((v, k) => Math.max(b.min[k]! - v, 0, v - b.max[k]!));
    return Math.hypot(d[0]!, d[1]!, d[2]!);
  };
  const entry = (o: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, b: AnyBox): number => {
    let t0 = 0;
    let t1 = Infinity;
    for (const [k, key] of (["x", "y", "z"] as const).entries()) {
      if (Math.abs(dir[key]) < 1e-12) {
        if (o[key] < b.min[k]! || o[key] > b.max[k]!) return Infinity;
      } else {
        const ta = (b.min[k]! - o[key]) / dir[key];
        const tb = (b.max[k]! - o[key]) / dir[key];
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
    }
    return t0 <= t1 ? t0 : Infinity;
  };

  test.each(Object.entries(sp))("%s is at least 0.25 m from every trim box", (name, p) => {
    for (const b of boxes) expect(dist(p, b), `${name} vs ${b.part} at ${b.min.map((v) => v.toFixed(2))}`).toBeGreaterThanOrEqual(0.25);
  });

  test.each(Object.entries(sp))("%s: no trim box in the sightline from library-overview (centre and the 5 px disc)", (name, p) => {
    const n = projectToFrame(cam, p);
    const px = ((n.x + 1) / 2) * W;
    const py = ((1 - n.y) / 2) * H;
    let count = 0;
    for (let j = Math.floor(py - 6); j <= Math.ceil(py + 6); j++)
      for (let i = Math.floor(px - 6); i <= Math.ceil(px + 6); i++) {
        if (Math.hypot(i + 0.5 - px, j + 0.5 - py) > 5) continue;
        count++;
        const ray = rayThroughFrame(cam, ((i + 0.5) / W) * 2 - 1, 1 - ((j + 0.5) / H) * 2);
        const total = Math.hypot(p.x - cam.pos.x, p.y - cam.pos.y, p.z - cam.pos.z);
        for (const b of boxes) expect(entry(ray.origin, ray.dir, b), `${name} pixel (${i},${j}) vs ${b.part}`).toBeGreaterThan(total - 0.1);
      }
    expect(count).toBeGreaterThan(60);
  });
});
