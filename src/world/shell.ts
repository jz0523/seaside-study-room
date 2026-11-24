import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DIMS, type Layout, type Wall } from "../layout";
import { PALETTE } from "../env/palette";
import { toonMaterial } from "../env/toon";

export type Box = { min: [number, number, number]; max: [number, number, number] };

/** 把一面墙切成若干盒子：开口两侧是整高实墙，窗下是窗台，开口上方是楣；开口规格一致的墙改切成连续的窗台带 / 楣带加立柱。 */
export function wallBoxes(wall: Wall): Box[] {
  const half = DIMS.wallThickness / 2;
  const out: Box[] = [];
  const add = (a: number, b: number, y0: number, y1: number) => {
    if (b - a < 1e-6 || y1 - y0 < 1e-6) return;
    out.push(
      wall.axis === "x"
        ? { min: [a, y0, wall.at - half], max: [b, y1, wall.at + half] }
        : { min: [wall.at - half, y0, a], max: [wall.at + half, y1, b] },
    );
  };
  const first = wall.openings[0];
  // 所有开口的窗台与楣高相同：整面墙切成连续的下带 / 上带，立柱只填 sill..head，
  // 这样扶手顶面（y = height）只属于一个盒子，不会出现共面接缝。
  if (first && wall.openings.every((o) => o.sill === first.sill && o.head === first.head)) {
    add(wall.from, wall.to, 0, first.sill);
    add(wall.from, wall.to, first.head, wall.height);
    let c = wall.from;
    for (const o of wall.openings) {
      add(c, o.from, first.sill, first.head);
      c = o.to;
    }
    add(c, wall.to, first.sill, first.head);
    return out;
  }
  let cursor = wall.from;
  for (const o of wall.openings) {
    add(cursor, o.from, 0, wall.height);
    add(o.from, o.to, 0, o.sill);
    add(o.from, o.to, o.head, wall.height);
    cursor = o.to;
  }
  add(cursor, wall.to, 0, wall.height);
  return out;
}

export function boxGeometry(b: Box): THREE.BufferGeometry {
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  return new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

export type Shell = { group: THREE.Group; floors: THREE.Mesh[]; walls: THREE.Mesh; ceilings: THREE.Mesh };

export function buildShell(layout: Layout): Shell {
  const group = new THREE.Group();
  group.name = "shell";
  const wallGeo = mergeGeometries(layout.walls.flatMap(wallBoxes).map(boxGeometry));
  if (!wallGeo) throw new Error("shell: mergeGeometries failed for walls (incompatible attributes)");
  const walls = new THREE.Mesh(wallGeo, toonMaterial(PALETTE.wall));
  walls.name = "walls";
  // 室内场景：墙和天花板必须投影，阳光才只能从门窗进来，窗格光斑才会出现。
  walls.castShadow = true;
  walls.receiveShadow = true;

  // 天花板板精确等于房间矩形（与 shellSolidAt 一致，灯光探针依赖它），不向墙外悬出。
  const slabs = layout.rooms.flatMap((r) =>
    r.ceiling === null
      ? []
      : [
          boxGeometry({
            min: [r.rect.x0, r.ceiling, r.rect.z0],
            max: [r.rect.x1, r.ceiling + DIMS.ceilingSlab, r.rect.z1],
          }),
        ],
  );
  const ceilingGeo = mergeGeometries(slabs);
  if (!ceilingGeo) throw new Error("shell: mergeGeometries failed for ceilings (incompatible attributes)");
  const ceilings = new THREE.Mesh(ceilingGeo, toonMaterial(PALETTE.ceiling));
  ceilings.name = "ceilings";
  ceilings.castShadow = true;
  ceilings.receiveShadow = true;

  const floors = layout.rooms.map((r) => {
    const w = r.rect.x1 - r.rect.x0;
    const d = r.rect.z1 - r.rect.z0;
    const geo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(r.rect.x0 + w / 2, 0, r.rect.z0 + d / 2);
    const normal = geo.getAttribute("normal");
    for (let i = 0; i < normal.count; i++) if (normal.getY(i) < 0.9) throw new Error(`floor ${r.id}: normal ${i} is not +y`);
    const mesh = new THREE.Mesh(geo, toonMaterial(r.id === "terrace" ? PALETTE.deck : PALETTE.floor));
    mesh.name = `floor-${r.id}`;
    mesh.receiveShadow = true;
    return mesh;
  });

  group.add(walls, ceilings, ...floors);
  return { group, floors, walls, ceilings };
}
