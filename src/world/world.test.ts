import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { LAYOUT } from "../layout";
import { buildGraybox, buildSeatProxies } from "./graybox";
import { Picker } from "./picking";
import { buildShell, wallBoxes } from "./shell";

const wall = (id: string) => LAYOUT.walls.find((w) => w.id === id)!;

describe("wallBoxes", () => {
  test("a solid wall is one box of full height and thickness", () => {
    expect(wallBoxes(wall("lib-n"))).toEqual([{ min: [0, 0, -0.1], max: [14, 3.6, 0.1] }]);
  });

  test("a wall along z swaps the axes", () => {
    expect(wallBoxes(wall("rail-e"))).toEqual([{ min: [22.9, 0, 6.5], max: [23.1, 1.0, 10] }]);
  });

  test("windows leave a sill box and a lintel box; no box enters an opening", () => {
    const w = wall("lib-s");
    const boxes = wallBoxes(w);
    expect(boxes).toHaveLength(5 + 4 + 4); // 5 段实墙 + 4 个窗台 + 4 个窗楣
    for (const o of w.openings)
      for (const b of boxes) {
        const overlapsAlong = b.min[0] < o.to - 1e-6 && b.max[0] > o.from + 1e-6;
        const overlapsHeight = b.min[1] < o.head - 1e-6 && b.max[1] > o.sill + 1e-6;
        expect(overlapsAlong && overlapsHeight).toBe(false);
      }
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
  const proxies = buildSeatProxies(LAYOUT);
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
  const picker = new Picker(camera, shell.floors, [shell.walls, shell.ceilings, graybox], proxies.children);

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
});
